import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import * as plugin from '../index.js'

const { apply, createWorkbench, ROUTE_PREFIX, VERSION, name } = plugin

const VALLEY = Date.UTC(2026, 11, 28, 12, 0, 0) // 周一 20:00 北京，谷价

function makeHome() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-index-'))
  const dshHome = path.join(root, 'dsh')
  const sessionsDir = path.join(dshHome, 'sessions')
  const dir = path.join(sessionsDir, 'ws', 'session-demo')
  fs.mkdirSync(dir, { recursive: true })
  const events = [
    { type: 'session', id: 'session-demo', createdAt: VALLEY - 1000, cwd: 'C:\\work\\demo' },
    { type: 'session/title', time: VALLEY - 500, data: { title: '演示会话' } },
    { type: 'step/start', time: VALLEY - 10, data: { turn: 1, step: 1 } },
    { type: 'assistant/message', time: VALLEY, data: { turn: 1, step: 1, message: { role: 'assistant', source: { provider: 'deepseek', model: 'deepseek-v4.1-flash' } }, usage: { inputTokens: 1_000_000, outputTokens: 100_000 } } },
    { type: 'tool/call', time: VALLEY + 1, data: { turn: 1, step: 1, callId: 'c1', name: 'pwsh' } },
    { type: 'tool/result', time: VALLEY + 101, data: { turn: 1, step: 1, message: { toolCallId: 'c1', isError: false } } },
  ]
  const buf = Buffer.concat(events.map((e) => zlib.zstdCompressSync(Buffer.from(JSON.stringify(e) + '\n', 'utf8'))))
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), buf)
  return { dshHome, sessionsDir, configPath: path.join(dshHome, 'cost-workbench.json') }
}

function boot(config, extra = {}) {
  const routes = []
  const effects = []
  const injected = []
  const warnings = []
  const ctx = {
    logger: { warn: (message) => warnings.push(message), error: (message) => warnings.push('error:' + message), info: () => {} },
    inject(deps, callback) {
      injected.push(deps)
      callback({
        effect(fn, label) { effects.push(label); fn() },
        webServer: { register(route) { routes.push(route); return () => {} } },
      })
    },
  }
  apply(ctx, config, extra)
  return { routes, effects, injected, warnings }
}

function request(handler, url, { method = 'GET', remoteAddress = '127.0.0.1', hasSocket = true } = {}) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 0,
      headers: null,
      body: '',
      headersSent: false,
      writeHead(status, headers) {
        this.statusCode = status
        this.headers = headers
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
    Promise.resolve(handler(req, res)).catch(reject)
  })
}

test('插件导出：名称、版本、路由前缀与 apply', () => {
  assert.equal(name, 'dsh-cost-workbench')
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(VERSION, pkg.version)
  assert.equal(ROUTE_PREFIX, '/dsh-cost-workbench')
  assert.equal(typeof apply, 'function')
  assert.equal(typeof createWorkbench, 'function')
})

test('客户端页脚版本号与 package.json 一致', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(client.includes("const VERSION = '" + pkg.version + "'"), 'client.js 的 VERSION 应与 package.json 一致')
  assert.ok(client.includes("' · dsh-cost-workbench v' + VERSION + ' · '"), 'client.js 页脚应使用 VERSION 常量')
})

test('apply：通过 ctx.inject([webServer]) 注册前缀路由并保留 effect 标签', () => {
  const { dshHome } = makeHome()
  const { routes, effects, injected } = boot({ sessionsDir: path.join(dshHome, 'sessions'), configPath: path.join(dshHome, 'cost-workbench.json'), ttlMs: 0 })
  assert.deepEqual(injected, [['webServer']])
  assert.equal(routes.length, 1)
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].path, '/dsh-cost-workbench')
  assert.equal(typeof routes[0].handler, 'function')
  assert.deepEqual(effects, ['dsh-cost-workbench: http route'])
})

test('/api/health：仅回环地址可访问，GET 才允许', async () => {
  const { routes } = boot({})
  const handler = routes[0].handler
  for (const addr of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
    const r = await request(handler, '/dsh-cost-workbench/api/health', { remoteAddress: addr })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, { ok: true, name: 'dsh-cost-workbench', version: VERSION })
    assert.equal(r.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(r.headers['cache-control'], 'no-store')
    assert.equal(r.headers['x-content-type-options'], 'nosniff')
    assert.equal(r.headers['content-length'], String(Buffer.byteLength(r.body)))
  }
  // 没有 socket 信息时按本机处理（例如内部调用）
  assert.equal((await request(handler, '/dsh-cost-workbench/api/health', { hasSocket: false })).status, 200)
  // 非回环地址一律 403，且不扫描数据
  for (const addr of ['10.0.0.5', '192.168.1.20', '::ffff:10.0.0.5', 'fe80::1']) {
    const r = await request(handler, '/dsh-cost-workbench/api/overview', { remoteAddress: addr })
    assert.equal(r.status, 403)
    assert.deepEqual(r.json, { ok: false, error: 'loopback only' })
  }
  // 非 GET 一律 405
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']) {
    const r = await request(handler, '/dsh-cost-workbench/api/overview', { method })
    assert.equal(r.status, 405)
    assert.deepEqual(r.json, { ok: false, error: 'method not allowed' })
  }
})

test('路由同时兼容带前缀与已被剥离前缀的 req.url', async () => {
  const { routes } = boot({})
  const handler = routes[0].handler
  for (const url of ['/dsh-cost-workbench/api/health', '/api/health', '/dsh-cost-workbench/api/health?x=1']) {
    const r = await request(handler, url)
    assert.equal(r.status, 200, url)
    assert.equal(r.json.ok, true)
  }
  for (const url of ['/dsh-cost-workbench/api/nope', '/api/nope', '/dsh-cost-workbench/extra/api/health', '/other/api/health']) {
    const r = await request(handler, url)
    assert.equal(r.status, 404, url)
    assert.deepEqual(r.json, { ok: false, error: 'not found' })
  }
  for (const url of ['/dsh-cost-workbench', '/dsh-cost-workbench/']) {
    assert.equal((await request(handler, url)).status, 404, url)
  }
})

test('/api/overview：返回汇总数据，TTL 内复用缓存，refresh=1 / refresh=true 强制重扫', async () => {
  const { dshHome, sessionsDir, configPath } = makeHome()
  const { routes } = boot({ sessionsDir, configPath, ttlMs: 60000 })
  const handler = routes[0].handler

  const first = await request(handler, '/dsh-cost-workbench/api/overview')
  assert.equal(first.status, 200)
  assert.equal(first.json.ok, true)
  assert.equal(first.json.rescanned, true)
  assert.equal(typeof first.json.scanMs, 'number')
  assert.equal(first.json.currency, 'CNY')
  assert.equal(first.json.totals.sessions, 1)
  assert.equal(first.json.totals.cost, 1.4) // 1M × 1 + 0.1M × 4
  assert.equal(first.json.totals.steps, 1)
  assert.equal(first.json.source.dir, sessionsDir)
  assert.equal(first.json.source.missing, false)
  assert.equal(first.json.source.files, 1)
  assert.equal(first.json.source.changedFiles, 1)
  assert.equal(first.json.pricing.configPath, configPath)
  assert.equal(first.json.pricing.configFound, false)
  assert.equal(first.json.sessions[0].id, 'session-demo')
  assert.equal(first.json.sessions[0].title, '演示会话')
  assert.equal(first.json.tools[0].name, 'pwsh')
  assert.equal(first.json.tools[0].cost, 1.4)
  assert.equal(Array.isArray(first.json.suggestions), true)
  assert.equal(first.body.includes('"steps":['), false) // 总览不带步骤明细

  const second = await request(handler, '/api/overview')
  assert.equal(second.status, 200)
  assert.equal(second.json.rescanned, false)
  assert.equal(second.json.scanMs, 0)
  assert.equal(second.json.source.changedFiles, 0)
  assert.equal(second.json.totals.cost, 1.4)

  for (const q of ['refresh=1', 'refresh=true']) {
    const forced = await request(handler, '/api/overview?' + q)
    assert.equal(forced.status, 200)
    assert.equal(forced.json.rescanned, true, q)
    assert.equal(forced.json.source.changedFiles, 0, q)
  }
  // refresh=0 或其它值不触发重扫
  const noForce = await request(handler, '/api/overview?refresh=0')
  assert.equal(noForce.json.rescanned, false)
})

test('/api/session：参数校验、404 与正常明细', async () => {
  const { dshHome, sessionsDir, configPath } = makeHome()
  const { routes } = boot({ sessionsDir, configPath, ttlMs: 60000 })
  const handler = routes[0].handler

  for (const q of ['', '?id=', '?id=..%2F..%2Fsecret', '?id=' + 'a'.repeat(181), '?id=has%20space', '?id=a%2Fb', '?id=%3Cscript%3E']) {
    const r = await request(handler, '/dsh-cost-workbench/api/session' + q)
    assert.equal(r.status, 400, q)
    assert.deepEqual(r.json, { ok: false, error: 'invalid session id' })
  }
  const missing = await request(handler, '/dsh-cost-workbench/api/session?id=session-nope')
  assert.equal(missing.status, 404)
  assert.deepEqual(missing.json, { ok: false, error: 'session not found' })

  const ok = await request(handler, '/dsh-cost-workbench/api/session?id=session-demo')
  assert.equal(ok.status, 200)
  assert.equal(ok.json.ok, true)
  assert.equal(ok.json.session.id, 'session-demo')
  assert.equal(ok.json.session.title, '演示会话')
  assert.equal(ok.json.session.cost, 1.4)
  assert.equal(ok.json.session.toolCost, 1.4)
  assert.equal(ok.json.session.chatCost, 0)
  assert.equal(ok.json.session.totalSteps, 1)
  assert.equal(ok.json.session.steps[0].perToolShare, 1.4)
  assert.equal('file' in ok.json.session, false)
  assert.equal('days' in ok.json.session, false)
  assert.equal(Array.isArray(ok.json.suggestions), true)
  assert.equal(ok.json.suggestions.every((s) => s.sessionId === 'session-demo'), true)
  assert.equal(typeof ok.json.builtAt, 'number')
  // 同一个会话请求会先用总览扫描的结果，不再重复解析
  assert.equal(ok.json.builtAt > 0, true)
  // id 允许点、下划线、连字符
  const dotted = await request(handler, '/dsh-cost-workbench/api/session?id=session.demo_x-1')
  assert.equal(dotted.status, 404)
})

test('配置：sessionsDir / configPath / ttlMs 传入 createWorkbench，非法值被忽略', async () => {
  const { dshHome, sessionsDir, configPath } = makeHome()
  const { routes } = boot({ sessionsDir, configPath, ttlMs: 60000 })
  const first = await request(routes[0].handler, '/api/overview')
  assert.equal(first.json.source.dir, sessionsDir)
  assert.equal(first.json.pricing.configPath, configPath)

  // 非法配置：忽略，回落到默认值（DSH_HOME 或 ~/.dsh），不会抛错
  const fallback = boot({ sessionsDir: '   ', configPath: 42, ttlMs: 'abc' })
  const r = await request(fallback.routes[0].handler, '/api/health')
  assert.equal(r.status, 200)
  const bad = boot(null)
  assert.equal((await request(bad.routes[0].handler, '/api/health')).status, 200)
})

test('异常与日志：无法解析的请求地址返回 500 JSON；坏会话文件只记日志不影响接口', async () => {
  const { dshHome, sessionsDir, configPath } = makeHome()
  // 放一个坏文件
  const badDir = path.join(sessionsDir, 'ws', 'session-bad')
  fs.mkdirSync(badDir, { recursive: true })
  fs.writeFileSync(path.join(badDir, 'session.v4.jsonl.zstd'), 'garbage not zstd')
  // 通过 DSH_HOME 走默认路径，验证日志回调传到宿主 logger.warn
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  try {
    const { routes, warnings } = boot(undefined)
    const overview = await request(routes[0].handler, '/dsh-cost-workbench/api/overview?refresh=1')
    assert.equal(overview.status, 200)
    assert.equal(overview.json.ok, true)
    assert.equal(overview.json.source.files, 2)
    assert.equal(overview.json.source.sessions, 1)
    assert.equal(overview.json.source.errors, 1)
    assert.equal(overview.json.totals.cost, 1.4)
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /^dsh-cost-workbench: 读取会话失败 session-bad：/)
    assert.equal(overview.json.pricing.configPath, configPath)

    // 非法 URL 在 try 之外抛出，由 apply 里的兜底 catch 转成 500 JSON
    const broken = await request(routes[0].handler, 'http://[invalid')
    assert.equal(broken.status, 500)
    assert.equal(broken.json.ok, false)
    assert.equal(typeof broken.json.error, 'string')
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
  }

  // 没有 logger 时也不应抛错
  const routes2 = []
  apply({ inject(deps, cb) { cb({ effect(fn) { fn() }, webServer: { register(r) { routes2.push(r) } } }) } }, { sessionsDir, configPath, ttlMs: 0 })
  const r = await request(routes2[0].handler, '/dsh-cost-workbench/api/overview?refresh=1')
  assert.equal(r.status, 200)
  assert.equal(r.json.source.errors, 1)
})

test('apply：webServer 不可用时不注册路由也不抛错', () => {
  assert.doesNotThrow(() => apply({ inject() {} }, {}))
  const calls = []
  assert.doesNotThrow(() => apply({ inject(deps, cb) { cb({ effect(fn) { calls.push(fn) }, webServer: null }) } }, {}))
})
