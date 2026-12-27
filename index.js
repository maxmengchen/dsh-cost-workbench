/**
 * 费用工作台（dsh-cost-workbench）宿主入口。
 *
 * 提供只读的本机 HTTP 接口（仅回环地址可访问），供同源客户端页面读取：
 *   GET /dsh-cost-workbench/api/overview[?refresh=1]   全部会话的汇总、模型/工具/每日分布、会话列表、优化建议
 *   GET /dsh-cost-workbench/api/session?id=<id>        单个会话的费用明细（模型、工具归因、最贵的步骤）
 *   GET /dsh-cost-workbench/api/health                 插件存活检查（不扫描）
 *
 * 不依赖 DSH 的私有服务，直接读取会话日志目录；只读，不写回任何会话。
 */
import { createWorkbench } from './lib/workbench.js'

const ROUTE_PREFIX = '/dsh-cost-workbench'
const VERSION = '0.2.2' // 与 package.json 的 version 保持一致（test/index.test.js 会校验）
const SESSION_ID_RE = /^[A-Za-z0-9._-]{1,180}$/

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

async function handleRoute(workbench, req, res) {
  if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: 'loopback only' })
  if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
  const url = new URL(req.url ?? '/', 'http://localhost')
  const pathname = routePath(url)

  try {
    if (pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, name, version: VERSION })
    }
    if (pathname === '/api/overview') {
      const force = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true'
      const data = await workbench.getOverview(force)
      return sendJson(res, 200, data)
    }
    if (pathname === '/api/session') {
      const id = url.searchParams.get('id') || ''
      if (!SESSION_ID_RE.test(id)) return sendJson(res, 400, { ok: false, error: 'invalid session id' })
      const force = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true'
      const data = await workbench.getSession(id, force)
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
