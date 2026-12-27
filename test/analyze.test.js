import test from 'node:test'
import assert from 'node:assert/strict'
import { buildOverview, buildSuggestions, foldSession, workspaceLabel } from '../lib/analyze.js'
import { createPricer, roundMoney } from '../lib/pricing.js'

// 2026-12-28 周一 20:00（北京时间），谷价时段。
const T0 = Date.UTC(2026, 11, 28, 12, 0, 0)
const pricer = createPricer({})

function msg(turn, step, provider, model, usage, time) {
  return {
    type: 'assistant/message',
    time,
    data: { turn, step, message: { role: 'assistant', source: { kind: 'model', provider, model } }, usage },
  }
}
function call(turn, step, callId, name, time) {
  return { type: 'tool/call', time, data: { turn, step, callId, name, arguments: '{}' } }
}
function result(turn, step, callId, time, isError = false) {
  return { type: 'tool/result', time, data: { turn, step, message: { role: 'tool', toolCallId: callId, isError, content: 'x' } } }
}

function sessionAEvents() {
  return [
    { type: 'session', version: 4, id: 'sess-a', createdAt: T0 - 1000, cwd: 'C:\\work\\alpha' },
    { type: 'session/title', time: T0 - 500, data: { title: '  修复登录问题  ' } },
    { type: 'turn/start', time: T0 - 400, data: { turn: 1 } },
    { type: 'step/start', time: T0 - 300, data: { turn: 1, step: 1 } },
    // 第 1 步：纯对话，未命中 1M × 1 = ¥1.00
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 1_000_000 }, T0),
    { type: 'step/start', time: T0 + 500, data: { turn: 1, step: 2 } },
    // 第 2 步：缓存命中 1M × 0.02 + 输出 1M × 4 = ¥4.02，随后两个工具调用均摊为 ¥2.01
    msg(1, 2, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 0, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0, totalTokens: 2_000_000 }, T0 + 600),
    call(1, 2, 'c1', 'pwsh', T0 + 1000),
    call(1, 2, 'c2', 'read', T0 + 1500),
    result(1, 2, 'c2', T0 + 2500, false),
    result(1, 2, 'c1', T0 + 3000, true),
    result(1, 2, 'c1', T0 + 9000, true), // 重复结果应被忽略
    { type: 'step/start', time: T0 + 3500, data: { turn: 1, step: 3 } },
    // 第 3 步：未定价模型 + MCP 工具调用
    msg(1, 3, 'acme', 'mystery-1', { inputTokens: 500, outputTokens: 250 }, T0 + 3600),
    call(1, 3, 'c3', 'mcp__search__q', T0 + 4000),
    result(1, 3, 'c3', T0 + 4500, false),
    result(1, 3, 12345, T0 + 4600, false), // 找不到对应调用的结果应被忽略
    // 没有 usage 的 assistant/message：只计 usageMissing
    { type: 'assistant/message', time: T0 + 5000, data: { turn: 1, step: 4, message: { source: { provider: 'deepseek', model: 'deepseek-v4.1-flash' } } } },
    // 第 2 轮：重试与失败尝试
    { type: 'turn/start', time: T0 + 6000, data: { turn: 2 } },
    { type: 'llm/retry', time: T0 + 6100, data: { turn: 2, step: 1, attempt: 1 } },
    { type: 'assistant/attempt', time: T0 + 6200, data: { turn: 2, step: 1, failure: { message: 'boom' }, stream: [] } },
    { type: 'assistant/attempt', time: T0 + 6300, data: { turn: 2, step: 1, stream: [{ type: 'finish', chunk: { type: 'finish', reason: { kind: 'error' } } }] } },
    { type: 'assistant/attempt', time: T0 + 6400, data: { turn: 2, step: 1, stream: [{ type: 'finish', reason: { kind: 'stop' } }] } },
    { type: 'session/end', time: T0 + 10000 },
  ]
}

function sessionBEvents() {
  return [
    { type: 'session', version: 4, id: 'sess-b', createdAt: T0 - 5000, cwd: '/home/u/beta' },
    // Pro 谷价：未命中 2M × 4.5 + 输出 1M × 13.5 = ¥22.50
    msg(1, 1, 'deepseek', 'deepseek-v4.1-pro', { inputTokens: 2_000_000, outputTokens: 1_000_000 }, T0),
  ]
}

const fold = (events, price = pricer.price) => foldSession(events, { price })

test('workspaceLabel：取路径最后一段', () => {
  assert.equal(workspaceLabel('C:\\work\\alpha\\'), 'alpha')
  assert.equal(workspaceLabel('/home/u/beta'), 'beta')
  assert.equal(workspaceLabel(''), '未知工作区')
  assert.equal(workspaceLabel(undefined), '未知工作区')
  assert.equal(workspaceLabel('/'), '未知工作区')
})

test('foldSession：会话 A 的费用、token、均摊归因与重试统计', () => {
  const s = fold(sessionAEvents())
  assert.equal(s.id, 'sess-a')
  assert.equal(s.title, '修复登录问题')
  assert.equal(s.cwd, 'C:\\work\\alpha')
  assert.equal(s.workspace, 'alpha')
  assert.equal(s.createdAt, T0 - 1000)
  assert.equal(s.updatedAt, T0 + 10000)
  assert.equal(s.turns, 2)
  assert.equal(s.stepCount, 3) // 3 条 step/start 事件
  assert.equal(s.steps.length, 4) // 步骤明细还包含只有重试记录的第 2 轮第 1 步

  assert.equal(s.modelCalls, 3)
  assert.equal(s.usageMissing, 1)
  assert.equal(s.pricedCalls, 2)
  assert.equal(s.unpricedCalls, 1)
  assert.equal(s.unpricedTokens, 750)
  assert.equal(s.cost, 5.02)
  assert.equal(s.pricedCost, 5.02)
  assert.equal(s.inputTokens, 1_000_500)
  assert.equal(s.cacheReadTokens, 1_000_000)
  assert.equal(s.cacheWriteTokens, 0)
  assert.equal(s.outputTokens, 1_000_250)
  assert.equal(s.totalTokens, 3_000_750)
  assert.equal(s.missPenalty, 0.98)
  assert.equal(s.chatCost, 1)
  assert.equal(s.toolCost, 4.02)
  assert.equal(roundMoney(s.chatCost + s.toolCost), s.cost)
  assert.equal(s.toolCalls, 3)
  assert.equal(s.toolMs, 3500)
  assert.equal(s.toolErrors, 1)
  assert.equal(s.retries, 1)
  assert.equal(s.failedAttempts, 2)

  // 模型
  assert.deepEqual(s.models.map((m) => m.key), ['deepseek / deepseek-v4.1-flash', 'acme / mystery-1'])
  const flash = s.models[0]
  assert.equal(flash.provider, 'deepseek')
  assert.equal(flash.model, 'deepseek-v4.1-flash')
  assert.equal(flash.modelCalls, 2)
  assert.equal(flash.cost, 5.02)
  assert.equal(flash.builtinCalls, 2)
  assert.equal(flash.overrideCalls, 0)
  assert.equal(flash.unpricedCalls, 0)
  assert.equal(flash.totalTokens, 3_000_000)
  const mystery = s.models[1]
  assert.equal(mystery.modelCalls, 1)
  assert.equal(mystery.cost, 0)
  assert.equal(mystery.unpricedCalls, 1)
  assert.equal(mystery.unpricedTokens, 750)
  assert.equal(mystery.builtinCalls, 0)

  // 工具：按归因费用降序；pwsh 与 read 同价时保持出现顺序
  const byName = Object.fromEntries(s.tools.map((t) => [t.name, t]))
  assert.deepEqual(s.tools.map((t) => t.name), ['pwsh', 'read', 'mcp__search__q'])
  assert.equal(byName.pwsh.cost, 2.01)
  assert.equal(byName.pwsh.calls, 1)
  assert.equal(byName.pwsh.attributedCalls, 1)
  assert.equal(byName.pwsh.errors, 1)
  assert.equal(byName.pwsh.ms, 2000)
  assert.equal(byName.pwsh.measuredCalls, 1)
  assert.equal(byName.read.cost, 2.01)
  assert.equal(byName.read.ms, 1000)
  assert.equal(byName.read.errors, 0)
  assert.equal(byName['mcp__search__q'].cost, 0)
  assert.equal(byName['mcp__search__q'].calls, 1)
  assert.equal(byName['mcp__search__q'].attributedCalls, 1)
  assert.equal(byName['mcp__search__q'].ms, 500)

  // 步骤：按费用降序，最贵的在前
  assert.deepEqual(s.steps.map((st) => st.key), ['t1:s2', 't1:s1', 't1:s3', 't2:s1'])
  const [step2, step1, step3, retryStep] = s.steps
  assert.equal(step1.cost, 1)
  assert.deepEqual(step1.tools, [])
  assert.equal(step1.perToolShare, 0)
  assert.equal(step1.modelKey, 'deepseek / deepseek-v4.1-flash')
  assert.equal(step2.cost, 4.02)
  assert.deepEqual(step2.tools, ['pwsh', 'read'])
  assert.equal(step2.perToolShare, 2.01)
  assert.equal(step2.toolMs, 3000)
  assert.equal(step2.errors, 1)
  assert.equal(step2.priced, true)
  assert.equal(step3.cost, 0)
  assert.equal(step3.priced, false)
  assert.deepEqual(step3.tools, ['mcp__search__q'])
  assert.equal(step3.perToolShare, 0)
  assert.equal(retryStep.cost, 0)
  assert.equal(retryStep.retries, 1)
  assert.equal(retryStep.failedAttempts, 2)
  assert.equal(retryStep.assistantMessages, 0)
})

test('foldSession：只包含 assistant/message 的会话没有工具费用', () => {
  const s = fold(sessionBEvents())
  assert.equal(s.title, '')
  assert.equal(s.workspace, 'beta')
  assert.equal(s.cost, 22.5)
  assert.equal(s.chatCost, 22.5)
  assert.equal(s.toolCost, 0)
  assert.equal(s.missPenalty, 8.7)
  assert.equal(s.steps.length, 1)
  assert.equal(s.steps[0].key, 't1:s1')
  assert.equal(s.steps[0].cost, 22.5)
  assert.equal(s.updatedAt, T0)
})

test('foldSession：缺少头部、空事件、无 turn/step 的步骤键与自定义价格函数', () => {
  const events = [
    msg(undefined, undefined, 'p', 'm', { inputTokens: 1, outputTokens: 1 }, T0),
    msg(null, 2, 'p', 'm', { inputTokens: 1, outputTokens: 1 }, T0 + 1),
  ]
  const s = fold(events, () => ({ priced: false, cost: 0, missPenalty: 0 }))
  assert.equal(s.id, 'unknown')
  assert.equal(s.workspace, '未知工作区')
  assert.equal(s.modelCalls, 2)
  // 两条消息都没有 turn+step：各自成为独立步骤，不会被合并
  assert.deepEqual(s.steps.map((x) => x.key).sort(), ['anon:1', 'anon:2'])
  assert.equal(s.unpricedCalls, 2)
  assert.equal(fold([]).cost, 0)
  assert.equal(fold(null).modelCalls, 0)
  // 不传 price 时全部按未定价处理
  const noPrice = foldSession([msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1e6 }, T0)])
  assert.equal(noPrice.cost, 0)
  assert.equal(noPrice.unpricedCalls, 1)
})

test('foldSession：一个步骤里有多条 assistant/message 时费用合并后再均摊', () => {
  const events = [
    { type: 'session', id: 's', createdAt: T0, cwd: '/w' },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1_000_000 }, T0),
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1_000_000 }, T0 + 1),
    call(1, 1, 'a', 'edit', T0 + 2),
    call(1, 1, 'b', 'write', T0 + 3),
    call(1, 1, 'c', 'edit', T0 + 4),
  ]
  const s = fold(events)
  assert.equal(s.steps[0].cost, 2)
  assert.equal(s.steps[0].assistantMessages, 2)
  assert.equal(s.steps[0].perToolShare, roundMoney(2 / 3))
  const byName = Object.fromEntries(s.tools.map((t) => [t.name, t]))
  assert.equal(byName.edit.attributedCalls, 2)
  assert.equal(byName.edit.calls, 2)
  assert.equal(byName.edit.cost, roundMoney(4 / 3))
  assert.equal(byName.write.cost, roundMoney(2 / 3))
  assert.equal(s.toolCost, 2)
  assert.equal(s.chatCost, 0)
})

test('foldSession：免费覆盖与自定义单价会计入 pricedCalls 对应来源', () => {
  const p = createPricer({
    overrides: {
      'a100million/*': 'free',
      'acme/deepseek-v4.1-flash': { hit: 1, miss: 10, out: 20 },
    },
  })
  const events = [
    { type: 'session', id: 's', createdAt: T0, cwd: '/w' },
    msg(1, 1, 'a100million', 'deepseek-v4.1-flash-free', { inputTokens: 5_000_000, outputTokens: 1_000_000 }, T0),
    msg(1, 2, 'acme', 'deepseek-v4.1-flash', { inputTokens: 1_000_000, outputTokens: 1_000_000 }, T0 + 1),
  ]
  const s = fold(events, p.price)
  assert.equal(s.cost, 30) // 10 + 20
  assert.equal(s.pricedCalls, 2)
  assert.equal(s.unpricedCalls, 0)
  const free = s.models.find((m) => m.provider === 'a100million')
  assert.equal(free.freeCalls, 1)
  assert.equal(free.builtinCalls, 0)
  assert.equal(free.cost, 0)
  const custom = s.models.find((m) => m.provider === 'acme')
  assert.equal(custom.overrideCalls, 1)
  assert.equal(custom.cost, 30)
})

test('foldSession / buildOverview：按名称免费的模型单独统计节省金额，不计入未定价与建议', () => {
  const PEAK = Date.UTC(2026, 11, 28, 2, 0, 0) // 周一 10:00 峰价
  // 峰价 Flash：未命中 1M × 2 + 输出 0.1M × 8 = 2.8；谷价 T0：1M × 1 + 0.1M × 4 = 1.4
  const a = fold([
    { type: 'session', id: 'sa', createdAt: T0, cwd: '/w/a' },
    msg(1, 1, 'a100million', 'deepseek-v4.1-flash-free', { inputTokens: 1_000_000, outputTokens: 100_000 }, PEAK),
    msg(1, 2, 'a100million', 'deepseek-v4.1-flash-free', { inputTokens: 1_000_000, outputTokens: 100_000 }, T0),
    msg(1, 3, 'nianqian1b', 'qiniu/conatus-free', { inputTokens: 2_000_000, outputTokens: 50_000 }, T0),
  ])
  assert.equal(a.cost, 0)
  assert.equal(a.pricedCalls, 3)
  assert.equal(a.unpricedCalls, 0)
  assert.equal(a.freeCalls, 3)
  assert.equal(a.freeTokens, 4_250_000)
  assert.equal(a.freeSaved, 4.2)
  assert.equal(a.freeUnknownCalls, 1)
  assert.equal(a.freeUnknownTokens, 2_050_000)
  const flashFree = a.models.find((m) => m.provider === 'a100million')
  assert.equal(flashFree.freeCalls, 2)
  assert.equal(flashFree.builtinCalls, 0)
  assert.equal(flashFree.cost, 0)
  assert.equal(flashFree.missPenalty, 0)
  assert.equal(flashFree.freeSaved, 4.2)
  assert.equal(flashFree.freeUnknownCalls, 0)
  const conatus = a.models.find((m) => m.provider === 'nianqian1b')
  assert.equal(conatus.freeCalls, 1)
  assert.equal(conatus.freeSaved, 0)
  assert.equal(conatus.freeUnknownCalls, 1)
  assert.equal(conatus.unpricedCalls, 0)

  // 另一个会话：付费模型 + 带 ref 参考价的免费覆盖
  const pricer2 = createPricer({ overrides: { 'acme/*': { free: true, hit: 0.5, miss: 2, out: 8 } } })
  const b = fold([
    { type: 'session', id: 'sb', createdAt: T0, cwd: '/w/b' },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1_000_000 }, T0), // ¥1.00
    msg(1, 2, 'acme', 'mystery-free', { inputTokens: 1_000_000, outputTokens: 100_000 }, T0), // 免费；ref 谷价 2 + 0.8 = 2.8
  ], pricer2.price)
  assert.equal(b.cost, 1)
  assert.equal(b.freeSaved, 2.8)

  const ov = buildOverview([a, b], { now: 1, configPath: '/tmp/cfg.json' })
  assert.equal(ov.totals.cost, 1)
  assert.equal(ov.totals.freeCalls, 4)
  assert.equal(ov.totals.freeSaved, 7)
  assert.equal(ov.totals.freeUnknownCalls, 1)
  assert.equal(ov.totals.freeUnknownTokens, 2_050_000)
  // 免费模型单独成列，按已省金额降序；付费模型列表里只剩付费模型
  assert.deepEqual(ov.freeModels.map((m) => m.key), ['a100million / deepseek-v4.1-flash-free', 'acme / mystery-free', 'nianqian1b / qiniu/conatus-free'])
  assert.equal(ov.freeModels[0].freeSaved, 4.2)
  assert.equal(ov.freeModels[0].cost, 0)
  assert.equal(ov.freeModels[0].share, 0)
  assert.equal(ov.freeModels[2].freeSaved, 0)
  assert.deepEqual(ov.models.filter((m) => m.freeCalls === 0).map((m) => m.key), ['deepseek / deepseek-v4.1-flash'])
  // 免费模型不触发 unpriced / low-cache / reference-pricing 建议
  const sugKinds = ov.suggestions.map((s) => s.kind)
  assert.equal(sugKinds.includes('unpriced'), false)
  assert.equal(sugKinds.includes('low-cache'), false)
  assert.equal(sugKinds.includes('reference-pricing'), false)
  // 有模型调用时总会附带一条“聊天省 token”的通用建议，且不影响其他规则
  const chat = ov.suggestions.find((s) => s.kind === 'chat-habits')
  assert.ok(chat)
  assert.equal(chat.severity, 'info')
  assert.equal(chat.sessionId, null)
  assert.equal(chat.methods.length, 4)
  assert.deepEqual(chat.methods.map((m) => m.rank), ['best', 'alt', 'alt', 'extra'])
  assert.ok(chat.methods.every((m) => m.title && m.text && m.cta && m.action && m.action.type === 'copy' && m.action.text))
  // 5 次调用；输入 6M、输出 0.35M → 约 17 倍
  assert.match(chat.detail, /5 次模型调用/)
  assert.match(chat.detail, /输入约为输出的 17 倍/)
})

test('buildSuggestions：chat-habits 按数据填入调用数与输入输出比，无调用时不出现', () => {
  // 输入 300 万、命中 100 万、输出 10 万 → 输入是输出的 30 倍，缓存占输入 33.3%
  const totals = { cost: 3, retries: 0, failedAttempts: 0, totalTokens: 3_100_000, unpricedTokens: 0, modelCalls: 5, inputTokens: 2_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 0, outputTokens: 100_000 }
  const list = buildSuggestions({ sessions: [], models: [], tools: [], totals, configPath: '/tmp/cfg.json' })
  const chat = list.find((s) => s.kind === 'chat-habits')
  assert.ok(chat)
  assert.equal(chat.title, '与 Agent 协作的上下文策略：把每一轮 Token 花在刀刃上')
  assert.match(chat.detail, /5 次模型调用/)
  assert.match(chat.detail, /其中 33\.3% 命中缓存/)
  assert.match(chat.detail, /输入约为输出的 30 倍/)
  assert.equal(chat.methods[0].title, '用任务模板开场')
  assert.equal(chat.methods[3].title, '大任务分段、重复活写脚本')
  assert.match(chat.methods[3].action.text, /接着之前的进度继续/)
  // 英文环境走英文模板
  const en = buildSuggestions({ sessions: [], models: [], tools: [], totals, configPath: '/tmp/cfg.json', lang: 'en' })
  const enChat = en.find((s) => s.kind === 'chat-habits')
  assert.equal(enChat.title, 'Context strategy for agent collaboration: make every token count')
  assert.match(enChat.detail, /5 model calls/)
  assert.equal(enChat.methods.length, 4)
  assert.equal(enChat.methods[0].title, 'Open with a task template')
  // 没有任何模型调用（新用户 / 空数据）不出现这条建议
  const empty = buildSuggestions({ sessions: [], models: [], tools: [], totals: { cost: 0, retries: 0, failedAttempts: 0, totalTokens: 0, unpricedTokens: 0, modelCalls: 0 }, configPath: '/tmp/cfg.json' })
  assert.equal(empty.some((s) => s.kind === 'chat-habits'), false)
  // 输出为 0 时比率显示占位符，不出现 NaN / Infinity
  const noOut = buildSuggestions({ sessions: [], models: [], tools: [], totals: { ...totals, outputTokens: 0 }, configPath: '/tmp/cfg.json' })
  const noOutChat = noOut.find((s) => s.kind === 'chat-habits')
  assert.equal(/NaN|Infinity/.test(noOutChat.detail), false)
})

test('buildOverview：汇总两个会话', () => {
  const a = fold(sessionAEvents())
  const b = fold(sessionBEvents())
  const overview = buildOverview([a, b], { now: 123456, configPath: '/tmp/cost-workbench.json' })

  assert.equal(overview.generatedAt, 123456)
  assert.equal(overview.currency, 'CNY')

  const t = overview.totals
  assert.equal(t.sessions, 2)
  assert.equal(t.sessionsWithCost, 2)
  assert.equal(t.turns, 2)
  assert.equal(t.steps, 3)
  assert.equal(t.modelCalls, 4)
  assert.equal(t.usageMissing, 1)
  assert.equal(t.inputTokens, 3_000_500)
  assert.equal(t.cacheReadTokens, 1_000_000)
  assert.equal(t.outputTokens, 2_000_250)
  assert.equal(t.totalTokens, 6_000_750)
  assert.equal(t.cost, 27.52)
  assert.equal(t.pricedCost, 27.52)
  assert.equal(t.pricedCalls, 3)
  assert.equal(t.unpricedCalls, 1)
  assert.equal(t.unpricedTokens, 750)
  assert.equal(t.chatCost, 23.5)
  assert.equal(t.toolCost, 4.02)
  assert.equal(roundMoney(t.chatCost + t.toolCost), t.cost)
  assert.equal(t.toolCalls, 3)
  assert.equal(t.toolMs, 3500)
  assert.equal(t.toolErrors, 1)
  assert.equal(t.retries, 1)
  assert.equal(t.failedAttempts, 2)
  assert.equal(t.missPenalty, roundMoney(0.98 + 8.7))
  assert.equal(t.cacheHitRate, 1_000_000 / 4_000_500)
  assert.equal(t.unpricedTokenShare, 750 / 6_000_750)
  assert.equal(t.unpricedCallShare, 1 / 4)
  assert.equal(t.toolCostShare, 4.02 / 27.52)
  assert.equal(t.retryRate, 1 / 6)

  // 模型：按费用降序
  assert.deepEqual(overview.models.map((m) => m.key), [
    'deepseek / deepseek-v4.1-pro',
    'deepseek / deepseek-v4.1-flash',
    'acme / mystery-1',
  ])
  const [pro, flash, mystery] = overview.models
  assert.equal(pro.cost, 22.5)
  assert.equal(pro.share, 22.5 / 27.52)
  assert.equal(pro.priced, true)
  assert.equal(pro.cacheHitRate, 0)
  assert.equal(pro.promptTokens, 2_000_000)
  assert.equal(flash.cost, 5.02)
  assert.equal(flash.cacheHitRate, 0.5) // 会话 A：命中 1M / 输入 2M（未命中 1M + 命中 1M）
  assert.equal(flash.promptTokens, 2_000_000)
  assert.equal(flash.builtinCalls, 2)
  assert.equal(flash.unpricedCalls, 0)
  assert.equal(flash.priced, true)
  assert.equal(mystery.cost, 0)
  assert.equal(mystery.priced, false)
  assert.equal(mystery.unpricedCalls, 1)
  assert.equal(mystery.unpricedTokens, 750)
  assert.equal(mystery.tokenShare, 750 / 6_000_750)

  // 工具
  assert.deepEqual(overview.tools.map((x) => x.name), ['pwsh', 'read', 'mcp__search__q'])
  const tools = Object.fromEntries(overview.tools.map((x) => [x.name, x]))
  assert.equal(tools.pwsh.kind, 'tool')
  assert.equal(tools.pwsh.avgMs, 2000)
  assert.equal(tools.pwsh.errorRate, 1)
  assert.equal(tools.pwsh.avgCost, 2.01)
  assert.equal(tools.pwsh.share, 2.01 / 27.52)
  assert.equal(tools.pwsh.sessions, 1)
  assert.equal(tools.read.avgMs, 1000)
  assert.equal(tools.read.errorRate, 0)
  assert.equal(tools['mcp__search__q'].kind, 'mcp')
  assert.equal(tools['mcp__search__q'].avgMs, 500)
  assert.equal(tools['mcp__search__q'].cost, 0)

  // 每日
  assert.deepEqual(overview.days, [{ day: '2026-12-28', cost: 27.52, tokens: 6_000_750, modelCalls: 4, unpricedCalls: 1 }])

  // 会话摘要：去掉大字段，按 updatedAt 降序（会话 A 更晚）
  assert.deepEqual(overview.sessions.map((s) => s.id), ['sess-a', 'sess-b'])
  for (const s of overview.sessions) {
    assert.equal('steps' in s, false)
    assert.equal('models' in s, false)
    assert.equal('tools' in s, false)
    assert.equal('days' in s, false)
  }
  assert.equal(overview.sessions[0].promptTokens, 2_000_500)
  assert.equal(overview.sessions[0].cacheHitRate, 1_000_000 / 2_000_500)
  assert.deepEqual(overview.sessions[0].topModels[0], { key: 'deepseek / deepseek-v4.1-flash', cost: 5.02, modelCalls: 2 })
  assert.deepEqual(overview.sessions[0].topTools.map((x) => x.name), ['pwsh', 'read', 'mcp__search__q'])
  assert.equal(overview.sessions[1].cacheHitRate, 0)
  assert.equal(overview.sessions[1].topTools.length, 0)
})

test('buildOverview：空输入不报错', () => {
  const o = buildOverview([])
  assert.equal(o.totals.sessions, 0)
  assert.equal(o.totals.cost, 0)
  assert.equal(o.totals.cacheHitRate, 0)
  assert.equal(o.totals.unpricedTokenShare, 0)
  assert.equal(o.totals.toolCostShare, 0)
  assert.deepEqual(o.models, [])
  assert.deepEqual(o.tools, [])
  assert.deepEqual(o.days, [])
  assert.deepEqual(o.sessions, [])
  assert.deepEqual(o.suggestions, [])
  assert.equal(buildOverview(null).totals.sessions, 0)
})

// ---------- buildSuggestions ----------

function fakeSession(over = {}) {
  return { id: 's1', title: '测试会话', cost: 0, steps: [], retries: 0, ...over }
}
function suggest({ sessions = [], models = [], tools = [], totals = {} } = {}) {
  const base = {
    totals: { cost: 0, retries: 0, failedAttempts: 0, totalTokens: 0, unpricedTokens: 0, ...totals },
    configPath: '/tmp/cfg.json',
  }
  return buildSuggestions({ sessions, models, tools, ...base })
}
const kinds = (list) => list.map((s) => s.kind)
const findKind = (list, kind) => list.find((s) => s.kind === kind)

test('建议：真实两个会话产生预期规则，且排序为 严重度 → 影响金额', () => {
  const a = fold(sessionAEvents())
  const b = fold(sessionBEvents())
  const o = buildOverview([a, b])
  const list = o.suggestions
  assert.ok(list.length >= 5)
  // 严重度顺序：high → medium → low → info
  const rank = { high: 0, medium: 1, low: 2, info: 3 }
  for (let i = 1; i < list.length; i++) {
    const prev = list[i - 1]
    const cur = list[i]
    assert.ok(rank[prev.severity] <= rank[cur.severity], '严重度应不降')
    if (prev.severity === cur.severity) assert.ok((prev.impact || 0) >= (cur.impact || 0), '同严重度按影响金额降序')
  }
  for (const s of list) {
    assert.equal(typeof s.id, 'string')
    assert.equal(typeof s.title, 'string')
    assert.equal(typeof s.detail, 'string')
    assert.ok(Array.isArray(s.methods) && s.methods.length >= 2, '每种建议都应有至少两个方法：' + s.kind)
    const rankOrder = { best: 0, alt: 1, extra: 2 }
    for (let j = 0; j < s.methods.length; j++) {
      const m = s.methods[j]
      assert.equal(m.id, s.kind + ':m' + (j + 1))
      assert.ok(m.title && m.text, '方法应有标题和具体步骤：' + m.id)
      assert.ok(m.rank in rankOrder, 'rank 应为 best / alt / extra：' + m.rank)
      if (j > 0) assert.ok(rankOrder[s.methods[j - 1].rank] <= rankOrder[m.rank], '方法按推荐等级排序')
      assert.ok(m.action === null || ['free', 'copy', 'session'].includes(m.action.type), '未知动作类型：' + JSON.stringify(m.action))
      assert.equal(typeof m.cta, 'string')
      if (m.action) assert.ok(m.cta, '有动作的方法应有按钮文字：' + m.id)
      if (m.action && m.action.type === 'copy') assert.ok(m.action.text.length > 0, '复制内容不应为空：' + m.id)
      if (m.action && m.action.type === 'free') assert.ok(Array.isArray(m.action.keys) && m.action.keys.length > 0, '设为免费应列出模型键：' + m.id)
    }
    assert.equal(s.methods[0].rank, 'best', '第一个方法应为推荐：' + s.kind)
    assert.ok(Number.isFinite(s.impact))
  }
  // 最贵单步：会话 B 的 22.5（high）排第一
  const expensive = list.filter((s) => s.kind === 'expensive-step')
  assert.equal(expensive.length, 2)
  assert.equal(expensive[0].sessionId, 'sess-b')
  assert.equal(expensive[0].severity, 'high')
  assert.equal(expensive[0].impact, 22.5)
  assert.match(expensive[0].title, /测试|未命名会话/)
  assert.equal(expensive[1].sessionId, 'sess-a')
  assert.equal(expensive[1].severity, 'medium')
  assert.equal(expensive[1].impact, 4.02)
  assert.match(expensive[1].detail, /pwsh、read/)
  // 缓存命中率低：只针对 Pro（Flash 命中率 33%）
  const lowCache = list.filter((s) => s.kind === 'low-cache')
  assert.equal(lowCache.length, 1)
  assert.equal(lowCache[0].id, 'low-cache:deepseek / deepseek-v4.1-pro')
  assert.equal(lowCache[0].severity, 'high')
  assert.equal(lowCache[0].impact, 8.7)
  // 未定价
  const unpriced = findKind(list, 'unpriced')
  assert.ok(unpriced)
  assert.equal(unpriced.severity, 'info')
  assert.match(unpriced.title, /1 个模型未定价/)
  assert.deepEqual(unpriced.methods[0].action, { type: 'free', keys: ['acme/mystery-1'] })
  assert.equal(unpriced.methods[0].cta, '设为免费')
  assert.equal(unpriced.methods[1].action.type, 'copy')
  assert.match(unpriced.methods[1].action.text, /"acme\/mystery-1": \{ "hit": 0\.02, "miss": 1, "out": 4 \}/)
  assert.doesNotMatch(unpriced.methods[1].action.text, /acme \/ mystery-1/)
  assert.match(unpriced.methods[1].text, /cost-workbench\.json/)
  assert.equal(unpriced.methods[1].cta, '复制配置片段')
  // 费用集中
  const conc = findKind(list, 'concentration')
  assert.ok(conc)
  assert.equal(conc.sessionId, 'sess-b')
  assert.equal(conc.impact, 27.52)
  assert.match(conc.title, /100\.0%/)
  // 工具归因
  const toolCost = findKind(list, 'tool-cost')
  assert.equal(toolCost.id, 'top-tool-cost:pwsh')
  assert.equal(toolCost.impact, 2.01)
  assert.equal(toolCost.methods[0].action.type, 'copy')
  assert.match(toolCost.methods[0].title, /pwsh/)
  assert.match(toolCost.methods[0].action.text, /pwsh/)
  assert.match(toolCost.methods[1].action.text, /压缩/) // 压缩上下文模板
  // 重试
  const retries = findKind(list, 'retries')
  assert.equal(retries.severity, 'low')
  assert.equal(retries.sessionId, 'sess-a')
  assert.match(retries.title, /1 次模型重试/)
  // 没有第三方参考价、没有失败率/高频工具建议
  assert.equal(kinds(list).includes('reference-pricing'), false)
  assert.equal(kinds(list).includes('tool-errors'), false)
  assert.equal(kinds(list).includes('tool-calls'), false)
})

test('建议：low-cache 的阈值（prompt ≥ 2M、命中率 < 20%、missPenalty ≥ 0.05）', () => {
  const mk = (over) => ({ key: 'k', cost: 10, missPenalty: 1, promptTokens: 3e6, cacheHitRate: 0.1, ...over })
  assert.equal(suggest({ models: [mk({})], totals: { cost: 10 } }).filter((s) => s.kind === 'low-cache').length, 1)
  assert.equal(suggest({ models: [mk({ promptTokens: 1_999_999 })], totals: { cost: 10 } }).filter((s) => s.kind === 'low-cache').length, 0)
  assert.equal(suggest({ models: [mk({ cacheHitRate: 0.2 })], totals: { cost: 10 } }).filter((s) => s.kind === 'low-cache').length, 0)
  assert.equal(suggest({ models: [mk({ missPenalty: 0.049 })], totals: { cost: 10 } }).filter((s) => s.kind === 'low-cache').length, 0)
  // 最多 3 条，按 missPenalty 降序；severity：≥5 high，≥0.5 medium，其余 low
  const many = [0.1, 6, 0.7, 0.06, 1].map((p, i) => mk({ key: 'm' + i, missPenalty: p }))
  const list = suggest({ models: many, totals: { cost: 10 } })
  assert.deepEqual(list.map((s) => s.id), ['low-cache:m1', 'low-cache:m4', 'low-cache:m2'])
  assert.deepEqual(list.map((s) => s.severity), ['high', 'medium', 'medium'])
  // 最高可省不会超过当前费用（比例文案可读）
  assert.match(list[0].detail, /最多可省约 ¥6\.00/)
})

test('建议：未定价模型最多列出用量前三，动作里的键不带展示空格', () => {
  const models = [
    { key: 'a / x', provider: 'a', model: 'x', unpricedCalls: 1, unpricedTokens: 100 },
    { key: 'b / y', provider: 'b', model: 'y', unpricedCalls: 2, unpricedTokens: 300 },
    { key: 'c / z', provider: 'c', model: 'z', unpricedCalls: 3, unpricedTokens: 200 },
    { key: 'd / w', provider: 'd', model: 'w', unpricedCalls: 4, unpricedTokens: 50 },
  ]
  const list = suggest({ models, totals: { totalTokens: 1000, unpricedTokens: 650 } })
  const s = findKind(list, 'unpriced')
  assert.match(s.title, /4 个模型未定价，涉及 65\.0% 的 token/)
  assert.match(s.detail, /b \/ y（300 token，2 次调用）；c \/ z（200 token，3 次调用）；a \/ x（100 token，1 次调用）/)
  assert.equal(s.methods[0].action.type, 'free')
  assert.deepEqual(s.methods[0].action.keys.slice().sort(), ['a/x', 'b/y', 'c/z', 'd/w'])
  assert.equal(s.methods[0].title, '确认免费后一键设为免费（4 个）') // {n} 已插值
  assert.match(s.methods[1].action.text, /"b\/y": \{ "hit": 0\.02, "miss": 1, "out": 4 \}/)
  assert.equal(s.methods[1].action.preview, true) // 未定价模型没有参考价，给示例数字
  assert.doesNotMatch(s.methods[1].action.text, /b \/ y/)
  assert.match(s.methods[1].action.text, /"a\/x"/)
  assert.match(s.methods[1].text, /\/tmp\/cfg\.json/)
})

test('建议：第三方渠道按官方参考价估算的提醒（≥10% 才出现）', () => {
  const third = { key: 'acme / deepseek-v4.1-flash', provider: 'acme', model: 'deepseek-v4.1-flash', builtinCalls: 5, cost: 60, share: 0.6 }
  const official = { key: 'deepseek / deepseek-v4.1-pro', provider: 'deepseek', model: 'deepseek-v4.1-pro', builtinCalls: 1, cost: 40, share: 0.4 }
  const list = suggest({ models: [third, official], totals: { cost: 100 } })
  const s = findKind(list, 'reference-pricing')
  assert.ok(s)
  assert.equal(s.severity, 'info')
  assert.match(s.title, /第三方渠道的 DeepSeek 模型占估算费用的 60\.0%/)
  assert.match(s.detail, /acme \/ deepseek-v4\.1-flash（¥60\.00，占 60\.0%）/)
  assert.doesNotMatch(s.detail, /deepseek \/ deepseek-v4\.1-pro/)
  assert.deepEqual(s.methods[0].action, { type: 'free', keys: ['acme/deepseek-v4.1-flash'] })
  assert.match(s.methods[0].title, /（1 个）$/) // {n} 已插值
  // 配置片段直接写入内置参考价（Flash 的 [谷价, 峰价]），和 README 的参考价表一致
  assert.match(s.methods[1].action.text, /"acme\/deepseek-v4\.1-flash": \{ "hit": \[0\.02, 0\.04\], "miss": \[1, 2\], "out": \[4, 8\] \}/)
  assert.equal(s.methods[1].action.preview, true)
  // Pro 模型写入 Pro 的参考价，而不是 Flash 的数字
  const pro = { key: 'acme / deepseek-v4.1-pro', provider: 'acme', model: 'deepseek-v4.1-pro', builtinCalls: 3, cost: 80, share: 0.8 }
  const proSug = findKind(suggest({ models: [pro], totals: { cost: 100 } }), 'reference-pricing')
  assert.ok(proSug)
  assert.match(proSug.methods[1].action.text, /"acme\/deepseek-v4\.1-pro": \{ "hit": \[0\.15, 0\.3\], "miss": \[4\.5, 9\], "out": \[13\.5, 27\] \}/)
  // 占比不足 10% 不提醒
  const small = suggest({ models: [{ ...third, cost: 9, share: 0.09 }, { ...official, cost: 91, share: 0.91 }], totals: { cost: 100 } })
  assert.equal(kinds(small).includes('reference-pricing'), false)
  // 官方渠道（含 deepseek-official 这类前缀）不算第三方
  const officialLike = suggest({ models: [{ ...third, provider: 'deepseek-official', key: 'deepseek-official / deepseek-v4.1-flash' }], totals: { cost: 60 } })
  assert.equal(kinds(officialLike).includes('reference-pricing'), false)
  // 没有 provider 的渠道不当作第三方
  const noProvider = suggest({ models: [{ ...third, provider: '', key: '未知渠道 / deepseek-v4.1-flash' }], totals: { cost: 60 } })
  assert.equal(kinds(noProvider).includes('reference-pricing'), false)
  // 没有内置参考价费用的模型不算（override/free 调用）
  const noBuiltin = suggest({ models: [{ ...third, builtinCalls: 0 }], totals: { cost: 60 } })
  assert.equal(kinds(noBuiltin).includes('reference-pricing'), false)
})

test('建议：费用集中（top1 ≥ 20% 或 top3 ≥ 50%）', () => {
  const many = (costs) => costs.map((cost, i) => fakeSession({ id: 's' + i, cost }))
  // 8 个各 10：top1 12.5%、top3 37.5% → 不提示
  assert.equal(kinds(suggest({ sessions: many([10, 10, 10, 10, 10, 10, 10, 10]), totals: { cost: 80 } })).includes('concentration'), false)
  // top1 恰好 20% → 提示
  const top1 = findKind(suggest({ sessions: many([20, 10, 10, 10, 10, 10, 10, 10, 10]), totals: { cost: 100 } }), 'concentration')
  assert.ok(top1)
  assert.equal(top1.severity, 'medium')
  assert.equal(top1.sessionId, 's0')
  assert.equal(top1.impact, 40) // 20 + 10 + 10
  assert.match(top1.title, /前 3 个会话占了 40\.0%/)
  // 12 个各 10：top3 = 25%，top1 = 8.3% → 不提示
  const spread = findKind(suggest({ sessions: many([10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10]), totals: { cost: 120 } }), 'concentration')
  assert.equal(spread, undefined)
})

test('建议：费用集中阈值边界（top3 恰好 50% 且 top1 < 20%）', () => {
  // 构造 top1 < 20% 且 top3 恰好 50%：总费用 100，前三名 19、16、15
  const costs = [19, 16, 15, 10, 10, 10, 10, 10]
  const total = costs.reduce((x, y) => x + y, 0) // 100
  const s = findKind(suggest({ sessions: costs.map((cost, i) => fakeSession({ id: 's' + i, cost })), totals: { cost: total } }), 'concentration')
  assert.ok(s)
  assert.match(s.title, /前 3 个会话占了 50\.0%/)
  assert.equal(s.impact, 50)
})

test('建议：工具归因费用（占比 ≥ 8% 或金额 ≥ 1）', () => {
  const tool = (over) => ({ name: 't', calls: 1, attributedCalls: 1, cost: 0, share: 0, avgCost: 0, avgMs: 0, errors: 0, errorRate: 0, ms: 0, ...over })
  const byShare = findKind(suggest({ tools: [tool({ name: 'read', cost: 0.5, share: 0.08, avgCost: 0.5 })], totals: { cost: 6.25 } }), 'tool-cost')
  assert.ok(byShare)
  assert.equal(byShare.severity, 'low')
  assert.equal(byShare.id, 'top-tool-cost:read')
  const byAmount = findKind(suggest({ tools: [tool({ name: 'pwsh', cost: 1, share: 0.01 })], totals: { cost: 100 } }), 'tool-cost')
  assert.ok(byAmount)
  assert.equal(byAmount.severity, 'low')
  assert.equal(findKind(suggest({ tools: [tool({ name: 'pwsh', cost: 5, share: 0.25 })], totals: { cost: 20 } }), 'tool-cost').severity, 'medium')
  // 都不满足 → 不提示
  assert.equal(kinds(suggest({ tools: [tool({ name: 'x', cost: 0.99, share: 0.079 })], totals: { cost: 20 } })).includes('tool-cost'), false)
  // 没有归因调用（attributedCalls = 0）的工具不参与
  assert.equal(kinds(suggest({ tools: [tool({ name: 'x', cost: 3, share: 0.5, attributedCalls: 0 })], totals: { cost: 6 } })).includes('tool-cost'), false)
})

test('建议：最常调用的工具（≥ 50 次且不是归因费用最高者）', () => {
  const tool = (over) => ({ name: 't', calls: 1, attributedCalls: 1, cost: 0, share: 0, avgCost: 0, avgMs: 0, errors: 0, errorRate: 0, ms: 0, ...over })
  const top = tool({ name: 'pwsh', calls: 10, cost: 5, share: 0.5 })
  const busy = tool({ name: 'read', calls: 60, cost: 2, share: 0.2, errors: 3, errorRate: 0.05, avgMs: 3500 })
  const list = suggest({ tools: [top, busy, tool({ name: 'grep', calls: 55, cost: 1, share: 0.1 })], totals: { cost: 10 } })
  const s = findKind(list, 'tool-calls')
  assert.ok(s)
  assert.equal(s.id, 'top-tool-calls:read')
  assert.match(s.title, /最常调用的工具是 read：共 60 次/)
  assert.match(s.detail, /平均每次耗时 3\.5 秒，出错 3 次（5\.0%）/)
  assert.equal(s.severity, 'low')
  // 最常调用的恰好也是归因费用最高者 → 不重复提示
  const same = suggest({ tools: [top, tool({ name: 'read', calls: 60, cost: 6, share: 0.6 })], totals: { cost: 10 } })
  assert.equal(kinds(same).includes('tool-cost'), true)
  assert.equal(kinds(same).includes('tool-calls'), false)
  // 少于 50 次 → 不提示
  const few = suggest({ tools: [top, tool({ name: 'read', calls: 49, cost: 2, share: 0.2 })], totals: { cost: 10 } })
  assert.equal(kinds(few).includes('tool-calls'), false)
})

test('建议：失败率高的工具（calls ≥ 5、errors ≥ 2、失败率 ≥ 20%，最多 2 条）', () => {
  const tool = (over) => ({ name: 't', calls: 10, attributedCalls: 10, cost: 0, share: 0, avgCost: 0, avgMs: 0, errors: 0, errorRate: 0, ms: 0, ...over })
  const a = tool({ name: 'edit', calls: 10, errors: 3, errorRate: 0.3, ms: 5000 })
  const b = tool({ name: 'grep', calls: 5, errors: 2, errorRate: 0.4, ms: 900 })
  const c = tool({ name: 'write', calls: 6, errors: 2, errorRate: 0.333 })
  const list = suggest({ tools: [a, b, c, tool({ name: 'ok', calls: 20, errors: 1, errorRate: 0.05 }), tool({ name: 'rare', calls: 4, errors: 4, errorRate: 1 }), tool({ name: 'border', calls: 10, errors: 2, errorRate: 0.2 })] })
  const errs = list.filter((s) => s.kind === 'tool-errors')
  // 先按 errors 降序取前 2（edit 3 次；grep/write/border 都是 2 次，稳定排序取靠前的 grep），再按严重度排序
  assert.deepEqual(errs.map((s) => s.id), ['tool-errors:grep', 'tool-errors:edit'])
  assert.equal(errs[0].severity, 'medium') // grep 失败率 40%
  assert.equal(errs[1].severity, 'low') // edit 失败率 30% < 40%
  assert.match(errs[1].title, /edit 的失败率偏高：3\/10（30\.0%）/)
  assert.match(errs[1].detail, /累计耗时 5\.0 秒/)
  assert.match(errs[0].title, /grep 的失败率偏高：2\/5（40\.0%）/)
  assert.equal(errs.some((s) => s.id === 'tool-errors:rare'), false)
  assert.equal(errs.some((s) => s.id === 'tool-errors:write'), false)
})

test('建议：模型重试（严重度随总次数）', () => {
  const mk = (retries, id = 's1') => fakeSession({ id, retries })
  const high = findKind(suggest({ sessions: [mk(20, 's1'), mk(5, 's2')], totals: { retries: 25, failedAttempts: 30 } }), 'retries')
  assert.equal(high.severity, 'high')
  assert.equal(high.sessionId, 's1')
  assert.match(high.title, /共发生 25 次模型重试，集中在 2 个会话/)
  assert.match(high.detail, /全盘有 30 次模型尝试以错误结束/)
  assert.match(high.detail, /《测试会话》20 次、.*5 次/)
  assert.equal(findKind(suggest({ sessions: [mk(5)], totals: { retries: 5, failedAttempts: 5 } }), 'retries').severity, 'medium')
  assert.equal(findKind(suggest({ sessions: [mk(1)], totals: { retries: 1, failedAttempts: 1 } }), 'retries').severity, 'low')
  assert.equal(kinds(suggest({ totals: { retries: 0 } })).includes('retries'), false)
  assert.equal(kinds(suggest({ totals: { retries: 3 } })).includes('retries'), false) // 没有会话明细时不提示
})

test('建议：最贵单步（每会话取最贵一步，再取前三；单步 ≥ 0.2）', () => {
  const step = (cost, key, over = {}) => ({ key, turn: 1, step: 1, cost, inputTokens: 1_000_000, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0, tools: [], modelKey: 'deepseek / deepseek-v4.1-flash', ...over })
  const sessions = [
    fakeSession({ id: 's1', title: '一号', cost: 10, steps: [step(0.5, 'a'), step(6, 't3:s2', { turn: 3, step: 2, tools: ['pwsh', 'pwsh', 'read'] })] }),
    fakeSession({ id: 's2', title: '二号', cost: 5, steps: [step(2, 'a')] }),
    fakeSession({ id: 's3', title: '', cost: 3, steps: [step(1, 'a', { turn: null, step: null })] }),
    fakeSession({ id: 's4', cost: 2, steps: [step(0.5, 'a')] }),
    fakeSession({ id: 's5', cost: 0.19, steps: [step(0.19, 'a')] }),
  ]
  const list = suggest({ sessions, totals: { cost: 20.19 } }).filter((s) => s.kind === 'expensive-step')
  assert.deepEqual(list.map((s) => s.sessionId), ['s1', 's2', 's3']) // 前三名，按单步费用降序
  assert.equal(list[0].severity, 'high')
  assert.equal(list[0].impact, 6)
  assert.equal(list[0].id, 'expensive-step:s1:t3:s2')
  assert.match(list[0].title, /《一号》第 3 轮第 2 步花了 ¥6\.00/)
  assert.match(list[0].detail, /未命中 100\.0 万、缓存命中 0/)
  assert.match(list[0].detail, /涉及工具：pwsh、read/)
  assert.match(list[0].detail, /占该会话费用的 60\.0%/)
  assert.equal(list[1].severity, 'medium')
  assert.match(list[2].title, /《未命名会话》某一步花了 ¥1\.00/)
  assert.match(list[2].detail, /没有调用工具/)
  assert.equal(list.some((s) => s.sessionId === 's5'), false)
})
