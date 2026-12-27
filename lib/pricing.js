/**
 * 单价与费用计算（人民币 CNY，每百万 token）。
 *
 * 口径：
 * - 内置价目表是 DeepSeek 官方参考价，按北京时间分峰谷（周一至周五 9:00–12:00、14:00–18:00 为峰价；
 *   其余时段与周末为谷价；法定节假日默认不自动识别，可在配置文件的 holidays 里列出 YYYY-MM-DD 日期）。
 * - inputTokens 是未命中缓存的输入，cacheReadTokens 是命中缓存的输入，outputTokens 已包含推理 token。
 *   cacheWriteTokens 若存在，按未命中输入计价。totalTokens 只用于展示，不参与计价。
 * - 用户覆盖单价优先于内置价目表；未匹配到任何单价的模型记为“未定价”，只统计 token，不按 0 元计入。
 * - 所有费用都是根据日志 token 与价目表算出的估算值，不是账单；第三方中转的实际扣费可能不同。
 */

export const BUILTIN_LABELS = {
  flash: 'DeepSeek Flash',
  pro: 'DeepSeek Pro',
}

// [谷价, 峰价]，单位：元 / 百万 token。2026-12-15 复核的 DeepSeek 官方价。
export const BUILTIN_PRICES = {
  flash: {
    hit: [0.02, 0.04],
    miss: [1, 2],
    out: [4, 8],
  },
  pro: {
    hit: [0.15, 0.3],
    miss: [4.5, 9.0],
    out: [13.5, 27.0],
  },
}

export function roundMoney(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.round((n + Number.EPSILON) * 1e6) / 1e6
}

function positiveNumber(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** 把 usage 归一化；没有可用 usage（缺失、非对象或各项全为 0）时返回 null。 */
export function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const inputTokens = positiveNumber(raw.inputTokens)
  const cacheReadTokens = positiveNumber(raw.cacheReadTokens)
  const cacheWriteTokens = positiveNumber(raw.cacheWriteTokens)
  const outputTokens = positiveNumber(raw.outputTokens)
  const computed = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens
  const reported = positiveNumber(raw.totalTokens)
  const totalTokens = Math.max(computed, reported)
  // 全是 0 的 usage 等同于没有记录，不能当作“已经用了 0 token”。
  if (computed === 0 && reported === 0) return null
  return { inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens, totalTokens }
}

/** 判断模型是否属于内置 DeepSeek 价目表；返回 'flash' | 'pro' | null。 */
export function classifyBuiltin(model) {
  const m = String(model ?? '').toLowerCase()
  if (!m.includes('deepseek')) return null
  if (/(^|[-_/:])pro($|[-_.:])/.test(m)) return 'pro'
  if (/(^|[-_/:])flash($|[-_.:])/.test(m)) return 'flash'
  return null
}

/**
 * 模型名里是否带独立的 free 词元（如 deepseek-v4.1-flash-free、qiniu/conatus-free）。
 * 只看最后一个 `/` 之后的模型名；free 前后不能紧挨字母或数字（freeway、cofree 不算）。
 */
export function isFreeModelName(model) {
  const m = String(model ?? '').trim()
  if (!m) return false
  const base = m.includes('/') ? m.slice(m.lastIndexOf('/') + 1) : m
  return /(^|[^a-z0-9])free([^a-z0-9]|$)/i.test(base)
}

/** 北京时间（UTC+8）的日期、星期与小时。 */
export function beijingParts(timeMs) {
  const ms = Number(timeMs)
  if (!Number.isFinite(ms)) return null
  const d = new Date(ms + 8 * 3600 * 1000)
  if (Number.isNaN(d.getTime())) return null
  return {
    day: d.toISOString().slice(0, 10),
    dow: d.getUTCDay(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  }
}

export function beijingDay(timeMs) {
  return beijingParts(timeMs)?.day ?? ''
}

/** 是否处于 DeepSeek 官方高峰时段（周末与 holidays 中的日期全天按谷价）。 */
export function isPeakTime(timeMs, holidays = []) {
  const p = beijingParts(timeMs)
  if (!p) return false
  if (p.dow === 0 || p.dow === 6) return false
  if (Array.isArray(holidays) && holidays.includes(p.day)) return false
  return (p.hour >= 9 && p.hour < 12) || (p.hour >= 14 && p.hour < 18)
}

function ratePair(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return [value, value]
  if (Array.isArray(value) && value.length >= 1 && value.length <= 2) {
    const valley = Number(value[0])
    const peak = value.length > 1 ? Number(value[1]) : valley
    if (Number.isFinite(valley) && valley >= 0 && Number.isFinite(peak) && peak >= 0) return [valley, peak]
  }
  return null
}

/** 解析单条覆盖价；支持 "free"、0，或 { hit, miss, out }（每项可为数字或 [谷, 峰]）。无效时返回 null。 */
export function parseOverrideEntry(value) {
  // ref 是免费条目的可选“参考价”：只用来估算省了多少钱，不产生费用。
  const free = (ref = null) => ({ kind: 'free', label: '自定义免费', hit: [0, 0], miss: [0, 0], out: [0, 0], ref })
  if (value === 'free' || value === 0 || value === false) return free()
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const pick = (...keys) => {
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(value, k) && value[k] !== undefined) return { present: true, value: value[k] }
    }
    return { present: false, value: undefined }
  }
  const hitRaw = pick('hit', 'cacheHit', 'cacheRead')
  const missRaw = pick('miss', 'cacheMiss', 'input')
  const outRaw = pick('out', 'output')
  const hasRates = hitRaw.present || missRaw.present || outRaw.present
  if (value.free === true) {
    // 例：{ "free": true, "hit": 0.1, "miss": 1, "out": 4 }；参考价无效时仍然免费，只是不估算节省金额。
    if (!hasRates) return free()
    const hit = hitRaw.present ? ratePair(hitRaw.value) : [0, 0]
    const miss = missRaw.present ? ratePair(missRaw.value) : [0, 0]
    const out = outRaw.present ? ratePair(outRaw.value) : [0, 0]
    return free(hit && miss && out ? { hit, miss, out } : null)
  }
  if (!hasRates) return null
  const hit = hitRaw.present ? ratePair(hitRaw.value) : [0, 0]
  const miss = missRaw.present ? ratePair(missRaw.value) : [0, 0]
  const out = outRaw.present ? ratePair(outRaw.value) : [0, 0]
  if (!hit || !miss || !out) return null
  return { kind: 'override', label: '自定义单价', hit, miss, out }
}

function parsePattern(pattern) {
  const p = String(pattern ?? '').trim()
  if (!p) return null
  if (p === '*') return { type: 'all', priority: 0, provider: null, model: null }
  const slash = p.indexOf('/')
  if (slash === -1) return { type: 'model', priority: 1, provider: null, model: p }
  const provider = p.slice(0, slash)
  const model = p.slice(slash + 1)
  if (provider === '*' && model === '*') return { type: 'all', priority: 0, provider: null, model: null }
  if (provider === '*') return { type: 'model-wildcard', priority: 2, provider: null, model }
  if (model === '*') return { type: 'provider-wildcard', priority: 3, provider, model: null }
  return { type: 'exact', priority: 4, provider, model }
}

function matchEntry(entries, provider, model) {
  const p = String(provider ?? '')
  const m = String(model ?? '')
  for (const entry of entries) {
    const pat = entry.pattern
    if (pat.type === 'exact' && pat.provider === p && pat.model === m) return entry
    if (pat.type === 'provider-wildcard' && pat.provider === p) return entry
    if (pat.type === 'model-wildcard' && pat.model === m) return entry
    if (pat.type === 'model' && pat.model === m) return entry
    if (pat.type === 'all') return entry
  }
  return null
}

/** 解析覆盖价表，返回按优先级排好的条目和警告。 */
export function parseOverrides(raw) {
  const entries = []
  const warnings = []
  if (raw === undefined || raw === null) return { entries, warnings }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push('overrides 应该是一个对象，例如 { "provider/model": "free" }')
    return { entries, warnings }
  }
  for (const [key, value] of Object.entries(raw)) {
    const pattern = parsePattern(key)
    if (!pattern) {
      warnings.push('忽略了空单价键')
      continue
    }
    const price = parseOverrideEntry(value)
    if (!price) {
      warnings.push('覆盖价 "' + key + '" 无效，应为 "free" 或 { hit, miss, out } 对象')
      continue
    }
    entries.push({ key, pattern, price })
  }
  entries.sort((a, b) => b.pattern.priority - a.pattern.priority)
  return { entries, warnings }
}

/**
 * 创建计价器。
 * @param {{ overrides?: Record<string, unknown>, holidays?: string[] }} options
 */
export function createPricer(options = {}) {
  const parsed = parseOverrides(options.overrides)
  const holidays = Array.isArray(options.holidays)
    ? options.holidays.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
    : []
  const entries = parsed.entries
  const signature = JSON.stringify({
    entries: entries.map((e) => [e.key, e.price]),
    holidays,
  })

  function price(provider, model, usage, timeMs) {
    const u = normalizeUsage(usage) ?? { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 0 }
    const peak = isPeakTime(timeMs, holidays)
    const tier = peak ? 1 : 0
    const tierName = peak ? 'peak' : 'valley'
    const entry = matchEntry(entries, provider, model)
    const builtinKind = classifyBuiltin(model)
    const builtinRates = builtinKind ? BUILTIN_PRICES[builtinKind] : null
    const missTokens = u.inputTokens + u.cacheWriteTokens
    const costAt = (rates) => roundMoney((missTokens * rates.miss[tier] + u.cacheReadTokens * rates.hit[tier] + u.outputTokens * rates.out[tier]) / 1e6)

    let rates = null
    let source = 'none'
    let label = ''
    let refRates = null
    if (entry) {
      // 显式覆盖价优先：即使模型名里带 free，只要用户给了单价就按覆盖价计费（"free" 仍免费）。
      rates = entry.price
      source = entry.price.kind === 'free' ? 'free' : 'override'
      label = entry.price.label
      if (source === 'free') refRates = entry.price.ref || builtinRates
    } else if (isFreeModelName(model)) {
      // 模型名里带独立的 free 词元：按免费计，费用 0；有参考价时顺便估算原本要花多少钱。
      source = 'free'
      label = '按名称免费'
      refRates = builtinRates
    } else if (builtinRates) {
      rates = builtinRates
      source = 'builtin'
      label = BUILTIN_LABELS[builtinKind]
    }

    if (source === 'free') {
      const savedKnown = refRates !== null
      return {
        priced: true,
        source,
        label,
        tier: tierName,
        cost: 0,
        missPenalty: 0,
        saved: savedKnown ? costAt(refRates) : 0,
        savedKnown,
        rates: { hit: 0, miss: 0, out: 0 },
        usage: u,
      }
    }

    if (!rates) {
      return { priced: false, source: 'none', label: '', tier: tierName, cost: 0, missPenalty: 0, saved: 0, savedKnown: false, usage: u }
    }

    const hit = rates.hit[tier]
    const miss = rates.miss[tier]
    const out = rates.out[tier]
    const cost = (missTokens * miss + u.cacheReadTokens * hit + u.outputTokens * out) / 1e6
    // 若当前所有未命中输入都能按缓存命中价计费，最多能省下的差价（上界，仅供参考）。
    const missPenalty = (Math.max(0, miss - hit) * missTokens) / 1e6
    return {
      priced: true,
      source,
      label,
      tier: tierName,
      cost: roundMoney(cost),
      missPenalty: roundMoney(missPenalty),
      saved: 0,
      savedKnown: false,
      rates: { hit, miss, out },
      usage: u,
    }
  }

  return { price, entries, warnings: parsed.warnings, holidays, signature }
}

/** 生成给用户看的配置示例片段（用于未定价模型的提示）。 */
export function overrideExample(provider, model) {
  return '"' + provider + '/' + model + '": { "hit": 0.02, "miss": 1, "out": 4 }'
}
