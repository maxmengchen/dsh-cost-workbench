import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import * as plugin from '../index.js'
import { createWorkbench, normalizeOverrideKey } from '../lib/workbench.js'

const { apply } = plugin
const VALLEY = Date.UTC(2026, 11, 28, 12, 0, 0) // 周一 20:00 北京，谷价

function makeHome() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-free-models-'))
  const dshHome = path.join(root, 'dsh')
  const sessionsDir = path.join(dshHome, 'sessions')
  const dir = path.join(sessionsDir, 'ws', 'session-demo')
  fs.mkdirSync(dir, { recursive: true })
  const events = [
    { type: 'session', id: 'session-demo', createdAt: VALLEY - 1000, cwd: 'C:\\work\\demo' },
    { type: 'session/title', time: VALLEY - 500, data: { title: '演示会话' } },
    { type: 'step/start', time: VALLEY - 10, data: { turn: 1, step: 1 } },
    { type: 'assistant/message', time: VALLEY, data: { turn: 1, step: 1, message: { role: 'assistant', source: { provider: 'deepseek', model: 'deepseek-v4.1-flash' } }, usage: { inputTokens: 1_000_000, outputTokens: 100_000 } } },
    { type: 'assistant/message', time: VALLEY + 10, data: { turn: 1, step: 2, message: { role: 'assistant', source: { provider: 'acme', model: 'mystery' } }, usage: { inputTokens: 500_000, outputTokens: 50_000 } } },
  ]
  const buf = Buffer.concat(events.map((e) => zlib.zstdCompressSync(Buffer.from(JSON.stringify(e) + '\n', 'utf8'))))
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), buf)
  return {
    root,
    dshHome,
    sessionsDir,
    configPath: path.join(dshHome, 'cost-workbench.json'),
    settingsPath: path.join(dshHome, 'cost-workbench.settings.json'),
  }
}

function boot(config) {
  const routes = []
  const ctx = {
    logger: { warn() {}, error() {}, info() {} },
    inject(deps, callback) {
      callback({
        effect(fn) { fn() },
        webServer: { register(route) { routes.push(route); return () => {} } },
      })
    },
  }
  apply(ctx, config)
  return { handler: routes[0].handler }
}

function request(handler, url, { method = 'GET', remoteAddress = '127.0.0.1', hasSocket = true, body, chunks } = {}) {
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
    const req = { url, method, socket: hasSocket ? { remoteAddress } : undefined }
    if (chunks !== undefined) {
      req[Symbol.asyncIterator] = async function* () {
        for (const c of chunks) yield Buffer.isBuffer(c) ? c : Buffer.from(String(c), 'utf8')
      }
    } else if (body !== undefined) {
      req.body = body
    }
    Promise.resolve(handler(req, res)).catch(reject)
  })
}

const postJson = (handler, url, data, opts = {}) => request(handler, url, { method: 'POST', body: JSON.stringify(data), ...opts })

test('normalizeOverrideKey：把显示名归一化为覆盖价键，拒绝空值与危险键', () => {
  assert.deepEqual(normalizeOverrideKey('a100million / deepseek-v4.1-flash-free'), { ok: true, key: 'a100million/deepseek-v4.1-flash-free' })
  assert.deepEqual(normalizeOverrideKey('  ollama/qwen3  '), { ok: true, key: 'ollama/qwen3' })
  assert.deepEqual(normalizeOverrideKey('deepseek-v4.1-flash'), { ok: true, key: 'deepseek-v4.1-flash' })
  assert.deepEqual(normalizeOverrideKey('openrouter/deepseek/deepseek-v4.1-flash:free'), { ok: true, key: 'openrouter/deepseek/deepseek-v4.1-flash:free' })
  for (const bad of ['', '   ', null, undefined, 42, {}, 'a/b\nc', 'a//b', '/a', 'a/', '__proto__', 'a/__proto__', 'constructor/x', 'a/'.repeat(120)]) {
    assert.equal(normalizeOverrideKey(bad).ok, false, String(bad))
  }
})

test('createWorkbench.addFreeModel：写入 overrides、保留其它字段，并让总览缓存立即失效重算', async () => {
  const { sessionsDir, configPath, settingsPath } = makeHome()
  fs.writeFileSync(configPath, JSON.stringify({
    note: 'keep me',
    holidays: ['2026-12-28'],
    overrides: { 'keep/me': { hit: 1, miss: 2, out: 3 } },
  }, null, 2), 'utf8')
  const wb = createWorkbench({ sessionsDir, configPath, settingsPath, ttlMs: 3600_000 })

  const ov1 = await wb.getOverview(false, 'zh-CN')
  assert.equal(ov1.totals.cost, 1.4, '只有 DeepSeek Flash 计入费用（1M×1 + 0.1M×4）')
  assert.equal(ov1.freeModels.length, 0)
  assert.equal(ov1.totals.freeCalls, 0)
  assert.ok(ov1.models.find((m) => m.key === 'deepseek / deepseek-v4.1-flash').promptTokens === 1_000_000)

  // 直接传页面上的显示形式（带空格）也能写成正确的键
  const added = wb.addFreeModel('deepseek / deepseek-v4.1-flash')
  assert.equal(added.ok, true)
  assert.equal(added.key, 'deepseek/deepseek-v4.1-flash')
  assert.equal(added.configPath, configPath)
  assert.equal(added.created, false)
  assert.equal(added.alreadyFree, false)
  assert.equal(added.replaced, false)
  const doc = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  assert.equal(doc.overrides['deepseek/deepseek-v4.1-flash'], 'free')
  assert.deepEqual(doc.overrides['keep/me'], { hit: 1, miss: 2, out: 3 })
  assert.deepEqual(doc.holidays, ['2026-12-28'])
  assert.equal(doc.note, 'keep me')

  // 即使缓存时长 1 小时，添加后总览也应立即按新单价重算
  const ov2 = await wb.getOverview(false, 'zh-CN')
  assert.equal(ov2.totals.cost, 0)
  assert.equal(ov2.freeModels.length, 1)
  const fm = ov2.freeModels[0]
  assert.equal(fm.key, 'deepseek / deepseek-v4.1-flash')
  assert.equal(fm.freeCalls, 1)
  assert.equal(fm.freeTokens, 1_100_000)
  assert.equal(fm.freeSaved, 1.4, '按内置 Flash 谷价参考价估算：1M×1 + 0.1M×4')
  assert.equal(ov2.totals.freeSaved, 1.4)
  assert.equal(ov2.models.filter((m) => num(m.freeCalls) === 0).length, 1)
  // Token 视图需要的字段在免费模型上同样齐全
  assert.equal(ov2.models.find((m) => m.key === fm.key).tokenShare, 1_100_000 / 1_650_000)
  assert.equal(fm.outputTokens, 100_000)

  // 重复添加：已是免费，不再改写文件
  const again = wb.addFreeModel('deepseek/deepseek-v4.1-flash')
  assert.equal(again.ok, true)
  assert.equal(again.alreadyFree, true)
  assert.equal(again.replaced, false)

  // 已有自定义单价的模型改成免费：覆盖并标记 replaced
  const overridden = wb.addFreeModel('keep/me')
  assert.equal(overridden.ok, true)
  assert.equal(overridden.replaced, true)
  assert.equal(JSON.parse(fs.readFileSync(configPath, 'utf8')).overrides['keep/me'], 'free')

  // 配置文件不存在时新建
  fs.rmSync(configPath)
  const created = wb.addFreeModel('ollama/qwen3')
  assert.equal(created.ok, true)
  assert.equal(created.created, true)
  assert.deepEqual(JSON.parse(fs.readFileSync(configPath, 'utf8')), { overrides: { 'ollama/qwen3': 'free' } })

  function num(v) { return Number.isFinite(Number(v)) ? Number(v) : 0 }
})

test('createWorkbench.addFreeModel：坏 JSON 与非法结构不写盘，非法键被拒绝', async () => {
  const { sessionsDir, configPath, settingsPath } = makeHome()
  const wb = createWorkbench({ sessionsDir, configPath, settingsPath, ttlMs: 0 })

  fs.writeFileSync(configPath, '{ not json', 'utf8')
  const badJson = wb.addFreeModel('ollama/qwen3')
  assert.equal(badJson.ok, false)
  assert.match(badJson.error, /not valid JSON/)
  assert.equal(fs.readFileSync(configPath, 'utf8'), '{ not json', '坏 JSON 不应被覆盖')

  fs.writeFileSync(configPath, '[]', 'utf8')
  assert.equal(wb.addFreeModel('ollama/qwen3').ok, false)
  assert.equal(fs.readFileSync(configPath, 'utf8'), '[]')

  fs.writeFileSync(configPath, JSON.stringify({ overrides: ['x'] }), 'utf8')
  const badOverrides = wb.addFreeModel('ollama/qwen3')
  assert.equal(badOverrides.ok, false)
  assert.match(badOverrides.error, /overrides/)
  assert.equal(fs.readFileSync(configPath, 'utf8'), JSON.stringify({ overrides: ['x'] }))

  fs.rmSync(configPath)
  for (const bad of ['', '   ', '__proto__', 'a/__proto__', 'a//b']) {
    assert.equal(wb.addFreeModel(bad).ok, false, bad)
  }
  assert.equal(fs.existsSync(configPath), false, '非法键不应创建文件')
})

test('/api/free-models：POST 写入配置并刷新总览；方法、回环、请求体与键校验', async () => {
  const { sessionsDir, configPath, settingsPath } = makeHome()
  const { handler } = boot({ sessionsDir, configPath, settingsPath, ttlMs: 3600_000 })

  // 方法：只允许 POST
  for (const method of ['GET', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
    const r = await request(handler, '/dsh-cost-workbench/api/free-models', { method, body: '{}' })
    assert.equal(r.status, 405, method)
    assert.deepEqual(r.json, { ok: false, error: 'method not allowed' })
  }

  // 先加载总览，再通过接口添加免费模型（显示形式，带空格）
  const before = await request(handler, '/dsh-cost-workbench/api/overview?lang=zh-CN')
  assert.equal(before.json.totals.cost, 1.4)
  const added = await postJson(handler, '/dsh-cost-workbench/api/free-models', { key: 'deepseek / deepseek-v4.1-flash' })
  assert.equal(added.status, 200)
  assert.equal(added.json.ok, true)
  assert.equal(added.json.key, 'deepseek/deepseek-v4.1-flash')
  assert.equal(added.json.alreadyFree, false)
  assert.equal(JSON.parse(fs.readFileSync(configPath, 'utf8')).overrides['deepseek/deepseek-v4.1-flash'], 'free')

  const after = await request(handler, '/dsh-cost-workbench/api/overview?lang=zh-CN')
  assert.equal(after.json.totals.cost, 0)
  assert.equal(after.json.freeModels.length, 1)
  assert.equal(after.json.freeModels[0].key, 'deepseek / deepseek-v4.1-flash')

  // 重复添加返回 alreadyFree
  const again = await postJson(handler, '/dsh-cost-workbench/api/free-models', { key: 'deepseek/deepseek-v4.1-flash' })
  assert.equal(again.status, 200)
  assert.equal(again.json.alreadyFree, true)

  // 非回环地址：403，且不写配置
  const before403 = fs.readFileSync(configPath, 'utf8')
  const remote = await postJson(handler, '/api/free-models', { key: 'evil/model' }, { remoteAddress: '192.168.1.9' })
  assert.equal(remote.status, 403)
  assert.deepEqual(remote.json, { ok: false, error: 'loopback only' })
  assert.equal(fs.readFileSync(configPath, 'utf8'), before403)

  // 请求体校验
  const badJson = await request(handler, '/api/free-models', { method: 'POST', body: '{ key: x' })
  assert.equal(badJson.status, 400)
  assert.deepEqual(badJson.json, { ok: false, error: 'invalid JSON' })
  for (const payload of [[], 'x', null, 1]) {
    const r = await request(handler, '/api/free-models', { method: 'POST', body: JSON.stringify(payload) })
    if (payload === null) assert.equal(r.status, 400)
    assert.equal(r.status, 400, JSON.stringify(payload))
    assert.deepEqual(r.json, { ok: false, error: 'invalid request' })
  }
  const missing = await postJson(handler, '/api/free-models', {})
  assert.equal(missing.status, 400)
  assert.deepEqual(missing.json, { ok: false, error: 'invalid model key' })
  for (const key of ['', '  ', '__proto__', 'a/__proto__', 'a//b', 'a/b\nc', 42]) {
    const r = await postJson(handler, '/api/free-models', { key })
    assert.equal(r.status, 400, String(key))
    assert.equal(r.json.ok, false)
  }
  assert.equal(fs.readFileSync(configPath, 'utf8'), before403, '校验失败不应改写配置')

  // 超出 16KB 的流式请求体：413
  const big = '{"key":"' + 'a'.repeat(20_000) + '"}'
  const tooLarge = await request(handler, '/api/free-models', { method: 'POST', chunks: [big.slice(0, 9000), big.slice(9000)] })
  assert.equal(tooLarge.status, 413)
  assert.deepEqual(tooLarge.json, { ok: false, error: 'request body too large' })
  assert.equal(fs.readFileSync(configPath, 'utf8'), before403)
})
