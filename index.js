/**
 * Token 账本（dsh-cost-workbench）宿主入口。
 *
 * 提供只读的本机 HTTP 接口（仅回环地址可访问），供同源客户端页面读取：
 *   GET  /dsh-cost-workbench/api/overview[?refresh=1][&lang=en]   全部会话的汇总、模型/工具/每日分布、会话列表、优化建议
 *   GET  /dsh-cost-workbench/api/session?id=<id>[&lang=en]        单个会话的费用明细（模型、工具归因、最贵的步骤）
 *   GET  /dsh-cost-workbench/api/i18n?lang=<code>                 某语言的界面文案与优化建议模板
 *   GET  /dsh-cost-workbench/api/settings                         读取设置（语言、自动刷新间隔、数据缓存时长）
 *   POST /dsh-cost-workbench/api/settings                         保存设置（JSON 请求体，可只传要改的字段）
 *   POST /dsh-cost-workbench/api/free-models                      把某个模型手动加入免费列表（写入自定义单价文件）
 *   GET  /dsh-cost-workbench/api/health                           插件存活检查（不扫描）
 *
 * 不依赖 DSH 的私有服务，直接读取会话日志目录；只读，不写回任何会话。
 */
import { createWorkbench } from './lib/workbench.js'
import { DEFAULT_LANG, LANGUAGES, getMessages, normalizeLang } from './lib/i18n.js'

const ROUTE_PREFIX = '/dsh-cost-workbench'
const VERSION = '0.4.0' // 与 package.json 的 version 保持一致（test/index.test.js 会校验）
const SESSION_ID_RE = /^[A-Za-z0-9._-]{1,180}$/
const MAX_BODY_BYTES = 16 * 1024

export const name = 'dsh-cost-workbench'

function sendJson(res, status, payload) {
  let body
  try {
    body = Buffer.from(JSON.stringify(payload), 'utf8')
  } catch (error) {
    body = Buffer.from(JSON.stringify({ ok: false, error: '响应序列化失败' }), 'utf8')
    status = 500
  }
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': String(body.length),
  })
  res.end(body)
}

function isLoopback(req) {
  const address = req?.socket?.remoteAddress
  return address === undefined || address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

function routePath(url) {
  const pathname = url.pathname || '/'
  if (pathname === ROUTE_PREFIX) return '/'
  if (pathname.startsWith(ROUTE_PREFIX + '/')) return pathname.slice(ROUTE_PREFIX.length) || '/'
  return pathname
}

/** 读取请求体（最多 MAX_BODY_BYTES）；同时兼容真实 IncomingMessage（异步可迭代）和测试里的简化 req。 */
async function readBody(req) {
  if (req && typeof req.body === 'string') return req.body
  if (req && Buffer.isBuffer(req.body)) return req.body.toString('utf8')
  if (!req || typeof req[Symbol.asyncIterator] !== 'function') return ''
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buf.length
    if (size > MAX_BODY_BYTES) return null
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function langOf(url) {
  return normalizeLang(url.searchParams.get('lang') || DEFAULT_LANG)
}

async function handleRoute(workbench, req, res) {
  if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: 'loopback only' })
  const url = new URL(req.url ?? '/', 'http://localhost')
  const pathname = routePath(url)
  const method = req.method || 'GET'
  const isSettings = pathname === '/api/settings'
  const isFreeModels = pathname === '/api/free-models'
  const allowed = isSettings ? (method === 'GET' || method === 'POST') : isFreeModels ? method === 'POST' : method === 'GET'
  if (!allowed) {
    return sendJson(res, 405, { ok: false, error: 'method not allowed' })
  }

  try {
    if (pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, name, version: VERSION })
    }
    if (pathname === '/api/i18n') {
      const lang = langOf(url)
      return sendJson(res, 200, { ok: true, lang, defaultLang: DEFAULT_LANG, languages: LANGUAGES, messages: getMessages(lang) })
    }
    if (pathname === '/api/settings') {
      if (method === 'GET') return sendJson(res, 200, workbench.getSettings())
      const raw = await readBody(req)
      if (raw === null) return sendJson(res, 413, { ok: false, error: 'request body too large' })
      let patch
      try {
        patch = JSON.parse(String(raw || '').replace(/^\uFEFF/, '') || '{}')
      } catch {
        return sendJson(res, 400, { ok: false, error: 'invalid JSON' })
      }
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return sendJson(res, 400, { ok: false, error: 'invalid settings' })
      const saved = workbench.saveSettings(patch)
      if (!saved.ok) return sendJson(res, 400, { ok: false, error: 'invalid settings', details: saved.errors })
      return sendJson(res, 200, saved)
    }
    if (pathname === '/api/free-models') {
      const raw = await readBody(req)
      if (raw === null) return sendJson(res, 413, { ok: false, error: 'request body too large' })
      let payload
      try {
        payload = JSON.parse(String(raw || '').replace(/^\uFEFF/, '') || '{}')
      } catch {
        return sendJson(res, 400, { ok: false, error: 'invalid JSON' })
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return sendJson(res, 400, { ok: false, error: 'invalid request' })
      }
      const saved = workbench.addFreeModel(payload.key)
      if (!saved.ok) return sendJson(res, 400, { ok: false, error: saved.error || 'invalid model key' })
      return sendJson(res, 200, saved)
    }
    if (pathname === '/api/overview') {
      const force = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true'
      const data = await workbench.getOverview(force, langOf(url))
      return sendJson(res, 200, data)
    }
    if (pathname === '/api/session') {
      const id = url.searchParams.get('id') || ''
      if (!SESSION_ID_RE.test(id)) return sendJson(res, 400, { ok: false, error: 'invalid session id' })
      const force = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true'
      const data = await workbench.getSession(id, force, langOf(url))
      if (!data) return sendJson(res, 404, { ok: false, error: 'session not found' })
      return sendJson(res, 200, data)
    }
    return sendJson(res, 404, { ok: false, error: 'not found' })
  } catch (error) {
    const message = String(error?.message || error || 'unknown error')
    return sendJson(res, 500, { ok: false, error: message })
  }
}

export function apply(ctx, config = {}) {
  const options = {}
  const cfg = config && typeof config === 'object' ? config : {}
  if (typeof cfg.sessionsDir === 'string' && cfg.sessionsDir.trim()) options.sessionsDir = cfg.sessionsDir.trim()
  if (typeof cfg.configPath === 'string' && cfg.configPath.trim()) options.configPath = cfg.configPath.trim()
  if (typeof cfg.settingsPath === 'string' && cfg.settingsPath.trim()) options.settingsPath = cfg.settingsPath.trim()
  if (cfg.ttlMs !== undefined && Number.isFinite(Number(cfg.ttlMs))) options.ttlMs = Number(cfg.ttlMs)
  options.log = (level, message) => {
    try {
      const sink = ctx?.logger?.[level]
      if (typeof sink === 'function') sink.call(ctx.logger, 'dsh-cost-workbench: ' + message)
    } catch {}
  }

  const workbench = createWorkbench(options)

  ctx.inject(['webServer'], (child) => {
    child.effect(
      () =>
        child.webServer.register({
          kind: 'prefix',
          path: ROUTE_PREFIX,
          handler: (req, res) => {
            handleRoute(workbench, req, res).catch((error) => {
              try {
                if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(error?.message || error) })
                else res.end()
              } catch {}
            })
          },
        }),
      'dsh-cost-workbench: http route',
    )
  })
}

export { createWorkbench, ROUTE_PREFIX, VERSION }
