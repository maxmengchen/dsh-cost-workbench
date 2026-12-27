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
import { BUILTIN_PRICES, beijingDay, classifyBuiltin, normalizeUsage, roundMoney } from './pricing.js'
import { createTranslator, formatTokensText, joinList, normalizeLang } from './i18n.js'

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
    freeCalls: 0,
    freeTokens: 0,
    freeSaved: 0,
    freeUnknownCalls: 0,
    freeUnknownTokens: 0,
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
  let freeCalls = 0
  let freeTokens = 0
  let freeSaved = 0
  let freeUnknownCalls = 0
  let freeUnknownTokens = 0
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
        freeTokens: 0,
        freeSaved: 0,
        freeUnknownCalls: 0,
        freeUnknownTokens: 0,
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
      if (priced.source === 'free') {
        freeCalls += 1
        freeTokens += usage.totalTokens
        if (priced.savedKnown) {
          freeSaved += priced.saved
        } else {
          freeUnknownCalls += 1
          freeUnknownTokens += usage.totalTokens
        }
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
        else if (priced.source === 'free') {
          ms.freeCalls += 1
          ms.freeTokens += usage.totalTokens
          if (priced.savedKnown) {
            ms.freeSaved = r6(ms.freeSaved + priced.saved)
          } else {
            ms.freeUnknownCalls += 1
            ms.freeUnknownTokens += usage.totalTokens
          }
        }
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
  shell.freeCalls = freeCalls
  shell.freeTokens = freeTokens
  shell.freeSaved = r6(freeSaved)
  shell.freeUnknownCalls = freeUnknownCalls
  shell.freeUnknownTokens = freeUnknownTokens
  shell.chatCost = r6(chatCost)
  shell.toolCost = r6(toolCost)
  shell.toolCalls = toolCalls
  shell.toolMs = toolMs
  shell.toolErrors = toolErrors
  shell.retries = retries
  shell.failedAttempts = failedAttempts

  shell.models = [...modelMap.values()]
    .map((m) => ({ ...m, cost: r6(m.cost), missPenalty: r6(m.missPenalty), freeSaved: r6(m.freeSaved) }))
    .sort((a, b) => b.cost - a.cost || b.freeSaved - a.freeSaved || b.totalTokens - a.totalTokens)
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

function pctText(x) {
  const v = Number(x) || 0
  const p = v * 100
  if (p > 0 && p < 0.1) return '<0.1%'
  return p.toFixed(1) + '%'
}

function fmtDurationText(ms, lang) {
  const v = Number(ms) || 0
  const unit = createTranslator(lang)
  if (v < 1000) return Math.round(v) + ' ms'
  if (v < 60000) return (v / 1000).toFixed(1) + ' ' + unit('unit.sec')
  return (v / 60000).toFixed(1) + ' ' + unit('unit.min')
}

function shortTitle(session, max = 20, lang) {
  const raw = session.title || createTranslator(lang)('common.unnamedSession')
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
  into.freeTokens += from.freeTokens || 0
  into.freeSaved += from.freeSaved || 0
  into.freeUnknownCalls += from.freeUnknownCalls || 0
  into.freeUnknownTokens += from.freeUnknownTokens || 0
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
    freeCalls: 0,
    freeTokens: 0,
    freeSaved: 0,
    freeUnknownCalls: 0,
    freeUnknownTokens: 0,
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
    totals.freeCalls += s.freeCalls || 0
    totals.freeTokens += s.freeTokens || 0
    totals.freeSaved += s.freeSaved || 0
    totals.freeUnknownCalls += s.freeUnknownCalls || 0
    totals.freeUnknownTokens += s.freeUnknownTokens || 0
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
          freeTokens: 0,
          freeSaved: 0,
          freeUnknownCalls: 0,
          freeUnknownTokens: 0,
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
  totals.freeSaved = r6(totals.freeSaved)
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
        freeSaved: r6(m.freeSaved),
        promptTokens: prompt,
        cacheHitRate: prompt > 0 ? m.cacheReadTokens / prompt : 0,
        share: totals.cost > 0 ? m.cost / totals.cost : 0,
        tokenShare: totals.totalTokens > 0 ? m.totalTokens / totals.totalTokens : 0,
        priced: m.pricedCalls > 0,
      }
    })
    .sort((a, b) => b.cost - a.cost || b.freeSaved - a.freeSaved || b.totalTokens - a.totalTokens)

  // 免费模型单独成列：按估算的“原本要花多少钱”排序。
  const freeModels = models
    .filter((m) => m.freeCalls > 0)
    .sort((a, b) => b.freeSaved - a.freeSaved || b.freeTokens - a.freeTokens)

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
  const suggestions = buildSuggestions({ sessions: list, totals, models, tools, configPath, lang: meta.lang })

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
    freeModels,
    tools,
    days,
    sessions: sessionSummaries,
    suggestions,
  }
}

// ---------- 优化建议 ----------

/**
 * 基于真实会话数据生成优化建议；每条都带 kind / severity / title / detail / action，部分带费用影响与会话链接。
 * 文案来自 lib/locales/<lang>.json 的 sug.* 模板，input.lang 缺省为简体中文。
 */
export function buildSuggestions(input) {
  const { sessions, totals, models, tools, configPath } = input
  const lang = normalizeLang(input.lang)
  const t = createTranslator(lang)
  const tok = (n) => formatTokensText(n, lang)
  const join = (items) => joinList(items, lang)
  const out = []
  const add = (s) => out.push({ impact: 0, impactLabel: '', sessionId: null, ...s })

  // 「可以这样做」：每条建议带若干按推荐等级排序的方法（rank: best / alt / extra），
  // 每个方法都有具体做法 text，以及可一键执行的动作 action：
  //   { type: 'free', keys }       把模型写入自定义单价 overrides 为 "free"（POST /api/free-models）
  //   { type: 'copy', text }       把话术模板 / 配置片段复制到剪贴板
  //   { type: 'session', sessionId } 打开对应会话
  // 配置片段：内置价目表里有的模型（DeepSeek Flash / Pro）直接写入对应的官方参考价 [谷价, 峰价]，
  // 和 README 的「内置参考价」表一致；其它未定价模型没有参考价可填，给一组示例数字让用户改成实际单价。
  const SNIPPET_PLACEHOLDER = '{ "hit": 0.02, "miss": 1, "out": 4 }'
  const snippetPriceOf = (m) => {
    const kind = classifyBuiltin(m.model)
    const rates = kind ? BUILTIN_PRICES[kind] : null
    if (!rates) return SNIPPET_PLACEHOLDER
    const pair = (v) => '[' + v.join(', ') + ']'
    return '{ "hit": ' + pair(rates.hit) + ', "miss": ' + pair(rates.miss) + ', "out": ' + pair(rates.out) + ' }'
  }
  const snippetOf = (rows) => rows.map((m) => '  "' + configKeyOf(m) + '": ' + snippetPriceOf(m)).join(',\n')
  const copyMethod = (kind, n, rank, titleKey, textKey, vars, copyText, ctaKey, preview) => ({
    id: kind + ':m' + n,
    rank,
    title: t(titleKey, vars),
    text: t(textKey, vars),
    cta: t(ctaKey || 'sug.actCopy'),
    action: preview ? { type: 'copy', text: copyText, preview: true } : { type: 'copy', text: copyText },
  })
  const freeMethod = (kind, n, rank, titleKey, textKey, vars, keys) => ({
    id: kind + ':m' + n,
    rank,
    title: t(titleKey, vars),
    text: t(textKey, vars),
    cta: t('sug.actFree'),
    action: { type: 'free', keys },
  })
  const sessionMethod = (kind, n, rank, titleKey, textKey, sessionId) => ({
    id: kind + ':m' + n,
    rank,
    title: t(titleKey),
    text: t(textKey),
    cta: t('sug.actSession'),
    action: { type: 'session', sessionId },
  })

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
    const where = hasNumber(step.turn) && hasNumber(step.step)
      ? t('sug.expensiveStep.where', { turn: step.turn, step: step.step })
      : t('sug.expensiveStep.whereOne')
    const toolsText = step.tools.length > 0
      ? t('sug.expensiveStep.tools', { tools: join([...new Set(step.tools)]) })
      : t('sug.expensiveStep.noTools')
    add({
      id: 'expensive-step:' + session.id + ':' + step.key,
      kind: 'expensive-step',
      severity: step.cost >= 5 ? 'high' : step.cost >= 1 ? 'medium' : 'low',
      title: t('sug.expensiveStep.title', { title: shortTitle(session, 20, lang), where, cost: fmtMoneyText(step.cost) }),
      detail: t('sug.expensiveStep.detail', {
        input: tok(miss + step.cacheReadTokens),
        miss: tok(miss),
        hit: tok(step.cacheReadTokens),
        output: tok(step.outputTokens),
        tools: toolsText,
        share: pctText(share),
        model: step.modelKey,
      }),
      methods: [
        copyMethod('expensive-step', 1, 'best', 'sug.expensiveStep.m1.title', 'sug.expensiveStep.m1.text', {}, t('sug.tpl.wrapup')),
        copyMethod('expensive-step', 2, 'alt', 'sug.expensiveStep.m2.title', 'sug.expensiveStep.m2.text', {}, t('sug.tpl.compress')),
      ],
      impact: step.cost,
      impactLabel: t('sug.expensiveStep.impact'),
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
      title: t('sug.lowCache.title', { rate: pctText(m.cacheHitRate), model: m.key }),
      detail: t('sug.lowCache.detail', {
        input: tok(m.promptTokens),
        hit: tok(m.cacheReadTokens),
        miss: tok(m.inputTokens + m.cacheWriteTokens),
        saving: fmtMoneyText(m.missPenalty),
        share: pctText(m.cost > 0 ? m.missPenalty / m.cost : 0),
      }),
      methods: [
        {
          id: 'low-cache:m1',
          rank: 'best',
          title: t('sug.lowCache.m1.title', { model: m.key }),
          text: t('sug.lowCache.m1.text', { model: m.key }),
          cta: '',
          action: null,
        },
        copyMethod('low-cache', 2, 'alt', 'sug.lowCache.m2.title', 'sug.lowCache.m2.text', {}, t('sug.tpl.newSession')),
      ],
      impact: m.missPenalty,
      impactLabel: t('sug.lowCache.impact'),
    })
  }

  // 3) 未定价模型。
  const unpriced = (models || []).filter((m) => m.unpricedCalls > 0).sort((a, b) => b.unpricedTokens - a.unpricedTokens)
  if (unpriced.length > 0) {
    const top = unpriced.slice(0, 3)
    const share = totals.totalTokens > 0 ? totals.unpricedTokens / totals.totalTokens : 0
    const freeKeys = [...new Set(unpriced.map((m) => configKeyOf(m)))]
    const snippetRows = top.filter((m, i, arr) => arr.findIndex((x) => configKeyOf(x) === configKeyOf(m)) === i)
    add({
      id: 'unpriced-models',
      kind: 'unpriced',
      severity: 'info',
      title: t('sug.unpriced.title', { n: unpriced.length, share: pctText(share) }),
      detail: t('sug.unpriced.detail', {
        list: top.map((m) => t('sug.unpriced.item', { model: m.key, tokens: tok(m.unpricedTokens), calls: m.unpricedCalls })).join(t('sug.unpriced.sep')),
      }),
      methods: [
        freeMethod('unpriced', 1, 'best', 'sug.unpriced.m1.title', 'sug.unpriced.m1.text', { n: unpriced.length }, freeKeys),
        copyMethod('unpriced', 2, 'alt', 'sug.unpriced.m2.title', 'sug.unpriced.m2.text', { configPath }, snippetOf(snippetRows), 'sug.actCopyConfig', true),
      ],
    })
  }

  // 3.5) 第三方渠道的 DeepSeek 模型按官方参考价估算，占比较大时提醒用户核对实际扣费。
  const referenceModels = (models || [])
    .filter((m) => m.builtinCalls > 0 && m.cost > 0 && String(m.provider || '').length > 0 && !/^deepseek([-_]|$)/i.test(String(m.provider || '')))
    .sort((a, b) => b.cost - a.cost)
  const referenceCost = referenceModels.reduce((sum, m) => sum + m.cost, 0)
  if (referenceModels.length > 0 && totals.cost > 0 && referenceCost / totals.cost >= 0.1) {
    const top = referenceModels.slice(0, 3)
    const freeKeys = [...new Set(referenceModels.map((m) => configKeyOf(m)))]
    const snippetRows = top.filter((m, i, arr) => arr.findIndex((x) => configKeyOf(x) === configKeyOf(m)) === i)
    add({
      id: 'reference-pricing',
      kind: 'reference-pricing',
      severity: 'info',
      title: t('sug.refPricing.title', { share: pctText(referenceCost / totals.cost) }),
      detail: t('sug.refPricing.detail', {
        list: join(top.map((m) => t('sug.refPricing.item', { model: m.key, cost: fmtMoneyText(m.cost), share: pctText(m.share) }))),
      }),
      methods: [
        freeMethod('reference-pricing', 1, 'best', 'sug.refPricing.m1.title', 'sug.refPricing.m1.text', { n: referenceModels.length }, freeKeys),
        copyMethod('reference-pricing', 2, 'alt', 'sug.refPricing.m2.title', 'sug.refPricing.m2.text', { configPath }, snippetOf(snippetRows), 'sug.actCopyConfig', true),
      ],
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
        title: t('sug.concentration.title', { n: top.length, share: pctText(top3Share) }),
        detail: t('sug.concentration.detail', {
          topTitle: shortTitle(top[0], 24, lang),
          topCost: fmtMoneyText(top[0].cost),
          topShare: pctText(top1Share),
          others: top.length > 1
            ? t('sug.concentration.others', { list: join(top.slice(1).map((s) => t('sug.concentration.item', { title: shortTitle(s, 16, lang), cost: fmtMoneyText(s.cost) }))) })
            : '',
        }),
        methods: [
          sessionMethod('concentration', 1, 'best', 'sug.concentration.m1.title', 'sug.concentration.m1.text', top[0].id),
          copyMethod('concentration', 2, 'alt', 'sug.concentration.m2.title', 'sug.concentration.m2.text', {}, t('sug.tpl.newSession')),
        ],
        impact: r6(top3Cost),
        impactLabel: t('sug.concentration.impact', { n: top.length }),
        sessionId: top[0].id,
      })
    }
  }

  // 5) 归因费用最高的工具。
  const attributed = (tools || [])
    .filter((t2) => t2.cost > 0 && t2.attributedCalls > 0 && (t2.share >= 0.08 || t2.cost >= 1))
    .sort((a, b) => b.cost - a.cost)
  const topCostTool = attributed[0]
  if (topCostTool) {
    add({
      id: 'top-tool-cost:' + topCostTool.name,
      kind: 'tool-cost',
      severity: topCostTool.share >= 0.2 ? 'medium' : 'low',
      title: t('sug.toolCost.title', { tool: topCostTool.name, cost: fmtMoneyText(topCostTool.cost) }),
      detail: t('sug.toolCost.detail', {
        calls: topCostTool.calls,
        attributed: topCostTool.attributedCalls,
        share: pctText(topCostTool.share),
        avg: fmtMoneyText(topCostTool.avgCost),
      }),
      methods: [
        copyMethod('tool-cost', 1, 'best', 'sug.toolCost.m1.title', 'sug.toolCost.m1.text', { tool: topCostTool.name }, t('sug.tpl.toolBatch', { tool: topCostTool.name })),
        copyMethod('tool-cost', 2, 'alt', 'sug.toolCost.m2.title', 'sug.toolCost.m2.text', { tool: topCostTool.name }, t('sug.tpl.compress')),
      ],
      impact: topCostTool.cost,
      impactLabel: t('sug.toolCost.impact'),
    })
  }

  // 6) 调用最频繁的工具。
  const busiest = [...(tools || [])].sort((a, b) => b.calls - a.calls || b.cost - a.cost)[0]
  if (busiest && busiest.calls >= 50 && busiest.name !== topCostTool?.name) {
    add({
      id: 'top-tool-calls:' + busiest.name,
      kind: 'tool-calls',
      severity: 'low',
      title: t('sug.toolCalls.title', { tool: busiest.name, calls: busiest.calls }),
      detail: t('sug.toolCalls.detail', {
        avg: fmtDurationText(busiest.avgMs, lang),
        errors: busiest.errors,
        rate: pctText(busiest.errorRate),
        cost: fmtMoneyText(busiest.cost),
        share: pctText(busiest.share),
      }),
      methods: [
        copyMethod('tool-calls', 1, 'best', 'sug.toolCalls.m1.title', 'sug.toolCalls.m1.text', { tool: busiest.name }, t('sug.tpl.toolScript', { tool: busiest.name })),
        copyMethod('tool-calls', 2, 'alt', 'sug.toolCalls.m2.title', 'sug.toolCalls.m2.text', { tool: busiest.name }, t('sug.tpl.toolScope', { tool: busiest.name })),
      ],
      impact: busiest.cost,
      impactLabel: t('sug.toolCalls.impact'),
    })
  }

  // 7) 失败率高的工具。
  const errorTools = (tools || [])
    .filter((t2) => t2.calls >= 5 && t2.errors >= 2 && t2.errorRate >= 0.2)
    .sort((a, b) => b.errors - a.errors)
    .slice(0, 2)
  for (const tool of errorTools) {
    add({
      id: 'tool-errors:' + tool.name,
      kind: 'tool-errors',
      severity: tool.errorRate >= 0.4 ? 'medium' : 'low',
      title: t('sug.toolErrors.title', { tool: tool.name, errors: tool.errors, calls: tool.calls, rate: pctText(tool.errorRate) }),
      detail: t('sug.toolErrors.detail', { calls: tool.calls, errors: tool.errors, dur: fmtDurationText(tool.ms, lang) }),
      methods: [
        copyMethod('tool-errors', 1, 'best', 'sug.toolErrors.m1.title', 'sug.toolErrors.m1.text', { tool: tool.name }, t('sug.tpl.toolError', { tool: tool.name })),
        copyMethod('tool-errors', 2, 'alt', 'sug.toolErrors.m2.title', 'sug.toolErrors.m2.text', { tool: tool.name }, t('sug.tpl.toolStop', { tool: tool.name })),
      ],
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
      title: t('sug.retries.title', { n: totals.retries, sessions: retrySessions.length }),
      detail: t('sug.retries.detail', {
        failed: totals.failedAttempts,
        list: join(top.map((s) => t('sug.retries.item', { title: shortTitle(s, 16, lang), n: s.retries }))),
        topTitle: shortTitle(top[0], 16, lang),
        topRetries: top[0].retries,
      }),
      methods: [
        copyMethod('retries', 1, 'best', 'sug.retries.m1.title', 'sug.retries.m1.text', {}, t('sug.tpl.retries')),
        sessionMethod('retries', 2, 'alt', 'sug.retries.m2.title', 'sug.retries.m2.text', top[0].id),
      ],
      sessionId: top[0].id,
    })
  }

  // 9) 通用省钱习惯：怎么和 agent 聊天、布置任务更省 token（有模型调用记录时总是给出）。
  if (num(totals.modelCalls) > 0 && num(totals.totalTokens) > 0) {
    const inputAll = num(totals.inputTokens) + num(totals.cacheReadTokens) + num(totals.cacheWriteTokens)
    const outputTokens = num(totals.outputTokens)
    const ratio = outputTokens > 0 ? inputAll / outputTokens : 0
    const ratioText = outputTokens > 0 ? (ratio >= 10 ? String(Math.round(ratio)) : ratio.toFixed(1)) : '—'
    const cacheShare = inputAll > 0 ? num(totals.cacheReadTokens) / inputAll : 0
    add({
      id: 'chat-habits',
      kind: 'chat-habits',
      severity: 'info',
      title: t('sug.chatHabits.title'),
      detail: t('sug.chatHabits.detail', {
        calls: num(totals.modelCalls),
        input: tok(inputAll),
        output: tok(outputTokens),
        cache: pctText(cacheShare),
        ratio: ratioText,
      }),
      methods: [
        copyMethod('chat-habits', 1, 'best', 'sug.chatHabits.m1.title', 'sug.chatHabits.m1.text', {}, t('sug.tpl.brief')),
        copyMethod('chat-habits', 2, 'alt', 'sug.chatHabits.m2.title', 'sug.chatHabits.m2.text', {}, t('sug.tpl.wrapup')),
        copyMethod('chat-habits', 3, 'alt', 'sug.chatHabits.m3.title', 'sug.chatHabits.m3.text', {}, t('sug.tpl.correct')),
        copyMethod('chat-habits', 4, 'extra', 'sug.chatHabits.m4.title', 'sug.chatHabits.m4.text', {}, t('sug.tpl.newSession')),
      ],
    })
  }

  const order = { high: 0, medium: 1, low: 2, info: 3 }
  out.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9) || (b.impact || 0) - (a.impact || 0))
  return out
}
