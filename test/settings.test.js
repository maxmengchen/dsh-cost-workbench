import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import * as plugin from '../index.js'
import {
  createWorkbench,
  normalizeSettings,
  readSettingsFile,
  DEFAULT_SETTINGS,
  SETTINGS_FILE,
  REFRESH_INTERVAL_OPTIONS,
  CACHE_TTL_OPTIONS,
} from '../lib/workbench.js'
import { getMessages, createTranslator } from '../lib/i18n.js'

const { apply } = plugin
const VALLEY = Date.UTC(2026, 11, 28, 12, 0, 0) // 周一 20:00 北京，谷价

function tmpDir(prefix = 'cw-settings-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function sessionEvents(id, title, { input = 1_000_000, output = 100_000, tool = 'pwsh' } = {}) {
  return [
    { type: 'session', id, createdAt: VALLEY - 1000, cwd: 'C:\\work\\demo' },
    { type: 'session/title', time: VALLEY - 500, data: { title } },
    { type: 'step/start', time: VALLEY - 10, data: { turn: 1, step: 1 } },
    { type: 'assistant/message', time: VALLEY, data: { turn: 1, step: 1, message: { role: 'assistant', source: { provider: 'deepseek', model: 'deepseek-v4.1-flash' } }, usage: { inputTokens: input, outputTokens: output } } },
    { type: 'tool/call', time: VALLEY + 1, data: { turn: 1, step: 1, callId: 'c1', name: tool } },
    { type: 'tool/result', time: VALLEY + 101, data: { turn: 1, step: 1, message: { toolCallId: 'c1', isError: false } } },
  ]
}

function writeSession(sessionsDir, ws, id, events) {
  const dir = path.join(sessionsDir, ws, id)
  fs.mkdirSync(dir, { recursive: true })
  const buf = Buffer.concat(events.map((e) => zlib.zstdCompressSync(Buffer.from(JSON.stringify(e) + '\n', 'utf8'))))
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), buf)
}

function makeHome() {
  const root = tmpDir()
  const dshHome = path.join(root, 'dsh')
  const sessionsDir = path.join(dshHome, 'sessions')
  const configPath = path.join(dshHome, 'cost-workbench.json')
  const settingsPath = path.join(dshHome, SETTINGS_FILE)
  writeSession(sessionsDir, 'ws', 'session-demo', sessionEvents('session-demo', '演示会话'))
  return { root, dshHome, sessionsDir, configPath, settingsPath }
}

function boot(config, extra = {}) {
  const routes = []
  const warnings = []
  const ctx = {
    logger: { warn: (m) => warnings.push(m), error: (m) => warnings.push('error:' + m), info: () => {} },
    inject(deps, callback) {
      callback({
        effect(fn) { fn() },
        webServer: { register(route) { routes.push(route); return () => {} } },
      })
    },
  }
  apply(ctx, config, extra)
  return { routes, warnings, handler: routes[0].handler }
}

/** 简化版的 req/res：chunks 用来模拟真实 IncomingMessage 的异步可迭代请求体（触发 16KB 限制）。 */
function request(handler, url, { method = 'GET', remoteAddress = '127.0.0.1', hasSocket = true, body, chunks, headers } = {}) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 0,
      headers: null,
      body: '',
      headersSent: false,
      writeHead(status, h) {
        this.statusCode = status
        this.headers = h
        this.headersSent = true
      },
      end(chunk) {
        if (chunk) this.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
        let json = null
        try { json = JSON.parse(this.body) } catch {}
        resolve({ status: this.statusCode, headers: this.headers, body: this.body, json })
      },
    }
    const req = { url, method, socket: hasSocket ? { remoteAddress } : undefined, headers }
    if (chunks !== undefined) {
      req[Symbol.asyncIterator] = async function* () {
        for (const c of chunks) {
          if (typeof c === 'number') throw new Error('stream boom')
          yield Buffer.isBuffer(c) ? c : Buffer.from(String(c), 'utf8')
        }
      }
    } else if (body !== undefined) {
      req.body = body
    }
    Promise.resolve(handler(req, res)).catch(reject)
  })
}

const postJson = (handler, url, data, opts = {}) => request(handler, url, { method: 'POST', body: JSON.stringify(data), ...opts })

// ---------- 纯函数：设置归一化与设置文件读取 ----------

test('normalizeSettings：默认值、部分更新、字符串数字、非法值记入 errors', () => {
  assert.deepEqual(DEFAULT_SETTINGS, { language: 'auto', refreshIntervalSec: 30, cacheTtlSec: 30 })
  assert.deepEqual(REFRESH_INTERVAL_OPTIONS, [0, 10, 15, 30, 60, 120, 300, 600])
  assert.deepEqual(CACHE_TTL_OPTIONS, [0, 10, 30, 60, 120, 300])

  assert.deepEqual(normalizeSettings(undefined), { settings: { ...DEFAULT_SETTINGS }, errors: [] })
  assert.deepEqual(normalizeSettings(null), { settings: { ...DEFAULT_SETTINGS }, errors: [] })
  assert.deepEqual(normalizeSettings('x'), { settings: { ...DEFAULT_SETTINGS }, errors: [] })

  // 语言：auto / 受支持语言 / 常见别名归一化
  assert.equal(normalizeSettings({ language: 'AUTO' }).settings.language, 'auto')
  assert.equal(normalizeSettings({ language: 'en' }).settings.language, 'en')
  assert.equal(normalizeSettings({ language: 'zh-Hant' }).settings.language, 'zh-TW')
  assert.equal(normalizeSettings({ language: 'pt-BR' }).settings.language, 'pt')
  assert.equal(normalizeSettings({ language: 'ja-JP' }).settings.language, 'ja')
  assert.deepEqual(normalizeSettings({ language: 'xx' }), { settings: { ...DEFAULT_SETTINGS }, errors: ['language'] })

  // 间隔：0–3600 的整数秒（数字或数字字符串）
  assert.equal(normalizeSettings({ refreshIntervalSec: 0 }).settings.refreshIntervalSec, 0)
  assert.equal(normalizeSettings({ refreshIntervalSec: 3600 }).settings.refreshIntervalSec, 3600)
  assert.equal(normalizeSettings({ refreshIntervalSec: '60' }).settings.refreshIntervalSec, 60)
  assert.equal(normalizeSettings({ cacheTtlSec: '' }).errors[0], 'cacheTtlSec')
  for (const bad of [-1, 1.5, 3601, 'abc', null, true, [], {}, NaN, Infinity]) {
    const r = normalizeSettings({ refreshIntervalSec: bad, cacheTtlSec: bad })
    assert.deepEqual(r.errors, ['refreshIntervalSec', 'cacheTtlSec'], String(bad))
    assert.deepEqual(r.settings, { ...DEFAULT_SETTINGS })
  }

  // 基于 base 合并：只传的字段变化，其余保留 base，非法字段保持 base 的值
  const base = { language: 'fr', refreshIntervalSec: 120, cacheTtlSec: 0 }
  assert.deepEqual(normalizeSettings({ refreshIntervalSec: 15 }, base), { settings: { ...base, refreshIntervalSec: 15 }, errors: [] })
  const partialBad = normalizeSettings({ refreshIntervalSec: -5, cacheTtlSec: 300 }, base)
  assert.deepEqual(partialBad.errors, ['refreshIntervalSec'])
  assert.deepEqual(partialBad.settings, { language: 'fr', refreshIntervalSec: 120, cacheTtlSec: 300 })
})

test('readSettingsFile：缺失、合法、带 BOM、坏 JSON、非对象、非法字段', () => {
  const dir = tmpDir()
  const file = path.join(dir, SETTINGS_FILE)

  const missing = readSettingsFile(file)
  assert.equal(missing.found, false)
  assert.equal(missing.error, null)
  assert.deepEqual(missing.settings, { ...DEFAULT_SETTINGS })
  assert.deepEqual(missing.warnings, [])

  fs.writeFileSync(file, JSON.stringify({ version: 1, language: 'de', refreshIntervalSec: 60, cacheTtlSec: 0 }), 'utf8')
  const ok = readSettingsFile(file)
  assert.equal(ok.found, true)
  assert.equal(ok.error, null)
  assert.deepEqual(ok.settings, { language: 'de', refreshIntervalSec: 60, cacheTtlSec: 0 })
  assert.deepEqual(ok.warnings, [])

  // 带 UTF-8 BOM 也能读
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify({ language: 'ko' }), 'utf8')
  assert.deepEqual(readSettingsFile(file).settings, { ...DEFAULT_SETTINGS, language: 'ko' })

  // 坏 JSON：回落默认值并在 error 里说明
  fs.writeFileSync(file, '{ not json', 'utf8')
  const broken = readSettingsFile(file)
  assert.equal(broken.found, true)
  assert.equal(typeof broken.error, 'string')
  assert.match(broken.error, /默认设置/)
  assert.deepEqual(broken.settings, { ...DEFAULT_SETTINGS })

  // 顶层是数组：同样回落
  fs.writeFileSync(file, '[1,2]', 'utf8')
  const arr = readSettingsFile(file)
  assert.equal(arr.found, true)
  assert.equal(typeof arr.error, 'string')
  assert.deepEqual(arr.settings, { ...DEFAULT_SETTINGS })

  // 非法字段：该字段用默认值，其它合法字段照常采用，并给出 warnings
  fs.writeFileSync(file, JSON.stringify({ language: 'xx', refreshIntervalSec: 45, cacheTtlSec: -1 }), 'utf8')
  const partial = readSettingsFile(file)
  assert.equal(partial.found, true)
  assert.equal(partial.error, null)
  assert.deepEqual(partial.settings, { language: 'auto', refreshIntervalSec: 45, cacheTtlSec: 30 })
  assert.equal(partial.warnings.length, 2)
  assert.ok(partial.warnings.every((w) => w.includes('不合法')))
})

test('readSettingsFile：路径是目录等读取错误时回落默认值', () => {
  const dir = tmpDir()
  const r = readSettingsFile(dir) // 传一个目录而不是文件
  assert.equal(r.found, false)
  assert.equal(typeof r.error, 'string')
  assert.deepEqual(r.settings, { ...DEFAULT_SETTINGS })
})

// ---------- createWorkbench：设置读取、保存、ttlMs 生效 ----------

test('createWorkbench：默认设置、显式 ttlMs 优先、保存后落盘并立即生效', () => {
  const { sessionsDir, configPath, settingsPath } = makeHome()

  const wb = createWorkbench({ sessionsDir, configPath })
  assert.equal(wb.settingsPath, settingsPath)
  assert.equal(path.basename(wb.settingsPath), SETTINGS_FILE)
  assert.equal(wb.ttlMs, 30000)
  const initial = wb.getSettings()
  assert.equal(initial.ok, true)
  assert.deepEqual(initial.settings, { ...DEFAULT_SETTINGS })
  assert.deepEqual(initial.defaults, { ...DEFAULT_SETTINGS })
  assert.deepEqual(initial.options, { refreshIntervalSec: [...REFRESH_INTERVAL_OPTIONS], cacheTtlSec: [...CACHE_TTL_OPTIONS] })
  assert.equal(initial.settingsPath, settingsPath)
  assert.equal(initial.error, null)
  assert.deepEqual(initial.warnings, [])

  // 显式 ttlMs 优先于设置文件里的 cacheTtlSec
  const explicit = createWorkbench({ sessionsDir, configPath, ttlMs: 5000 })
  assert.equal(explicit.ttlMs, 5000)
  assert.equal(explicit.saveSettings({ cacheTtlSec: 120 }).ok, true)
  assert.equal(explicit.ttlMs, 120000, '保存设置后 ttlMs 应切到设置值')

  // 保存：部分更新 + 原子写回文件，文件内容可读且带版本号
  const saved = wb.saveSettings({ language: 'en', refreshIntervalSec: 60, cacheTtlSec: 0 })
  assert.equal(saved.ok, true)
  assert.deepEqual(saved.settings, { language: 'en', refreshIntervalSec: 60, cacheTtlSec: 0 })
  assert.equal(wb.ttlMs, 0)
  const onDisk = JSON.parse(fs.readFileSync(settingsPath, 'utf8'))
  assert.deepEqual(onDisk, { version: 1, language: 'en', refreshIntervalSec: 60, cacheTtlSec: 0 })
  assert.deepEqual(fs.readdirSync(path.dirname(settingsPath)).filter((f) => f.endsWith('.tmp')), [], '不应残留临时文件')

  // 只改一个字段时其它字段保留当前值
  assert.deepEqual(wb.saveSettings({ refreshIntervalSec: 120 }).settings, { language: 'en', refreshIntervalSec: 120, cacheTtlSec: 0 })

  // 非法保存：返回 ok:false + errors，不改内存、不改文件
  const before = fs.readFileSync(settingsPath, 'utf8')
  const bad = wb.saveSettings({ language: 'klingon', cacheTtlSec: -3 })
  assert.deepEqual(bad, { ok: false, errors: ['language', 'cacheTtlSec'] })
  assert.deepEqual(wb.getSettings().settings, { language: 'en', refreshIntervalSec: 120, cacheTtlSec: 0 })
  assert.equal(fs.readFileSync(settingsPath, 'utf8'), before)

  // 重新打开：从设置文件恢复
  const reopened = createWorkbench({ sessionsDir, configPath })
  assert.deepEqual(reopened.getSettings().settings, { language: 'en', refreshIntervalSec: 120, cacheTtlSec: 0 })
  assert.equal(reopened.ttlMs, 0)
})

test('createWorkbench：设置文件损坏时回落默认值并通过 getSettings 暴露原因', () => {
  const { sessionsDir, configPath, settingsPath } = makeHome()
  fs.writeFileSync(settingsPath, '{ broken', 'utf8')
  const wb = createWorkbench({ sessionsDir, configPath })
  assert.deepEqual(wb.getSettings().settings, { ...DEFAULT_SETTINGS })
  assert.equal(typeof wb.getSettings().error, 'string')
  assert.equal(wb.ttlMs, 30000)

  // 保存一次后错误清空、文件被修复
  const saved = wb.saveSettings({ language: 'ja' })
  assert.equal(saved.ok, true)
  assert.equal(saved.error, null)
  assert.deepEqual(saved.warnings, [])
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).language, 'ja')

  // 自定义 settingsPath
  const other = path.join(tmpDir(), 'nested', 'my-settings.json')
  const custom = createWorkbench({ sessionsDir, configPath, settingsPath: other })
  assert.equal(custom.settingsPath, other)
  assert.equal(custom.saveSettings({ language: 'ru' }).ok, true)
  assert.equal(JSON.parse(fs.readFileSync(other, 'utf8')).language, 'ru')
})

test('createWorkbench：保存 cacheTtlSec 立即改变缓存时长（0 每次重扫，调大后复用缓存）', async () => {
  const { sessionsDir, configPath } = makeHome()
  const wb = createWorkbench({ sessionsDir, configPath })

  const first = await wb.getOverview()
  assert.equal(first.rescanned, true)
  assert.equal(first.totals.cost, 1.4)
  assert.equal((await wb.getOverview()).rescanned, false)

  // 切到“不缓存”：每次请求都检查文件
  wb.saveSettings({ cacheTtlSec: 0 })
  assert.equal(wb.ttlMs, 0)
  assert.equal((await wb.getOverview()).rescanned, true)

  // 新增一个会话，下一请求立刻可见
  writeSession(sessionsDir, 'ws', 'session-two', sessionEvents('session-two', '第二个会话', { input: 2_000_000, output: 0 }))
  const grown = await wb.getOverview()
  assert.equal(grown.rescanned, true)
  assert.equal(grown.totals.sessions, 2)
  assert.equal(grown.totals.cost, 3.4)

  // 切到 300 秒缓存：文件再变化也先复用缓存，强制刷新才重扫
  wb.saveSettings({ cacheTtlSec: 300 })
  writeSession(sessionsDir, 'ws', 'session-three', sessionEvents('session-three', '第三个会话', { input: 3_000_000, output: 0 }))
  const cached = await wb.getOverview()
  assert.equal(cached.rescanned, false)
  assert.equal(cached.totals.sessions, 2)
  const forced = await wb.getOverview(true)
  assert.equal(forced.rescanned, true)
  assert.equal(forced.totals.sessions, 3)
})

// ---------- HTTP：/api/settings ----------

test('/api/settings：GET 默认值，POST 部分更新并落盘，重新打开后仍生效', async () => {
  const { sessionsDir, configPath, settingsPath } = makeHome()
  const { handler } = boot({ sessionsDir, configPath, ttlMs: 60000 })

  const g0 = await request(handler, '/dsh-cost-workbench/api/settings')
  assert.equal(g0.status, 200)
  assert.equal(g0.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(g0.headers['cache-control'], 'no-store')
  assert.deepEqual(g0.json.settings, { language: 'auto', refreshIntervalSec: 30, cacheTtlSec: 30 })
  assert.deepEqual(g0.json.defaults, { ...DEFAULT_SETTINGS })
  assert.deepEqual(g0.json.options.refreshIntervalSec, [...REFRESH_INTERVAL_OPTIONS])
  assert.deepEqual(g0.json.options.cacheTtlSec, [...CACHE_TTL_OPTIONS])
  assert.equal(g0.json.settingsPath, settingsPath)
  assert.equal(g0.json.error, null)
  assert.equal(fs.existsSync(settingsPath), false, '只读设置不应创建文件')

  // 也可用被剥离前缀的路径
  const g0b = await request(handler, '/api/settings')
  assert.equal(g0b.status, 200)

  // 只传语言
  const p1 = await postJson(handler, '/dsh-cost-workbench/api/settings', { language: 'en' })
  assert.equal(p1.status, 200)
  assert.equal(p1.json.ok, true)
  assert.deepEqual(p1.json.settings, { language: 'en', refreshIntervalSec: 30, cacheTtlSec: 30 })
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')), { version: 1, language: 'en', refreshIntervalSec: 30, cacheTtlSec: 30 })

  // 再改间隔：语言保留
  const p2 = await postJson(handler, '/api/settings', { refreshIntervalSec: 0, cacheTtlSec: 3600 })
  assert.equal(p2.status, 200)
  assert.deepEqual(p2.json.settings, { language: 'en', refreshIntervalSec: 0, cacheTtlSec: 3600 })

  // 字符串形式的数字与语言别名也接受
  const p3 = await postJson(handler, '/api/settings', { language: 'zh-Hant', refreshIntervalSec: '60' })
  assert.equal(p3.status, 200)
  assert.deepEqual(p3.json.settings, { language: 'zh-TW', refreshIntervalSec: 60, cacheTtlSec: 3600 })

  // 切回“跟随 DSH”
  const p4 = await postJson(handler, '/api/settings', { language: 'auto' })
  assert.deepEqual(p4.json.settings, { language: 'auto', refreshIntervalSec: 60, cacheTtlSec: 3600 })

  // GET 反映最新值
  const g1 = await request(handler, '/api/settings')
  assert.deepEqual(g1.json.settings, { language: 'auto', refreshIntervalSec: 60, cacheTtlSec: 3600 })
  assert.equal(g1.json.error, null)

  // 带 BOM 的 JSON 与空请求体（视为 {}，不改变设置）
  const bom = await request(handler, '/api/settings', { method: 'POST', body: '\uFEFF' + JSON.stringify({ refreshIntervalSec: 10 }) })
  assert.equal(bom.status, 200)
  assert.equal(bom.json.settings.refreshIntervalSec, 10)
  const empty = await request(handler, '/api/settings', { method: 'POST', body: '' })
  assert.equal(empty.status, 200)
  assert.deepEqual(empty.json.settings, { language: 'auto', refreshIntervalSec: 10, cacheTtlSec: 3600 })

  // 新建一个插件实例（模拟重启）：读取同一设置文件
  const second = boot({ sessionsDir, configPath })
  const g2 = await request(second.handler, '/api/settings')
  assert.deepEqual(g2.json.settings, { language: 'auto', refreshIntervalSec: 10, cacheTtlSec: 3600 })
})

test('/api/settings：非法值 400 并列出字段、坏 JSON 400、非对象 400、超大请求体 413、方法 405、非回环 403', async () => {
  const { sessionsDir, configPath, settingsPath } = makeHome()
  const { handler } = boot({ sessionsDir, configPath })

  const invalid = await postJson(handler, '/api/settings', { language: 'xx', refreshIntervalSec: -5, cacheTtlSec: 1.5, extra: 'ignored' })
  assert.equal(invalid.status, 400)
  assert.deepEqual(invalid.json, { ok: false, error: 'invalid settings', details: ['language', 'refreshIntervalSec', 'cacheTtlSec'] })
  assert.equal(fs.existsSync(settingsPath), false, '校验失败不应写文件')

  const tooBig = await postJson(handler, '/api/settings', { refreshIntervalSec: 3601 })
  assert.equal(tooBig.status, 400)
  assert.deepEqual(tooBig.json.details, ['refreshIntervalSec'])

  const badJson = await request(handler, '/api/settings', { method: 'POST', body: '{ language: en' })
  assert.equal(badJson.status, 400)
  assert.deepEqual(badJson.json, { ok: false, error: 'invalid JSON' })

  for (const body of ['[]', '"en"', '123', 'null', 'true']) {
    const r = await request(handler, '/api/settings', { method: 'POST', body })
    assert.equal(r.status, 400, body)
    assert.deepEqual(r.json, { ok: false, error: 'invalid settings' }, body)
  }

  // 恰好 16KB 以内正常处理；超过 16KB 返回 413（按真实流式请求体测试）
  const pad = ' '.repeat(16 * 1024 - 30)
  const edgeBody = JSON.stringify({ language: 'fr', pad })
  assert.ok(Buffer.byteLength(edgeBody) <= 16 * 1024)
  const edge = await request(handler, '/api/settings', { method: 'POST', chunks: [edgeBody.slice(0, 100), edgeBody.slice(100)] })
  assert.equal(edge.status, 200)
  assert.equal(edge.json.settings.language, 'fr')

  const big = Buffer.concat([Buffer.from('{"language":"de"'), Buffer.alloc(17 * 1024, 0x20), Buffer.from('}')])
  const tooLarge = await request(handler, '/api/settings', { method: 'POST', chunks: [big.subarray(0, 5000), big.subarray(5000)] })
  assert.equal(tooLarge.status, 413)
  assert.deepEqual(tooLarge.json, { ok: false, error: 'request body too large' })
  assert.equal(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).language, 'fr', '413 时不应改动已保存设置')

  // 只有 GET / POST 允许；其它路由仍然只允许 GET
  for (const method of ['PUT', 'DELETE', 'PATCH', 'HEAD']) {
    const r = await request(handler, '/dsh-cost-workbench/api/settings', { method })
    assert.equal(r.status, 405, method)
    assert.deepEqual(r.json, { ok: false, error: 'method not allowed' })
  }
  for (const p of ['/api/overview', '/api/i18n', '/api/health']) {
    const r = await request(handler, '/dsh-cost-workbench' + p, { method: 'POST', body: '{}' })
    assert.equal(r.status, 405, p)
  }

  // 非回环地址一律 403，且不读取/不改写设置
  for (const method of ['GET', 'POST']) {
    const r = await request(handler, '/api/settings', { method, remoteAddress: '192.168.1.9', body: '{"language":"ru"}' })
    assert.equal(r.status, 403, method)
    assert.deepEqual(r.json, { ok: false, error: 'loopback only' })
  }
  // 不存在的子路径仍是 404
  assert.equal((await request(handler, '/api/settings/extra')).status, 404)
})

test('/api/settings：设置文件损坏时返回默认值、error 说明，保存后自动修复', async () => {
  const { sessionsDir, configPath, settingsPath } = makeHome()
  fs.writeFileSync(settingsPath, 'not json at all', 'utf8')
  const { handler } = boot({ sessionsDir, configPath })

  const g = await request(handler, '/api/settings')
  assert.equal(g.status, 200)
  assert.deepEqual(g.json.settings, { ...DEFAULT_SETTINGS })
  assert.equal(typeof g.json.error, 'string')
  assert.ok(g.json.error.length > 0)

  const p = await postJson(handler, '/api/settings', { language: 'es' })
  assert.equal(p.status, 200)
  assert.equal(p.json.error, null)
  assert.equal(p.json.settings.language, 'es')
  assert.equal(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).language, 'es')
})

// ---------- HTTP：/api/i18n 与多语言总览 / 会话明细 ----------

test('/api/i18n：按语言返回字典，别名归一化，未知语言回落简体中文', async () => {
  const { sessionsDir, configPath } = makeHome()
  const { handler } = boot({ sessionsDir, configPath })

  const zh = await request(handler, '/dsh-cost-workbench/api/i18n')
  assert.equal(zh.status, 200)
  assert.equal(zh.headers['cache-control'], 'no-store')
  assert.equal(zh.json.ok, true)
  assert.equal(zh.json.lang, 'zh-CN')
  assert.equal(zh.json.defaultLang, 'zh-CN')
  assert.equal(zh.json.languages.length, 10)
  assert.deepEqual(zh.json.languages.map((l) => l.code), ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'pt', 'ru'])
  assert.equal(zh.json.messages['app.nav'], '费用工作台')
  assert.equal(Object.keys(zh.json.messages).length, 363)

  const cases = [
    ['en', 'en', 'Cost Workbench'],
    ['en-US', 'en', 'Cost Workbench'],
    ['zh-Hant', 'zh-TW', '費用工作台'],
    ['ja-JP', 'ja', 'コストワークベンチ'],
    ['ko', 'ko', '비용 워크벤치'],
    ['de-DE', 'de', 'Kosten-Workbench'],
    ['fr', 'fr', 'Workbench des coûts'],
    ['es-419', 'es', 'Workbench de costes'],
    ['pt-BR', 'pt', 'Workbench de custos'],
    ['ru-RU', 'ru', 'Мастерская расходов'],
    ['xx-YY', 'zh-CN', '费用工作台'],
  ]
  for (const [q, lang, nav] of cases) {
    const r = await request(handler, '/dsh-cost-workbench/api/i18n?lang=' + encodeURIComponent(q))
    assert.equal(r.status, 200, q)
    assert.equal(r.json.lang, lang, q)
    assert.equal(r.json.messages['app.nav'], nav, q)
    assert.deepEqual(Object.keys(r.json.messages).sort(), Object.keys(getMessages(lang)).sort(), q)
  }
  assert.equal((await request(handler, '/api/i18n?lang=de')).json.messages['nav.settings'], 'Einstellungen')
})

test('/api/overview 与 /api/session：?lang= 只换建议文案，不触发重扫也不污染简体缓存', async () => {
  const { sessionsDir, configPath } = makeHome()
  const { handler } = boot({ sessionsDir, configPath, ttlMs: 60000 })

  // 第一次请求触发真实扫描
  const zh1 = await request(handler, '/dsh-cost-workbench/api/overview')
  assert.equal(zh1.json.rescanned, true)
  assert.equal(zh1.json.lang, 'zh-CN')
  const zhStep = zh1.json.suggestions.find((s) => s.kind === 'expensive-step')
  assert.ok(zhStep, '应包含最贵步骤建议')
  assert.equal(zhStep.title, '《演示会话》第 1 轮第 1 步花了 ¥1.40')
  assert.equal(zhStep.impactLabel, '这一步费用')

  // TTL 内用英文请求：不重扫，建议文案为英文
  const en = await request(handler, '/dsh-cost-workbench/api/overview?lang=en')
  assert.equal(en.status, 200)
  assert.equal(en.json.rescanned, false)
  assert.equal(en.json.scanMs, 0)
  assert.equal(en.json.source.changedFiles, 0)
  assert.equal(en.json.lang, 'en')
  assert.equal(en.json.totals.cost, 1.4)

  const tEn = createTranslator('en')
  const enStep = en.json.suggestions.find((s) => s.kind === 'expensive-step')
  assert.equal(enStep.title, 'turn 1, step 1 of “演示会话” cost ¥1.40')
  assert.equal(enStep.methods[0].rank, 'best')
  assert.equal(enStep.methods[0].title, tEn('sug.expensiveStep.m1.title'))
  assert.equal(enStep.methods[0].text, tEn('sug.expensiveStep.m1.text'))
  assert.equal(enStep.methods[0].cta, tEn('sug.actCopy'))
  assert.equal(enStep.methods[0].action.text, tEn('sug.tpl.wrapup'))
  assert.equal(enStep.methods[1].rank, 'alt')
  assert.equal(enStep.methods[1].action.text, tEn('sug.tpl.compress'))
  assert.equal(enStep.impactLabel, 'Cost of this step')
  for (const s of en.json.suggestions) {
    assert.equal(typeof s.title, 'string')
    assert.equal(/[\u4e00-\u9fff]/.test(s.title.replace('演示会话', '')), false, '英文标题不应残留中文：' + s.title)
    for (const m of s.methods) {
      assert.ok(m.title && m.text, '英文方法标题与步骤不应为空：' + m.id)
      assert.equal(/[\u4e00-\u9fff]/.test(m.title + m.text + m.cta), false, '英文方法不应残留中文：' + m.id)
      if (m.action && m.action.type === 'copy') assert.equal(/[\u4e00-\u9fff]/.test(m.action.text), false, '英文复制内容不应残留中文：' + m.id)
    }
    assert.equal(/[\u4e00-\u9fff]/.test(s.impactLabel), false, '英文标签不应残留中文：' + s.kind)
  }
  // 不受支持的语言回落简体中文
  const xx = await request(handler, '/dsh-cost-workbench/api/overview?lang=xx')
  assert.equal(xx.json.lang, 'zh-CN')
  assert.equal(xx.json.rescanned, false)
  assert.equal(xx.json.suggestions.find((s) => s.kind === 'expensive-step').title, '《演示会话》第 1 轮第 1 步花了 ¥1.40')

  // 其它语言（德文 / 俄文 / 繁体）走各自字典
  const de = await request(handler, '/dsh-cost-workbench/api/overview?lang=de-DE')
  assert.equal(de.json.lang, 'de')
  assert.equal(de.json.rescanned, false)
  const deStep = de.json.suggestions.find((s) => s.kind === 'expensive-step')
  assert.equal(deStep.title, 'Runde 1, Schritt 1 von „演示会话“ kostete ¥1.40')
  assert.equal(deStep.methods[0].title, createTranslator('de')('sug.expensiveStep.m1.title'))
  assert.equal(deStep.methods[1].action.text, createTranslator('de')('sug.tpl.compress'))
  assert.equal(deStep.impactLabel, 'Kosten dieses Schritts')
  const ru = await request(handler, '/dsh-cost-workbench/api/overview?lang=ru')
  assert.equal(ru.json.suggestions.find((s) => s.kind === 'expensive-step').impactLabel, createTranslator('ru')('sug.expensiveStep.impact'))
  const tw = await request(handler, '/dsh-cost-workbench/api/overview?lang=zh-TW')
  assert.equal(tw.json.lang, 'zh-TW')
  assert.equal(tw.json.suggestions.find((s) => s.kind === 'expensive-step').impactLabel, createTranslator('zh-TW')('sug.expensiveStep.impact'))

  // 再看简体：仍是简体且内容与原来一致
  const zh2 = await request(handler, '/dsh-cost-workbench/api/overview')
  assert.equal(zh2.json.lang, 'zh-CN')
  assert.equal(zh2.json.rescanned, false)
  assert.deepEqual(zh2.json.suggestions, zh1.json.suggestions)

  // 会话明细：?lang=en 时只带属于该会话的英文建议
  const detailEn = await request(handler, '/dsh-cost-workbench/api/session?id=session-demo&lang=en')
  assert.equal(detailEn.status, 200)
  assert.ok(detailEn.json.suggestions.length >= 1)
  assert.equal(detailEn.json.suggestions.every((s) => s.sessionId === 'session-demo'), true)
  assert.equal(detailEn.json.suggestions.find((s) => s.kind === 'expensive-step').title, 'turn 1, step 1 of “演示会话” cost ¥1.40')
  const detailZh = await request(handler, '/dsh-cost-workbench/api/session?id=session-demo')
  assert.equal(detailZh.json.suggestions.find((s) => s.kind === 'expensive-step').title, '《演示会话》第 1 轮第 1 步花了 ¥1.40')

  // 强制重扫后，多语言缓存被清空并重新生成
  writeSession(sessionsDir, 'ws', 'session-extra', sessionEvents('session-extra', '额外会话', { input: 2_000_000, output: 0 }))
  const forcedEn = await request(handler, '/dsh-cost-workbench/api/overview?refresh=1&lang=en')
  assert.equal(forcedEn.json.rescanned, true)
  assert.equal(forcedEn.json.lang, 'en')
  assert.equal(forcedEn.json.totals.sessions, 2)
  assert.equal(forcedEn.json.suggestions.find((s) => s.kind === 'expensive-step').impactLabel, 'Cost of this step')
  const zhAfter = await request(handler, '/dsh-cost-workbench/api/overview')
  assert.equal(zhAfter.json.rescanned, false)
  assert.equal(zhAfter.json.totals.sessions, 2)
  assert.equal(zhAfter.json.suggestions.find((s) => s.kind === 'expensive-step').impactLabel, '这一步费用')
})

test('设置与接口联动：POST 改 cacheTtlSec 立即影响后续 /api/overview 是否重扫', async () => {
  const { sessionsDir, configPath } = makeHome()
  const { handler } = boot({ sessionsDir, configPath }) // 不带 ttlMs：用设置里的 cacheTtlSec（默认 30 秒）

  const a = await request(handler, '/dsh-cost-workbench/api/overview')
  assert.equal(a.json.rescanned, true)
  assert.equal((await request(handler, '/api/overview')).json.rescanned, false)

  // 设为不缓存
  const off = await postJson(handler, '/api/settings', { cacheTtlSec: 0 })
  assert.equal(off.status, 200)
  writeSession(sessionsDir, 'ws', 'session-two', sessionEvents('session-two', '第二个会话', { input: 2_000_000, output: 0 }))
  const b = await request(handler, '/dsh-cost-workbench/api/overview')
  assert.equal(b.json.rescanned, true)
  assert.equal(b.json.totals.sessions, 2)
  assert.equal(b.json.totals.cost, 3.4)
  // 即使文件没变，0 缓存也会重新扫描
  assert.equal((await request(handler, '/api/overview')).json.rescanned, true)

  // 设为 300 秒缓存 + 自动刷新间隔 15 秒
  const on = await postJson(handler, '/api/settings', { cacheTtlSec: 300, refreshIntervalSec: 15 })
  assert.equal(on.status, 200)
  assert.deepEqual(on.json.settings, { language: 'auto', refreshIntervalSec: 15, cacheTtlSec: 300 })
  writeSession(sessionsDir, 'ws', 'session-three', sessionEvents('session-three', '第三个会话', { input: 3_000_000, output: 0 }))
  const c = await request(handler, '/api/overview')
  assert.equal(c.json.rescanned, false)
  assert.equal(c.json.totals.sessions, 2)
  const d = await request(handler, '/api/overview?refresh=1')
  assert.equal(d.json.rescanned, true)
  assert.equal(d.json.totals.sessions, 3)

  // 改回 0 后又恢复“每次请求都检查”
  await postJson(handler, '/api/settings', { cacheTtlSec: 0 })
  assert.equal((await request(handler, '/api/overview')).json.rescanned, true)
})

// ---------- 客户端静态检查 ----------

test('client.js：包含设置页、自动刷新与多语言运行时的关键标识', () => {
  const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  for (const needle of [
    '/api/settings',
    '/api/i18n?lang=',
    'SettingsTab',
    'I18nContext',
    'nav.settings',
    'set.save',
    'set.reset',
    'set.refresh',
    'set.language',
    'set.ttl',
    'refreshIntervalSec',
    'cacheTtlSec',
    'visibilityState',
    'setInterval',
    'clearInterval',
    'applyLocale',
    'BOOT_TEXT',
    'matchLang',
    'detectLang',
  ]) {
    assert.ok(client.includes(needle), 'client.js 缺少 ' + needle)
  }
  // 自动刷新：未就绪或间隔 <= 0（关闭）时不启动定时器；定时器只在页面可见时静默刷新
  assert.match(client, /if\s*\(!booted\s*\|\|\s*sec\s*<=\s*0\)\s*return/, '自动刷新间隔为 0（或未就绪）时应不启动定时器')
  assert.match(client, /setInterval\(function \(\) \{[\s\S]{0,200}visibilityState !== 'visible'\) return[\s\S]{0,200}Math\.min\(sec, 3600\) \* 1000\)/, '自动刷新应受设置间隔驱动并限制在 3600 秒内')
})
