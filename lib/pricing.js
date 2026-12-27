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
  if (/(^|[-_/])pro($|[-_.])/.test(m)) return 'pro'
  if (/(^|[-_/])flash($|[-_.])/.test(m)) return 'flash'
  return null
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
  const free = { kind: 'free', label: '自定义免费', hit: [0, 0], miss: [0, 0], out: [0, 0] }
  if (value === 'free' || value === 0 || value === false) return free
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  if (value.free === true) return free
  const pick = (...keys) => {
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(value, k) && value[k] !== undefined) return { present: true, value: value[k] }
    }
    return { present: false, value: undefined }
  }
  const hitRaw = pick('hit', 'cacheHit', 'cacheRead')
  const missRaw = pick('miss', 'cacheMiss', 'input')
  const outRaw = pick('out', 'output')
  if (!hitRaw.present && !missRaw.present && !outRaw.present) return null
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

    let rates = null
    let source = 'none'
    let label = ''
    if (entry) {
      rates = entry.price
      source = entry.price.kind === 'free' ? 'free' : 'override'
      label = entry.price.label
    } else {
      const kind = classifyBuiltin(model)
      if (kind) {
        rates = BUILTIN_PRICES[kind]
        source = 'builtin'
        label = BUILTIN_LABELS[kind]
      }
    }

    if (!rates) {
      return { priced: false, source: 'none', label: '', tier: tierName, cost: 0, missPenalty: 0, usage: u }
    }

    const hit = rates.hit[tier]
    const miss = rates.miss[tier]
    const out = rates.out[tier]
    const missTokens = u.inputTokens + u.cacheWriteTokens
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
