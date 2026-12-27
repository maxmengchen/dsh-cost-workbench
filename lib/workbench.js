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
import { DEFAULT_LANG, isSupportedLang, normalizeLang } from './i18n.js'
import { createPricer } from './pricing.js'

const ZSTD_MAGIC = 0xfd2fb528 // 小端字节序即 28 b5 2f fd
const ZSTD_SKIPPABLE_MASK = 0xfffffff0
const ZSTD_SKIPPABLE_MAGIC = 0x184d2a50
const SESSION_FILE = 'session.v4.jsonl.zstd'

/** 设置文件名：放在单价配置文件同目录（默认 <DSH_HOME>/cost-workbench.settings.json），与单价文件互不影响。 */
export const SETTINGS_FILE = 'cost-workbench.settings.json'
export const DEFAULT_SETTINGS = Object.freeze({ language: 'auto', refreshIntervalSec: 30, cacheTtlSec: 30 })
/** 设置页下拉框里的可选值（秒）。 */
export const REFRESH_INTERVAL_OPTIONS = Object.freeze([0, 10, 15, 30, 60, 120, 300, 600])
export const CACHE_TTL_OPTIONS = Object.freeze([0, 10, 30, 60, 120, 300])
const MAX_INTERVAL_SEC = 3600

/**
 * 归一化设置：language 为 'auto' 或受支持的语言代码；间隔为 0–3600 的整数秒。
 * 基于 base 合并（适合只传部分字段的 patch），非法字段保持 base 的值并记入 errors。
 */
export function normalizeSettings(raw, base = DEFAULT_SETTINGS) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const settings = { ...DEFAULT_SETTINGS, ...(base || {}) }
  const errors = []
  if (source.language !== undefined) {
    const value = String(source.language ?? '').trim()
    if (value.toLowerCase() === 'auto') settings.language = 'auto'
    else if (isSupportedLang(value)) settings.language = normalizeLang(value)
    else errors.push('language')
  }
  for (const key of ['refreshIntervalSec', 'cacheTtlSec']) {
    if (source[key] === undefined) continue
    const value = typeof source[key] === 'string' && source[key].trim() !== '' ? Number(source[key]) : source[key]
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_INTERVAL_SEC) settings[key] = value
    else errors.push(key)
  }
  return { settings, errors }
}

/** 读取设置文件；不存在或损坏时回落到默认值，不算错误（error 里记录原因）。 */
export function readSettingsFile(settingsPath) {
  const fallback = { found: false, settings: { ...DEFAULT_SETTINGS }, error: null, warnings: [] }
  let text
  try {
    text = fs.readFileSync(settingsPath, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback
    return { ...fallback, error: '读取设置失败：' + String(error?.code || error?.message || error) }
  }
  let raw
  try {
    raw = JSON.parse(String(text).replace(/^\uFEFF/, ''))
  } catch (error) {
    return { ...fallback, found: true, error: '设置文件不是合法的 JSON，已使用默认设置：' + String(error?.message || error) }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...fallback, found: true, error: '设置文件顶层应该是一个对象，已使用默认设置' }
  }
  const { settings, errors } = normalizeSettings(raw)
  return {
    found: true,
    settings,
    error: null,
    warnings: errors.map((key) => '设置项 ' + key + ' 的值不合法，已使用默认值'),
  }
}

/**
 * 按 zstd 帧格式（RFC 8878）算出从 start 开始的一帧到哪里结束，不依赖解压器“消费了多少字节”。
 * 不是合法帧时返回 -1；调用方据此向后重新同步。
 */
function zstdFrameEnd(buf, start) {
  const len = buf.length
  if (start + 4 > len) return -1
  const magic = buf.readUInt32LE(start)
  if ((magic & ZSTD_SKIPPABLE_MASK) === ZSTD_SKIPPABLE_MAGIC) {
    // 可跳过帧：魔数 4 字节 + 帧大小 4 字节 + 负载
    if (start + 8 > len) return -1
    const end = start + 8 + buf.readUInt32LE(start + 4)
    return end <= len ? end : -1
  }
  if (magic !== ZSTD_MAGIC) return -1
  let p = start + 4
  if (p >= len) return -1
  const descriptor = buf[p++]
  if ((descriptor >> 3) & 1) return -1 // 保留位必须为 0
  const contentSizeFlag = descriptor >> 6
  const singleSegment = (descriptor >> 5) & 1
  const hasChecksum = (descriptor >> 2) & 1
  const dictIdFlag = descriptor & 3
  if (!singleSegment) p += 1 // Window_Descriptor
  p += [0, 1, 2, 4][dictIdFlag] // Dictionary_ID
  p += [singleSegment ? 1 : 0, 2, 4, 8][contentSizeFlag] // Frame_Content_Size
  if (p > len) return -1
  for (;;) {
    if (p + 3 > len) return -1
    const header = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16)
    p += 3
    const last = header & 1
    const type = (header >> 1) & 3
    const size = header >>> 3
    if (type === 3) return -1 // 保留块类型
    p += type === 1 ? 1 : size // RLE 块的内容只占 1 字节
    if (p > len) return -1
    if (last) break
  }
  if (hasChecksum) p += 4
  return p <= len ? p : -1
}

/**
 * 解压多帧拼接的 zstd 缓冲，返回拼接后的 UTF-8 文本。
 *
 * 只按帧边界整帧解压，不在压缩数据里搜索魔数后从任意偏移解压：那既会把压缩数据里的
 * 偶发魔数当成帧头，也会让一次解压吞掉后面的帧，造成重复内容（新版 Node 的
 * zstdDecompressSync 会解完整段尾部数据）和内存暴涨。
 */
export function decodeZstdFrames(buf) {
  const decompress = zlib.zstdDecompressSync
  if (typeof decompress !== 'function') {
    throw new Error('当前 Node 运行时不支持 zstd 解压（需要 Node 22.15 或更新版本）')
  }
  const source = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
  const parts = []
  let frames = 0
  let p = 0
  while (p + 4 <= source.length) {
    const end = zstdFrameEnd(source, p)
    if (end <= p) {
      // 不是帧头（垃圾字节或只写了一半的帧）：向后逐字节重新寻找帧头。
      p += 1
      continue
    }
    if (source.readUInt32LE(p) === ZSTD_MAGIC) {
      try {
        parts.push(decompress(source.subarray(p, end)))
        frames += 1
      } catch {
        // 帧结构合法但内容解不开（例如正在写入的半帧）：跳过这一帧。
      }
    }
    p = end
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

const UNSAFE_KEY_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * 把界面 / 用户给的模型标识归一化成自定义单价的键：
 * 去掉两侧空白，把 " / "（模型/渠道 的显示形式）变成 "/"，并拒绝空串、控制字符与危险键。
 */
export function normalizeOverrideKey(input) {
  if (typeof input !== 'string') return { ok: false, error: 'invalid model key' }
  const key = input.trim().replace(/\s*\/\s*/g, '/')
  if (!key || key.length > 200 || /[\u0000-\u001f\u007f]/.test(key)) return { ok: false, error: 'invalid model key' }
  const segments = key.split('/')
  if (segments.some((s) => !s || UNSAFE_KEY_SEGMENTS.has(s))) return { ok: false, error: 'invalid model key' }
  return { ok: true, key }
}

/** 覆盖价里已经是“免费”的值：free / 0 / false / { free: true }。 */
function isFreeOverrideValue(value) {
  if (value === 'free' || value === 0 || value === false) return true
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && value.free === true)
}

function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve))
}

/**
 * @param {{ dshHome?: string, sessionsDir?: string, configPath?: string, settingsPath?: string, ttlMs?: number, log?: Function }} options
 */
export function createWorkbench(options = {}) {
  const dshHome = options.dshHome || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const sessionsDir = options.sessionsDir || path.join(dshHome, 'sessions')
  const configPath = options.configPath || path.join(dshHome, 'cost-workbench.json')
  const settingsPath = options.settingsPath || path.join(path.dirname(configPath), SETTINGS_FILE)
  const log = typeof options.log === 'function' ? options.log : () => {}

  // 设置（语言 / 自动刷新 / 缓存时长）：启动时读一次；保存后立即生效并写回本机文件。
  const stored = readSettingsFile(settingsPath)
  let settings = stored.settings
  let settingsError = stored.error
  const settingsWarnings = stored.warnings
  let ttlMs = Number.isFinite(options.ttlMs) ? Math.max(0, options.ttlMs) : settings.cacheTtlSec * 1000

  /** @type {Map<string, {sig: string, session: object}>} */
  const cache = new Map()
  let byId = new Map()
  let overview = null
  let sessionsList = [] // 最近一次扫描得到的会话数组，用来按语言重建优化建议文案
  const localizedOverviews = new Map() // 非默认语言 -> 本地化文案后的总览（扫描后清空）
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
    sessionsList = sessions
    localizedOverviews.clear()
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

  /** 取某语言的总览视图：默认语言直接复用；其他语言用最近一次扫描的会话重建优化建议文案并缓存。 */
  function overviewFor(lang) {
    const code = normalizeLang(lang)
    if (code === DEFAULT_LANG) return overview
    let view = localizedOverviews.get(code)
    if (!view) {
      const built = buildOverview(sessionsList, { now: overview.generatedAt, configPath, lang: code })
      view = { ...overview, ...built, lang: code }
      localizedOverviews.set(code, view)
    }
    return view
  }

  async function getOverview(force = false, lang = DEFAULT_LANG) {
    const seqBefore = scanSeq
    await ensureFresh(force === true)
    // 等待期间有扫描完成（自己触发或搭了并发请求的便车）才算本次请求真的扫描了；否则直接复用了 TTL 内的缓存。
    const rescanned = scanSeq !== seqBefore
    const view = overviewFor(lang)
    return {
      ...view,
      lang: normalizeLang(lang),
      rescanned,
      scanMs: rescanned ? overview.scanMs : 0,
      // 没有触发扫描时，对本次请求来说没有文件被重新解析。
      source: { ...view.source, changedFiles: rescanned ? view.source.changedFiles : 0 },
    }
  }

  async function getSession(id, force = false, lang = DEFAULT_LANG) {
    await ensureFresh(force === true)
    const session = byId.get(id)
    if (!session) return null
    const { file, days, steps, ...rest } = session
    return {
      ok: true,
      // 详情页只展示最贵的若干步；steps 在 foldSession 里已按费用降序排列。
      session: { ...rest, steps: steps.slice(0, 30), totalSteps: steps.length },
      suggestions: overviewFor(lang).suggestions.filter((s) => s.sessionId === id),
      builtAt,
    }
  }

  function settingsPayload() {
    return {
      ok: true,
      settings: { ...settings },
      defaults: { ...DEFAULT_SETTINGS },
      options: { refreshIntervalSec: [...REFRESH_INTERVAL_OPTIONS], cacheTtlSec: [...CACHE_TTL_OPTIONS] },
      settingsPath,
      error: settingsError,
      warnings: settingsWarnings.slice(),
    }
  }

  function getSettings() {
    return settingsPayload()
  }

  /** 单价或自定义覆盖变了：让总览与已折叠的会话缓存全部失效，下次请求重算。 */
  function invalidatePricing() {
    cache.clear()
    byId = new Map()
    overview = null
    sessionsList = []
    localizedOverviews.clear()
    builtAt = 0
    pricerSignature = null
    lastSource = null
  }

  /**
   * 把一个模型 / 渠道手动加入免费列表：在自定义单价文件里写入 "overrides": { "<key>": "free" }。
   * 保留文件里其它字段与覆盖项；坏 JSON、非法结构不写盘；原子写入后清空计价缓存，下一次总览立即生效。
   * 返回 { ok:true, key, configPath, created, alreadyFree, replaced } 或 { ok:false, error }。
   */
  function addFreeModel(input) {
    const norm = normalizeOverrideKey(input)
    if (!norm.ok) return { ok: false, error: norm.error }
    const key = norm.key
    let text = null
    try {
      text = fs.readFileSync(configPath, 'utf8')
    } catch (error) {
      if (!error || error.code !== 'ENOENT') {
        return { ok: false, error: 'read failed: ' + String(error?.code || error?.message || error) }
      }
    }
    let doc = {}
    if (text !== null) {
      let parsed
      try {
        parsed = JSON.parse(String(text).replace(/^\uFEFF/, ''))
      } catch (error) {
        return { ok: false, error: 'config file is not valid JSON: ' + String(error?.message || error) }
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: 'config file top level must be an object' }
      }
      doc = parsed
    }
    let overrides = doc.overrides
    if (overrides === undefined) {
      overrides = {}
      doc.overrides = overrides
    } else if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
      return { ok: false, error: 'config "overrides" must be an object' }
    }
    const had = Object.prototype.hasOwnProperty.call(overrides, key)
    if (had && isFreeOverrideValue(overrides[key])) {
      invalidatePricing()
      return { ok: true, key, configPath, created: false, alreadyFree: true, replaced: false }
    }
    const replaced = had
    overrides[key] = 'free'
    fs.mkdirSync(path.dirname(configPath), { recursive: true })
    const tmp = configPath + '.' + process.pid + '.' + Date.now() + '.tmp'
    try {
      fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8')
      fs.renameSync(tmp, configPath)
    } finally {
      try { fs.rmSync(tmp, { force: true }) } catch {}
    }
    invalidatePricing()
    return { ok: true, key, configPath, created: text === null, alreadyFree: false, replaced }
  }

  /** 保存设置（可只传要改的字段）：校验 -> 原子写回本机文件 -> 立即生效。校验失败返回 { ok:false, errors }。 */
  function saveSettings(patch) {
    const { settings: next, errors } = normalizeSettings(patch, settings)
    if (errors.length > 0) return { ok: false, errors }
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
    const tmp = settingsPath + '.' + process.pid + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, ...next }, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, settingsPath)
    settings = next
    settingsError = null
    ttlMs = settings.cacheTtlSec * 1000
    return settingsPayload()
  }

  return {
    getOverview,
    getSession,
    refresh: () => ensureFresh(true),
    getSettings,
    saveSettings,
    addFreeModel,
    sessionsDir,
    configPath,
    settingsPath,
    get ttlMs() { return ttlMs },
  }
}
