/**
 * 会话折叠与汇总：把原始事件列表变成“一个会话的费用画像”，再汇总成工作台数据。
 *
 * 费用归因口径（重要）：
 * - 每个 assistant/message 的 usage 是模型费用来源，按当时模型、时间（峰谷）和单价算出这一步的费用。
 * - 同一步（turn + step）里如果发起了工具调用，这一步的模型费用就由这些调用按数量均摊，
 *   记到工具/插件名下；没有工具调用的步骤归入“对话生成”。
 * - 这只是“哪一步、为了哪个工具花了钱”的归因，不是工具自身的计费；工具本身可能有独立费用，日志里看不到。
 * - 本模块只统计 assistant/message 的 usage；标题生成、网页搜索等单独请求事件即使有独立计费也不在内。
 */
import { beijingDay, normalizeUsage, roundMoney } from './pricing.js'

const r6 = roundMoney

function num(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function hasNumber(value) {
  return value !== undefined && value !== null && Number.isFinite(Number(value))
}

function modelKeyOf(provider, model) {
  return (provider || '未知渠道') + ' / ' + (model || '未知模型')
}

/** 从 cwd 取一个短的工作区名字。 */
export function workspaceLabel(cwd) {
  const text = String(cwd ?? '').replace(/[\\/]+$/, '')
  if (!text) return '未知工作区'
  const parts = text.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || text
}

function createSessionShell() {
  return {
    id: 'unknown',
    title: '',
    cwd: '',
    workspace: '未知工作区',
    createdAt: 0,
    updatedAt: 0,
    turns: 0,
    // step/start 事件数；注意不能叫 steps——steps 是折叠后的步骤明细数组。
    stepCount: 0,
    modelCalls: 0,
    usageMissing: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cost: 0,
    pricedCost: 0,
    pricedCalls: 0,
    unpricedCalls: 0,
    unpricedTokens: 0,
    missPenalty: 0,
    chatCost: 0,
    toolCost: 0,
    toolCalls: 0,
    toolMs: 0,
    toolErrors: 0,
    retries: 0,
    failedAttempts: 0,
  }
}

/**
 * 折叠单个会话的原始事件（包含 type === 'session' 的头事件）。
 * @param {Array<object>} events
 * @param {{ id?: string, header?: object, price: Function }} options price(provider, model, usage, timeMs)
 */
export function foldSession(events, options = {}) {
  const price = typeof options.price === 'function' ? options.price : () => ({ priced: false, cost: 0, missPenalty: 0 })
  const list = Array.isArray(events) ? events : []
  const header = options.header ?? list.find((e) => e && e.type === 'session') ?? {}
  const shell = createSessionShell()
  shell.id = String(header.id || options.id || 'unknown')
  shell.cwd = typeof header.cwd === 'string' ? header.cwd : ''
  shell.workspace = workspaceLabel(shell.cwd)
  shell.createdAt = num(header.createdAt)
  shell.updatedAt = shell.createdAt

  let title = ''
  let anonSeq = 0
  let modelCalls = 0
  let usageMissing = 0
  let totalCost = 0
  let pricedCost = 0
  let pricedCalls = 0
  let unpricedCalls = 0
  let unpricedTokens = 0
  let missPenalty = 0
  let inputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let outputTokens = 0
  let totalTokens = 0
  let toolCalls = 0
  let toolMs = 0
  let toolErrors = 0
  let retries = 0
  let failedAttempts = 0

  const steps = new Map()
  const calls = new Map()
  const modelMap = new Map()
  const toolMap = new Map()
  const dayMap = new Map()

  function ensureModel(provider, model) {
    const key = modelKeyOf(provider, model)
    let stat = modelMap.get(key)
    if (!stat) {
      stat = {
        key,
        provider: provider || '',
        model: model || '',
        modelCalls: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cost: 0,
        missPenalty: 0,
        pricedCalls: 0,
        unpricedCalls: 0,
        unpricedTokens: 0,
        builtinCalls: 0,
        overrideCalls: 0,
        freeCalls: 0,
      }
      modelMap.set(key, stat)
    }
    return stat
  }

  function ensureTool(name) {
    let stat = toolMap.get(name)
    if (!stat) {
      stat = { name, calls: 0, attributedCalls: 0, errors: 0, ms: 0, measuredCalls: 0, cost: 0 }
      toolMap.set(name, stat)
    }
    return stat
  }

  function getStep(data) {
    let key
    let turn = null
    let step = null
    if (data && hasNumber(data.turn) && hasNumber(data.step)) {
      turn = Number(data.turn)
      step = Number(data.step)
      key = 't' + turn + ':s' + step
    } else {
      key = 'anon:' + ++anonSeq
    }
    let item = steps.get(key)
    if (!item) {
      item = {
        key,
        turn,
        step,
        time: 0,
        modelKeys: new Set(),
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cost: 0,
        priced: true,
        hasUsage: false,
        assistantMessages: 0,
        tools: [],
        toolMs: 0,
        errors: 0,
        retries: 0,
        failedAttempts: 0,
      }
      steps.set(key, item)
    }
    return item
  }

  function noteDay(day, priced, tokens) {
    if (!day) return
    let entry = dayMap.get(day)
    if (!entry) {
      entry = { day, cost: 0, tokens: 0, modelCalls: 0, unpricedCalls: 0 }
      dayMap.set(day, entry)
    }
    entry.modelCalls += 1
    entry.tokens += tokens
    if (!priced.priced) entry.unpricedCalls += 1
    entry.cost += priced.cost
  }

  for (const event of list) {
    if (!event || typeof event !== 'object') continue
    const type = event.type
    const data = event.data && typeof event.data === 'object' ? event.data : {}
    const time = num(event.time)
    if (time > shell.updatedAt) shell.updatedAt = time

    if (type === 'session/title') {
      if (typeof data.title === 'string' && data.title.trim()) title = data.title.trim()
      continue
    }
    if (type === 'turn/start') {
      shell.turns += 1
      continue
    }
    if (type === 'step/start') {
      shell.stepCount += 1
      continue
    }
    if (type === 'assistant/message') {
      const message = data.message && typeof data.message === 'object' ? data.message : {}
      const source = message.source && typeof message.source === 'object' ? message.source : {}
      const provider = typeof source.provider === 'string' ? source.provider : ''
      const model = typeof source.model === 'string' ? source.model : ''
      const usage = normalizeUsage(data.usage)
      if (!usage) {
        usageMissing += 1
        continue
      }
      const priced = price(provider, model, usage, time)
      const cost = r6(priced.cost)
      const step = getStep(data)
      modelCalls += 1
      totalCost += cost
      inputTokens += usage.inputTokens
      cacheReadTokens += usage.cacheReadTokens
      cacheWriteTokens += usage.cacheWriteTokens
      outputTokens += usage.outputTokens
      totalTokens += usage.totalTokens
      missPenalty += priced.missPenalty
      if (priced.priced) {
        pricedCalls += 1
        pricedCost += cost
      } else {
        unpricedCalls += 1
        unpricedTokens += usage.totalTokens
      }

      const ms = ensureModel(provider, model)
      ms.modelCalls += 1
      ms.inputTokens += usage.inputTokens
      ms.cacheReadTokens += usage.cacheReadTokens
      ms.cacheWriteTokens += usage.cacheWriteTokens
      ms.outputTokens += usage.outputTokens
      ms.totalTokens += usage.totalTokens
      ms.cost = r6(ms.cost + cost)
      ms.missPenalty = r6(ms.missPenalty + priced.missPenalty)
      if (priced.priced) {
        ms.pricedCalls += 1
        if (priced.source === 'builtin') ms.builtinCalls += 1
        else if (priced.source === 'override') ms.overrideCalls += 1
        else if (priced.source === 'free') ms.freeCalls += 1
      } else {
        ms.unpricedCalls += 1
        ms.unpricedTokens += usage.totalTokens
      }

      step.hasUsage = true
      step.assistantMessages += 1
      step.modelKeys.add(ms.key)
      step.inputTokens += usage.inputTokens
      step.cacheReadTokens += usage.cacheReadTokens
      step.cacheWriteTokens += usage.cacheWriteTokens
      step.outputTokens += usage.outputTokens
      step.totalTokens += usage.totalTokens
      step.cost = r6(step.cost + cost)
      if (!priced.priced) step.priced = false
      if (!step.time) step.time = time

      noteDay(beijingDay(time) || '未知日期', { priced: priced.priced, cost }, usage.totalTokens)
      continue
    }
    if (type === 'tool/call') {
      toolCalls += 1
      const name = typeof data.name === 'string' && data.name ? data.name : 'unknown'
      const step = getStep(data)
      step.tools.push(name)
      if (!step.time) step.time = time
      const ts = ensureTool(name)
      ts.calls += 1
      if (data.callId !== undefined && data.callId !== null) {
        calls.set(String(data.callId), { name, time, stepKey: step.key, done: false })
      }
      continue
    }
    if (type === 'tool/result') {
      const message = data.message && typeof data.message === 'object' ? data.message : {}
      const callId = data.toolCallId ?? message.toolCallId ?? message.source?.callId
      if (callId === undefined || callId === null) continue
      const call = calls.get(String(callId))
      if (!call || call.done) continue
      call.done = true
      const ts = ensureTool(call.name)
      const duration = Math.max(0, time - call.time)
      ts.ms += duration
      ts.measuredCalls += 1
      toolMs += duration
      const step = steps.get(call.stepKey)
      if (step) step.toolMs += duration
      const isError = message.isError === true || data.isError === true
      if (isError) {
        ts.errors += 1
        toolErrors += 1
        if (step) step.errors += 1
      }
      continue
    }
    if (type === 'llm/retry') {
      retries += 1
      getStep(data).retries += 1
      continue
    }
    if (type === 'assistant/attempt') {
      const stream = Array.isArray(data.stream) ? data.stream : []
      let failed = data.failure !== undefined && data.failure !== null
      for (const item of stream) {
        if (!item || typeof item !== 'object') continue
        if (item.type === 'finish') {
          const reason = item.reason || item.chunk?.reason
          if (reason && (reason.kind === 'error' || reason.failure !== undefined)) failed = true
        }
        const chunk = item.chunk
        if (chunk && chunk.type === 'finish') {
          const reason = chunk.reason
          if (reason && (reason.kind === 'error' || reason.failure !== undefined)) failed = true
        }
      }
      if (failed) {
        failedAttempts += 1
        getStep(data).failedAttempts += 1
      }
    }
  }

  // 归因：步骤费用由该步的工具调用均摊；没有工具的步骤归入“对话生成”。
  let chatCost = 0
  let toolCost = 0
  for (const step of steps.values()) {
    if (!step.hasUsage) continue
    if (step.tools.length === 0) {
      chatCost += step.cost
      continue
    }
    const share = step.cost / step.tools.length
    for (const name of step.tools) {
      const ts = ensureTool(name)
      ts.attributedCalls += 1
      ts.cost += share
    }
    toolCost += step.cost
  }

  shell.title = title
  shell.updatedAt = Math.max(shell.createdAt, shell.updatedAt)
  shell.turns = Math.max(shell.turns, 0)
  shell.stepCount = Math.max(shell.stepCount, 0)
  shell.modelCalls = modelCalls
  shell.usageMissing = usageMissing
  shell.inputTokens = inputTokens
  shell.cacheReadTokens = cacheReadTokens
  shell.cacheWriteTokens = cacheWriteTokens
  shell.outputTokens = outputTokens
  shell.totalTokens = totalTokens
  shell.cost = r6(totalCost)
  shell.pricedCost = r6(pricedCost)
  shell.pricedCalls = pricedCalls
  shell.unpricedCalls = unpricedCalls
  shell.unpricedTokens = unpricedTokens
  shell.missPenalty = r6(missPenalty)
  shell.chatCost = r6(chatCost)
  shell.toolCost = r6(toolCost)
  shell.toolCalls = toolCalls
  shell.toolMs = toolMs
  shell.toolErrors = toolErrors
  shell.retries = retries
  shell.failedAttempts = failedAttempts

  shell.models = [...modelMap.values()]
    .map((m) => ({ ...m, cost: r6(m.cost), missPenalty: r6(m.missPenalty) }))
    .sort((a, b) => b.cost - a.cost || b.totalTokens - a.totalTokens)
  shell.tools = [...toolMap.values()]
    .map((t) => ({ ...t, cost: r6(t.cost) }))
    .sort((a, b) => b.cost - a.cost || b.calls - a.calls)
  shell.steps = [...steps.values()]
    .filter((s) => s.hasUsage || s.tools.length > 0 || s.retries > 0 || s.failedAttempts > 0)
    .map((s) => ({
      key: s.key,
      turn: s.turn,
      step: s.step,
      time: s.time,
      modelKey: [...s.modelKeys].join(' + ') || '—',
      inputTokens: s.inputTokens,
      cacheReadTokens: s.cacheReadTokens,
      cacheWriteTokens: s.cacheWriteTokens,
      outputTokens: s.outputTokens,
      totalTokens: s.totalTokens,
      cost: r6(s.cost),
      priced: s.priced,
      assistantMessages: s.assistantMessages,
      tools: s.tools.slice(),
      toolMs: s.toolMs,
      errors: s.errors,
      retries: s.retries,
      failedAttempts: s.failedAttempts,
      perToolShare: s.tools.length > 0 && s.hasUsage ? r6(s.cost / s.tools.length) : 0,
    }))
    .sort((a, b) => b.cost - a.cost || b.totalTokens - a.totalTokens)
  shell.days = [...dayMap.values()].map((d) => ({ ...d, cost: r6(d.cost) }))
  return shell
}

// ---------- 文案辅助 ----------

function fmtMoneyText(n) {
  const v = Number(n) || 0
  if (v >= 100) return v.toFixed(2)
  if (v >= 1) return v.toFixed(2)
  if (v === 0) return '0.00'
  return v.toFixed(4)
}

function fmtTokensText(n) {
  const v = Number(n) || 0
  if (v >= 1e8) return (v / 1e8).toFixed(2) + ' 亿'
  if (v >= 1e4) return (v / 1e4).toFixed(1) + ' 万'
  return String(Math.round(v))
}

function pctText(x) {
  const v = Number(x) || 0
  const p = v * 100
  if (p > 0 && p < 0.1) return '<0.1%'
  return p.toFixed(1) + '%'
}

function fmtDurationText(ms) {
  const v = Number(ms) || 0
  if (v < 1000) return Math.round(v) + ' ms'
  if (v < 60000) return (v / 1000).toFixed(1) + ' 秒'
  return (v / 60000).toFixed(1) + ' 分钟'
}

function shortTitle(session, max = 20) {
  const raw = session.title || '未命名会话'
  return raw.length > max ? raw.slice(0, max) + '…' : raw
}

function promptTokensOf(s) {
  return s.inputTokens + s.cacheReadTokens + s.cacheWriteTokens
}

/** 覆盖价文件里用的键：provider/model（不带展示用的空格）。 */
function configKeyOf(m) {
  return String(m.provider || '') + '/' + String(m.model || '')
}

// ---------- 汇总 ----------

function mergeModel(into, from) {
  into.modelCalls += from.modelCalls
  into.inputTokens += from.inputTokens
  into.cacheReadTokens += from.cacheReadTokens
  into.cacheWriteTokens += from.cacheWriteTokens
  into.outputTokens += from.outputTokens
  into.totalTokens += from.totalTokens
  into.cost += from.cost
  into.missPenalty += from.missPenalty
  into.pricedCalls += from.pricedCalls
  into.unpricedCalls += from.unpricedCalls
  into.unpricedTokens += from.unpricedTokens
  into.builtinCalls += from.builtinCalls || 0
  into.overrideCalls += from.overrideCalls || 0
  into.freeCalls += from.freeCalls || 0
  into.sessions += 1
}

function mergeTool(into, from) {
  into.calls += from.calls
  into.attributedCalls += from.attributedCalls
  into.errors += from.errors
  into.ms += from.ms
  into.measuredCalls += from.measuredCalls
  into.cost += from.cost
  into.sessions += 1
}

/**
 * 生成工作台总览。
 * @param {Array<object>} sessions foldSession 的结果数组
 * @param {{ now?: number, configPath?: string }} meta
 */
export function buildOverview(sessions, meta = {}) {
  const list = Array.isArray(sessions) ? sessions : []
  const totals = {
    sessions: list.length,
    sessionsWithCost: 0,
    turns: 0,
    steps: 0,
    modelCalls: 0,
    usageMissing: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cost: 0,
    pricedCalls: 0,
    unpricedCalls: 0,
    unpricedTokens: 0,
    missPenalty: 0,
    chatCost: 0,
    toolCost: 0,
    toolCalls: 0,
    toolMs: 0,
    toolErrors: 0,
    retries: 0,
    failedAttempts: 0,
  }
  const modelMap = new Map()
  const toolMap = new Map()
  const dayMap = new Map()

  for (const s of list) {
    if (!s) continue
    if (s.cost > 0) totals.sessionsWithCost += 1
    totals.turns += s.turns
    totals.steps += s.stepCount || 0
    totals.modelCalls += s.modelCalls
    totals.usageMissing += s.usageMissing
    totals.inputTokens += s.inputTokens
    totals.cacheReadTokens += s.cacheReadTokens
    totals.cacheWriteTokens += s.cacheWriteTokens
    totals.outputTokens += s.outputTokens
    totals.totalTokens += s.totalTokens
    totals.cost += s.cost
    totals.pricedCalls += s.pricedCalls
    totals.unpricedCalls += s.unpricedCalls
    totals.unpricedTokens += s.unpricedTokens
    totals.missPenalty += s.missPenalty
    totals.chatCost += s.chatCost
    totals.toolCost += s.toolCost
    totals.toolCalls += s.toolCalls
    totals.toolMs += s.toolMs
    totals.toolErrors += s.toolErrors
    totals.retries += s.retries
    totals.failedAttempts += s.failedAttempts

    for (const m of s.models || []) {
      let into = modelMap.get(m.key)
      if (!into) {
        into = {
          key: m.key,
          provider: m.provider,
          model: m.model,
          modelCalls: 0,
          inputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          cost: 0,
          missPenalty: 0,
          pricedCalls: 0,
          unpricedCalls: 0,
          unpricedTokens: 0,
          builtinCalls: 0,
          overrideCalls: 0,
          freeCalls: 0,
          sessions: 0,
        }
        modelMap.set(m.key, into)
      }
      mergeModel(into, m)
    }
    for (const t of s.tools || []) {
      let into = toolMap.get(t.name)
      if (!into) {
        into = { name: t.name, calls: 0, attributedCalls: 0, errors: 0, ms: 0, measuredCalls: 0, cost: 0, sessions: 0 }
        toolMap.set(t.name, into)
      }
      mergeTool(into, t)
    }
    for (const d of s.days || []) {
      let into = dayMap.get(d.day)
      if (!into) {
        into = { day: d.day, cost: 0, tokens: 0, modelCalls: 0, unpricedCalls: 0 }
        dayMap.set(d.day, into)
      }
      into.cost += d.cost
      into.tokens += d.tokens
      into.modelCalls += d.modelCalls
      into.unpricedCalls += d.unpricedCalls
    }
  }

  totals.cost = r6(totals.cost)
  totals.chatCost = r6(totals.chatCost)
  totals.toolCost = r6(totals.toolCost)
  totals.missPenalty = r6(totals.missPenalty)
  totals.pricedCost = totals.cost
  const promptAll = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens
  totals.cacheHitRate = promptAll > 0 ? totals.cacheReadTokens / promptAll : 0
  totals.unpricedTokenShare = totals.totalTokens > 0 ? totals.unpricedTokens / totals.totalTokens : 0
  totals.unpricedCallShare = totals.modelCalls > 0 ? totals.unpricedCalls / totals.modelCalls : 0
  totals.toolCostShare = totals.cost > 0 ? totals.toolCost / totals.cost : 0
  totals.retryRate = totals.modelCalls + totals.failedAttempts > 0 ? totals.retries / (totals.modelCalls + totals.failedAttempts) : 0

  const models = [...modelMap.values()]
    .map((m) => {
      const prompt = m.inputTokens + m.cacheReadTokens + m.cacheWriteTokens
      return {
        ...m,
        cost: r6(m.cost),
        missPenalty: r6(m.missPenalty),
        promptTokens: prompt,
        cacheHitRate: prompt > 0 ? m.cacheReadTokens / prompt : 0,
        share: totals.cost > 0 ? m.cost / totals.cost : 0,
        tokenShare: totals.totalTokens > 0 ? m.totalTokens / totals.totalTokens : 0,
        priced: m.pricedCalls > 0,
      }
    })
    .sort((a, b) => b.cost - a.cost || b.totalTokens - a.totalTokens)

  const tools = [...toolMap.values()]
    .map((t) => ({
      ...t,
      cost: r6(t.cost),
      share: totals.cost > 0 ? t.cost / totals.cost : 0,
      errorRate: t.calls > 0 ? t.errors / t.calls : 0,
      avgMs: t.measuredCalls > 0 ? t.ms / t.measuredCalls : 0,
      avgCost: t.attributedCalls > 0 ? t.cost / t.attributedCalls : 0,
      kind: t.name.startsWith('mcp__') ? 'mcp' : 'tool',
    }))
    .sort((a, b) => b.cost - a.cost || b.calls - a.calls)

  const days = [...dayMap.values()]
    .map((d) => ({ ...d, cost: r6(d.cost) }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))

  const configPath = meta.configPath || '~/.dsh/cost-workbench.json'
  const suggestions = buildSuggestions({ sessions: list, totals, models, tools, configPath })

  const sessionSummaries = list
    .map((s) => {
      const { steps, models: sModels, tools: sTools, days: sDays, ...rest } = s
      return {
        ...rest,
        stepCount: s.stepCount || 0,
        promptTokens: promptTokensOf(s),
        cacheHitRate: promptTokensOf(s) > 0 ? s.cacheReadTokens / promptTokensOf(s) : 0,
        topModels: (sModels || []).slice(0, 3).map((m) => ({ key: m.key, cost: m.cost, modelCalls: m.modelCalls })),
        topTools: (sTools || []).slice(0, 3).map((t) => ({ name: t.name, cost: t.cost, calls: t.calls })),
      }
    })
    .sort((a, b) => b.updatedAt - a.updatedAt || b.cost - a.cost)

  return {
    generatedAt: Number.isFinite(meta.now) ? meta.now : Date.now(),
    currency: 'CNY',
    totals,
    models,
    tools,
    days,
    sessions: sessionSummaries,
    suggestions,
  }
}

// ---------- 优化建议 ----------

/** 基于真实会话数据生成优化建议；每条都带 kind / severity / title / detail / action，部分带费用影响与会话链接。 */
export function buildSuggestions(input) {
  const { sessions, totals, models, tools, configPath } = input
  const list = []
  const add = (s) => list.push({ impact: 0, impactLabel: '', sessionId: null, ...s })

  // 1) 最贵的单步：每个会话取最贵的一步，再取前三。
  const worstPerSession = (sessions || [])
    .filter((s) => s.cost > 0 && Array.isArray(s.steps) && s.steps.length > 0)
    .map((s) => ({ session: s, step: s.steps.reduce((a, b) => (b.cost > a.cost ? b : a)) }))
    .filter((x) => x.step.cost >= 0.2)
    .sort((a, b) => b.step.cost - a.step.cost)
    .slice(0, 3)
  for (const { session, step } of worstPerSession) {
    const miss = step.inputTokens + step.cacheWriteTokens
    const share = session.cost > 0 ? step.cost / session.cost : 0
    const where = hasNumber(step.turn) && hasNumber(step.step) ? '第 ' + step.turn + ' 轮第 ' + step.step + ' 步' : '某一步'
    const toolText = step.tools.length > 0 ? '，涉及工具：' + [...new Set(step.tools)].join('、') : '，没有调用工具'
    add({
      id: 'expensive-step:' + session.id + ':' + step.key,
      kind: 'expensive-step',
      severity: step.cost >= 5 ? 'high' : step.cost >= 1 ? 'medium' : 'low',
      title: '《' + shortTitle(session) + '》' + where + '花了 ¥' + fmtMoneyText(step.cost),
      detail:
        '这是该会话最贵的一步：输入 ' + fmtTokensText(miss + step.cacheReadTokens) + ' token（未命中 ' + fmtTokensText(miss) +
        '、缓存命中 ' + fmtTokensText(step.cacheReadTokens) + '），输出 ' + fmtTokensText(step.outputTokens) + toolText +
        '。这一步占该会话费用的 ' + pctText(share) + '，模型是 ' + step.modelKey + '。',
      action: '长上下文在之后的每一步都会被重新发送。完成一个阶段后先压缩上下文或新开会话，别把无关历史一直带着；这一步涉及的旧工具输出如果已经用不上，也值得先精简。',
      impact: step.cost,
      impactLabel: '这一步费用',
      sessionId: session.id,
    })
  }

  // 2) 缓存命中率低的模型渠道。
  const lowCache = (models || [])
    .filter((m) => m.missPenalty >= 0.05 && m.promptTokens >= 2e6 && m.cacheHitRate < 0.2)
    .sort((a, b) => b.missPenalty - a.missPenalty)
    .slice(0, 3)
  for (const m of lowCache) {
    add({
      id: 'low-cache:' + m.key,
      kind: 'low-cache',
      severity: m.missPenalty >= 5 ? 'high' : m.missPenalty >= 0.5 ? 'medium' : 'low',
      title: '缓存命中率仅 ' + pctText(m.cacheHitRate) + '：' + m.key,
      detail:
        '输入合计 ' + fmtTokensText(m.promptTokens) + ' token，其中只有 ' + fmtTokensText(m.cacheReadTokens) +
        ' 命中缓存、' + fmtTokensText(m.inputTokens + m.cacheWriteTokens) + ' 按未命中计价。若这些未命中输入都能按缓存命中价计费，最多可省约 ¥' +
        fmtMoneyText(m.missPenalty) + '（占该模型当前估算费用的 ' + pctText(m.cost > 0 ? m.missPenalty / m.cost : 0) + '）。',
      action: '同一会话里稳定不变的前缀更容易命中缓存：把固定的大段上下文放在前面，少在中途修改系统提示、工具列表或历史内容。如果这个渠道本身几乎不返回缓存命中，换一个支持缓存的渠道往往比换模型更直接。',
      impact: m.missPenalty,
      impactLabel: '最高可省（未命中全命中）',
    })
  }

  // 3) 未定价模型。
  const unpriced = (models || []).filter((m) => m.unpricedCalls > 0).sort((a, b) => b.unpricedTokens - a.unpricedTokens)
  if (unpriced.length > 0) {
    const top = unpriced.slice(0, 3)
    const share = totals.totalTokens > 0 ? totals.unpricedTokens / totals.totalTokens : 0
    add({
      id: 'unpriced-models',
      kind: 'unpriced',
      severity: 'info',
      title: '有 ' + unpriced.length + ' 个模型未定价，涉及 ' + pctText(share) + ' 的 token',
      detail:
        '用量最大的是：' + top.map((m) => m.key + '（' + fmtTokensText(m.unpricedTokens) + ' token，' + m.unpricedCalls + ' 次调用）').join('；') +
        '。这些调用只统计了 token 数量，没有计入估算费用，所以上面的总费用是“已定价部分”的合计。',
      action:
        '如果它们实际免费，在 ' + configPath + ' 里写 "' + configKeyOf(top[0]) + '": "free"；如果有单价，写成 "' + configKeyOf(top[0]) +
        '": { "hit": 0.02, "miss": 1, "out": 4 }（元/百万 token，每项也可以写成 [谷价, 峰价]）。改完回到这里点“重新扫描”即可生效。',
    })
  }

  // 3.5) 第三方渠道的 DeepSeek 模型按官方参考价估算，占比较大时提醒用户核对实际扣费。
  const referenceModels = (models || [])
    .filter((m) => m.builtinCalls > 0 && m.cost > 0 && String(m.provider || '').length > 0 && !/^deepseek([-_]|$)/i.test(String(m.provider || '')))
    .sort((a, b) => b.cost - a.cost)
  const referenceCost = referenceModels.reduce((sum, m) => sum + m.cost, 0)
  if (referenceModels.length > 0 && totals.cost > 0 && referenceCost / totals.cost >= 0.1) {
    const top = referenceModels.slice(0, 3)
    add({
      id: 'reference-pricing',
      kind: 'reference-pricing',
      severity: 'info',
      title: '第三方渠道的 DeepSeek 模型占估算费用的 ' + pctText(referenceCost / totals.cost),
      detail:
        '这些模型不是 DeepSeek 官方渠道，工作台目前按 DeepSeek 官方参考价估算：' +
        top.map((m) => m.key + '（¥' + fmtMoneyText(m.cost) + '，占 ' + pctText(m.share) + '）').join('；') +
        '。它们实际可能是免费的，或按不同的折扣扣费，所以这部分是“参考费用”，不是账单。',
      action:
        '如果这些渠道实际免费，在 ' + configPath + ' 里写 "' + configKeyOf(top[0]) + '": "free" 并点“重新扫描”，总费用会立刻按免费重算；如果按别的单价扣费，写成 "' + configKeyOf(top[0]) +
        '": { "hit": 0.02, "miss": 1, "out": 4 }（元/百万 token，每项也可以是 [谷价, 峰价]）。',
    })
  }

  // 4) 费用集中在头部会话。
  const costSessions = (sessions || []).filter((s) => s.cost > 0).sort((a, b) => b.cost - a.cost)
  if (costSessions.length > 0 && totals.cost > 0) {
    const top = costSessions.slice(0, 3)
    const top3Cost = top.reduce((sum, s) => sum + s.cost, 0)
    const top1Share = top[0].cost / totals.cost
    const top3Share = top3Cost / totals.cost
    if (top1Share >= 0.2 || top3Share >= 0.5) {
      add({
        id: 'top-sessions',
        kind: 'concentration',
        severity: 'medium',
        title: '前 ' + top.length + ' 个会话占了 ' + pctText(top3Share) + ' 的估算费用',
        detail:
          '最贵的是《' + shortTitle(top[0], 24) + '》¥' + fmtMoneyText(top[0].cost) + '（占 ' + pctText(top1Share) + '）' +
          (top.length > 1 ? '；其次是 ' + top.slice(1).map((s) => '《' + shortTitle(s, 16) + '》¥' + fmtMoneyText(s.cost)).join('、') : '') + '。',
        action: '先打开最贵的会话，查看“最贵的步骤”和“工具/插件费用归因”。优化头部会话的回报最大；其他会话可以等有空再逐个看。',
        impact: r6(top3Cost),
        impactLabel: top.length + ' 个会话的费用',
        sessionId: top[0].id,
      })
    }
  }

  // 5) 归因费用最高的工具。
  const attributed = (tools || [])
    .filter((t) => t.cost > 0 && t.attributedCalls > 0 && (t.share >= 0.08 || t.cost >= 1))
    .sort((a, b) => b.cost - a.cost)
  const topCostTool = attributed[0]
  if (topCostTool) {
    add({
      id: 'top-tool-cost:' + topCostTool.name,
      kind: 'tool-cost',
      severity: topCostTool.share >= 0.2 ? 'medium' : 'low',
      title: '归因费用最高的工具是 ' + topCostTool.name + '：¥' + fmtMoneyText(topCostTool.cost),
      detail:
        '被调用 ' + topCostTool.calls + ' 次，其中 ' + topCostTool.attributedCalls + ' 次所在步骤有模型费用可归因，合计占全部估算费用的 ' +
        pctText(topCostTool.share) + '，平均每次归因约 ¥' + fmtMoneyText(topCostTool.avgCost) + '。',
      action: '这是“发起该工具调用的那一步模型费用”的均摊，不是工具本身的计费。若其中有不少重复的探测、读取或试错，可以把多次调用合并成一次，或先压缩上下文再调用。',
      impact: topCostTool.cost,
      impactLabel: '归因费用',
    })
  }

  // 6) 调用最频繁的工具。
  const busiest = [...(tools || [])].sort((a, b) => b.calls - a.calls || b.cost - a.cost)[0]
  if (busiest && busiest.calls >= 50 && busiest.name !== topCostTool?.name) {
    add({
      id: 'top-tool-calls:' + busiest.name,
      kind: 'tool-calls',
      severity: 'low',
      title: '最常调用的工具是 ' + busiest.name + '：共 ' + busiest.calls + ' 次',
      detail:
        '平均每次耗时 ' + fmtDurationText(busiest.avgMs) + '，出错 ' + busiest.errors + ' 次（' + pctText(busiest.errorRate) + '），归因费用 ¥' +
        fmtMoneyText(busiest.cost) + '（占 ' + pctText(busiest.share) + '）。',
      action: '高频工具值得做成脚本或批处理：把常用的多步命令合并，把重复读取合并成一次，既能减少调用次数，也能减少进入上下文的工具结果。',
      impact: busiest.cost,
      impactLabel: '归因费用',
    })
  }

  // 7) 失败率高的工具。
  const errorTools = (tools || [])
    .filter((t) => t.calls >= 5 && t.errors >= 2 && t.errorRate >= 0.2)
    .sort((a, b) => b.errors - a.errors)
    .slice(0, 2)
  for (const t of errorTools) {
    add({
      id: 'tool-errors:' + t.name,
      kind: 'tool-errors',
      severity: t.errorRate >= 0.4 ? 'medium' : 'low',
      title: t.name + ' 的失败率偏高：' + t.errors + '/' + t.calls + '（' + pctText(t.errorRate) + '）',
      detail: '这个工具被调用 ' + t.calls + ' 次，其中 ' + t.errors + ' 次返回了错误，累计耗时 ' + fmtDurationText(t.ms) + '。',
      action: '先看失败调用的参数和返回，常见原因是路径、参数格式或权限不足。高频失败会浪费步骤和上下文，修好一个参数问题往往能省下一串调用。',
    })
  }

  // 8) 模型重试。
  const retrySessions = (sessions || []).filter((s) => s.retries > 0).sort((a, b) => b.retries - a.retries)
  if (totals.retries > 0 && retrySessions.length > 0) {
    const top = retrySessions.slice(0, 3)
    add({
      id: 'retries',
      kind: 'retries',
      severity: totals.retries >= 20 ? 'high' : totals.retries >= 5 ? 'medium' : 'low',
      title: '共发生 ' + totals.retries + ' 次模型重试，集中在 ' + retrySessions.length + ' 个会话',
      detail:
        '全盘有 ' + totals.failedAttempts + ' 次模型尝试以错误结束。重试最多的是：' +
        top.map((s) => '《' + shortTitle(s, 16) + '》' + s.retries + ' 次').join('、') +
        '；其中最多的是《' + shortTitle(top[0], 16) + '》（' + top[0].retries + ' 次重试）。',
      action: '失败的尝试通常不产生 usage，但会拖慢响应，也说明渠道不稳定。如果某个会话或渠道反复重试，优先换渠道/模型或降低并发，别让请求一直卡在同一个失败渠道上。',
      sessionId: top[0].id,
    })
  }

  const order = { high: 0, medium: 1, low: 2, info: 3 }
  list.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9) || (b.impact || 0) - (a.impact || 0))
  return list
}
