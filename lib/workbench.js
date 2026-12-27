/**
 * 工作台数据层：扫描本机会话日志、增量解析、缓存、汇总。
 *
 * 数据来源：<DSH_HOME>/sessions/<workspace-slug>/<session-id>/session.v4.jsonl.zstd
 * - 每个文件是多帧拼接的 zstd；逐帧解压后得到 JSONL 事件。
 * - 解析结果按“文件 mtime + 大小”缓存；再次刷新只重新解析变化的会话。
 * - 单价表来自 ~/.dsh/cost-workbench.json（可选）与内置 DeepSeek 参考价；配置变化会让整个缓存失效。
 * - 全部只读：不会写入或改动任何会话文件。
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { buildOverview, foldSession } from './analyze.js'
import { createPricer } from './pricing.js'

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const SESSION_FILE = 'session.v4.jsonl.zstd'

/** 解压多帧拼接的 zstd 缓冲，返回拼接后的 UTF-8 文本。 */
export function decodeZstdFrames(buf) {
  const decompress = zlib.zstdDecompressSync
  if (typeof decompress !== 'function') {
    throw new Error('当前 Node 运行时不支持 zstd 解压（需要 Node 22.15 或更新版本）')
  }
  const source = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
  const parts = []
  let frames = 0
  let index = 0
  while ((index = source.indexOf(ZSTD_MAGIC, index)) !== -1) {
    try {
      parts.push(decompress(source.subarray(index)))
      frames += 1
    } catch {
      // 压缩数据内部偶然出现的魔数会解压失败，跳过即可；真正的帧从下一个偏移继续。
    }
    index += ZSTD_MAGIC.length
  }
  if (frames === 0) throw new Error('会话文件里没有可读的 zstd 帧')
  return Buffer.concat(parts).toString('utf8')
}

/** 解析 JSONL 文本；无法解析的行（比如写入中的半行）直接跳过。 */
export function parseJsonLines(text) {
  const events = []
  for (const line of String(text).split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const value = JSON.parse(trimmed)
      if (value && typeof value === 'object') events.push(value)
    } catch {
      // 忽略损坏行
    }
  }
  return events
}

/** 读取用户单价覆盖文件；不存在不算错误。 */
export function readConfigFile(configPath) {
  const empty = { found: false, overrides: {}, holidays: [], error: null, warnings: [] }
  let text
  try {
    text = fs.readFileSync(configPath, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return empty
    return { ...empty, error: '读取失败：' + String(error?.code || error?.message || error) }
  }
  let raw
  try {
    raw = JSON.parse(String(text).replace(/^\uFEFF/, ''))
  } catch (error) {
    return { found: true, overrides: {}, holidays: [], error: '不是合法的 JSON：' + String(error?.message || error), warnings: [] }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { found: true, overrides: {}, holidays: [], error: '配置文件顶层应该是一个对象', warnings: [] }
  }
  const warnings = []
  let holidays = []
  if (raw.holidays !== undefined) {
    if (Array.isArray(raw.holidays)) holidays = raw.holidays
    else warnings.push('holidays 应该是 YYYY-MM-DD 字符串数组，已忽略')
  }
  return { found: true, overrides: raw.overrides ?? {}, holidays, error: null, warnings }
}

function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve))
}

/**
 * @param {{ dshHome?: string, sessionsDir?: string, configPath?: string, ttlMs?: number, log?: Function }} options
 */
export function createWorkbench(options = {}) {
  const dshHome = options.dshHome || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const sessionsDir = options.sessionsDir || path.join(dshHome, 'sessions')
  const configPath = options.configPath || path.join(dshHome, 'cost-workbench.json')
  const ttlMs = Number.isFinite(options.ttlMs) ? Math.max(0, options.ttlMs) : 30000
  const log = typeof options.log === 'function' ? options.log : () => {}

  /** @type {Map<string, {sig: string, session: object}>} */
  const cache = new Map()
  let byId = new Map()
  let overview = null
  let builtAt = 0
  let pricerSignature = null
  let inFlight = null
  let lastSource = null
  let scanSeq = 0 // 每完成一次真实扫描加一，用来判断某次请求是否触发了扫描

  async function refresh() {
    const started = Date.now()
    const cfg = readConfigFile(configPath)
    const pricer = createPricer({ overrides: cfg.overrides, holidays: cfg.holidays })
    const warnings = [...cfg.warnings, ...pricer.warnings]
    if (pricer.signature !== pricerSignature) {
      // 单价或节假日变了：旧缓存里的费用全部作废。
      cache.clear()
      pricerSignature = pricer.signature
    }

    const nextCache = new Map()
    let fileCount = 0
    let errors = 0
    let changed = 0
    let missing = false
    let sourceError = null
    let workspaceDirs = []
    try {
      workspaceDirs = await fsp.readdir(sessionsDir, { withFileTypes: true })
    } catch (error) {
      missing = true
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') sourceError = String(error?.code || error?.message || error)
    }

    const candidates = []
    if (!missing) {
      for (const ws of workspaceDirs) {
        if (!ws.isDirectory() && !ws.isSymbolicLink()) continue
        const wsPath = path.join(sessionsDir, ws.name)
        let sessionDirs = []
        try {
          sessionDirs = await fsp.readdir(wsPath, { withFileTypes: true })
        } catch {
          continue
        }
        for (const sd of sessionDirs) {
          if (!sd.isDirectory() && !sd.isSymbolicLink()) continue
          candidates.push(path.join(wsPath, sd.name, SESSION_FILE))
        }
      }
    }

    const stats = await Promise.all(
      candidates.map(async (file) => {
        try {
          const st = await fsp.stat(file)
          return st.isFile() ? { file, st } : null
        } catch {
          return null
        }
      }),
    )

    for (const item of stats) {
      if (!item) continue
      fileCount += 1
      const { file, st } = item
      const sig = String(st.mtimeMs) + ':' + String(st.size)
      const prev = cache.get(file)
      if (prev && prev.sig === sig) {
        nextCache.set(file, prev)
        continue
      }
      changed += 1
      try {
        const buf = await fsp.readFile(file)
        const events = parseJsonLines(decodeZstdFrames(buf))
        const session = foldSession(events, {
          id: path.basename(path.dirname(file)),
          price: pricer.price,
        })
        session.file = file
        nextCache.set(file, { sig, session })
      } catch (error) {
        errors += 1
        log('warn', '读取会话失败 ' + path.basename(path.dirname(file)) + '：' + String(error?.message || error))
        // 文件暂时读不了时保留上一次成功解析的结果，避免页面数据忽高忽低。
        if (prev) nextCache.set(file, prev)
      }
      // 每处理完一个文件就让出事件循环，避免首次全量扫描时长时间卡住宿主进程。
      await yieldToEventLoop()
    }

    cache.clear()
    for (const [key, value] of nextCache) cache.set(key, value)

    const sessions = [...cache.values()].map((item) => item.session)
    byId = new Map(sessions.map((session) => [session.id, session]))
    const built = buildOverview(sessions, { now: Date.now(), configPath })
    builtAt = Date.now()
    lastSource = {
      dir: sessionsDir,
      missing,
      sourceError,
      files: fileCount,
      sessions: sessions.length,
      errors,
      changedFiles: changed,
    }
    overview = {
      ok: true,
      ...built,
      rescanned: true,
      scanMs: builtAt - started,
      source: lastSource,
      pricing: {
        configPath,
        configFound: cfg.found,
        overrideCount: pricer.entries.length,
        warnings,
        error: cfg.error,
      },
    }
    scanSeq += 1
    return overview
  }

  async function ensureFresh(force = false) {
    if (!force && overview && Date.now() - builtAt < ttlMs) return overview
    if (inFlight) return inFlight
    inFlight = refresh().finally(() => {
      inFlight = null
    })
    return inFlight
  }

  async function getOverview(force = false) {
    const seqBefore = scanSeq
    await ensureFresh(force === true)
    // 等待期间有扫描完成（自己触发或搭了并发请求的便车）才算本次请求真的扫描了；否则直接复用了 TTL 内的缓存。
    const rescanned = scanSeq !== seqBefore
    return {
      ...overview,
      rescanned,
      scanMs: rescanned ? overview.scanMs : 0,
      // 没有触发扫描时，对本次请求来说没有文件被重新解析。
      source: { ...overview.source, changedFiles: rescanned ? overview.source.changedFiles : 0 },
    }
  }

  async function getSession(id, force = false) {
    await ensureFresh(force === true)
    const session = byId.get(id)
    if (!session) return null
    const { file, days, steps, ...rest } = session
    return {
      ok: true,
      // 详情页只展示最贵的若干步；steps 在 foldSession 里已按费用降序排列。
      session: { ...rest, steps: steps.slice(0, 30), totalSteps: steps.length },
      suggestions: overview.suggestions.filter((s) => s.sessionId === id),
      builtAt,
    }
  }

  return {
    getOverview,
    getSession,
    refresh: () => ensureFresh(true),
    sessionsDir,
    configPath,
    ttlMs,
  }
}
