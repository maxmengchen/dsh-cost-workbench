import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILTIN_PRICES,
  beijingDay,
  beijingParts,
  classifyBuiltin,
  createPricer,
  isFreeModelName,
  isPeakTime,
  normalizeUsage,
  overrideExample,
  parseOverrideEntry,
  parseOverrides,
  roundMoney,
} from '../lib/pricing.js'

// 北京时间换算：UTC = 北京时间 - 8 小时。
const PEAK_MON_10 = Date.UTC(2026, 11, 28, 2, 0, 0) // 2026-12-28 周一 10:00 北京
const VALLEY_MON_20 = Date.UTC(2026, 11, 28, 12, 0, 0) // 2026-12-28 周一 20:00 北京
const PEAK_SAT_10 = Date.UTC(2026, 11, 26, 2, 0, 0) // 2026-12-26 周六 10:00 北京

const BIG_USAGE = { inputTokens: 1_000_000, cacheReadTokens: 2_000_000, cacheWriteTokens: 100_000, outputTokens: 500_000 }
// 未命中输入 1.1M、命中 2M、输出 0.5M。

test('normalizeUsage：缺失、非对象、全 0 都返回 null', () => {
  assert.equal(normalizeUsage(null), null)
  assert.equal(normalizeUsage(undefined), null)
  assert.equal(normalizeUsage('1'), null)
  assert.equal(normalizeUsage({}), null)
  assert.equal(normalizeUsage({ inputTokens: 0, outputTokens: 0, totalTokens: 0 }), null)
})

test('normalizeUsage：负值与非数字按 0，totalTokens 取较大值', () => {
  const u = normalizeUsage({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 'x', cacheWriteTokens: -3 })
  assert.deepEqual(u, { inputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 5, totalTokens: 15 })
  assert.equal(normalizeUsage({ inputTokens: 10, totalTokens: 99 }).totalTokens, 99)
  assert.equal(normalizeUsage({ inputTokens: 10, totalTokens: 3 }).totalTokens, 10)
  assert.deepEqual(normalizeUsage({ totalTokens: 7 }), { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 7 })
})

test('classifyBuiltin：只按模型名里的 deepseek + flash/pro 判断', () => {
  assert.equal(classifyBuiltin('deepseek-v4.1-flash'), 'flash')
  assert.equal(classifyBuiltin('deepseek-v4.1-flash-free'), 'flash')
  assert.equal(classifyBuiltin('DeepSeek-Flash'), 'flash')
  assert.equal(classifyBuiltin('deepseek/deepseek-flash'), 'flash')
  assert.equal(classifyBuiltin('deepseek-pro'), 'pro')
  assert.equal(classifyBuiltin('deepseek-v4.1-Pro'), 'pro')
  assert.equal(classifyBuiltin('deepseek-flash-pro'), 'pro')
  // OpenRouter 风格的 ":free" 后缀也算边界，能命中内置参考价
  assert.equal(classifyBuiltin('deepseek-v4.1-flash:free'), 'flash')
  assert.equal(classifyBuiltin('deepseek/deepseek-v4.1-pro:free'), 'pro')
  assert.equal(classifyBuiltin('deepseek-v4.1-flash:ref'), 'flash')
  assert.equal(classifyBuiltin('deepseek-reasoner'), null)
  assert.equal(classifyBuiltin('deepseek-chat'), null)
  assert.equal(classifyBuiltin('my-deepseek-proxy'), null)
  assert.equal(classifyBuiltin('claude-3-pro'), null)
  assert.equal(classifyBuiltin('gpt-4o'), null)
  assert.equal(classifyBuiltin(''), null)
  assert.equal(classifyBuiltin(null), null)
  assert.equal(classifyBuiltin(undefined), null)
})

test('北京时间拆分与峰谷判断', () => {
  assert.equal(beijingDay(Date.UTC(2026, 11, 27, 16, 30, 0)), '2026-12-28')
  assert.equal(beijingDay(Date.UTC(2026, 11, 27, 15, 59, 0)), '2026-12-27')
  const p = beijingParts(PEAK_MON_10)
  assert.deepEqual(p, { day: '2026-12-28', dow: 1, hour: 10, minute: 0 })
  assert.equal(beijingParts('nope'), null)
})

test('isPeakTime：工作日 9–12、14–18 点为峰价，边界与周末除外', () => {
  const at = (h, m = 0) => Date.UTC(2026, 11, 28, h - 8, m, 0) // 12-28 周一
  assert.equal(isPeakTime(at(8, 59)), false)
  assert.equal(isPeakTime(at(9)), true)
  assert.equal(isPeakTime(at(11, 59)), true)
  assert.equal(isPeakTime(at(12)), false)
  assert.equal(isPeakTime(at(13, 30)), false)
  assert.equal(isPeakTime(at(14)), true)
  assert.equal(isPeakTime(at(17, 59)), true)
  assert.equal(isPeakTime(at(18)), false)
  assert.equal(isPeakTime(PEAK_SAT_10), false) // 周六
  assert.equal(isPeakTime(Date.UTC(2026, 11, 27, 2, 0, 0)), false) // 周日 10:00
  assert.equal(isPeakTime(PEAK_MON_10, ['2026-12-28']), false) // 列在 holidays 里的工作日全天谷价
  assert.equal(isPeakTime(PEAK_MON_10, ['2026-12-29']), true)
  assert.equal(isPeakTime('bad'), false)
})

test('parseOverrideEntry：free / 0 / false 与 {hit,miss,out}', () => {
  for (const v of ['free', 0, false, { free: true }]) {
    const p = parseOverrideEntry(v)
    assert.equal(p.kind, 'free')
    assert.deepEqual([p.hit, p.miss, p.out], [[0, 0], [0, 0], [0, 0]])
    assert.equal(p.ref, null)
  }
  // free 条目可附带参考价 ref（只用于估算节省金额）
  const withRef = parseOverrideEntry({ free: true, hit: 0.1, miss: [1, 2], out: 4 })
  assert.equal(withRef.kind, 'free')
  assert.deepEqual(withRef.ref, { hit: [0.1, 0.1], miss: [1, 2], out: [4, 4] })
  assert.equal(parseOverrideEntry({ free: true, hit: 'x', miss: 1, out: 2 }).ref, null)
  assert.equal(parseOverrideEntry({ free: true, hit: [1, 2, 3] }).ref, null)
  const partialRef = parseOverrideEntry({ free: true, out: 8 })
  assert.deepEqual(partialRef.ref, { hit: [0, 0], miss: [0, 0], out: [8, 8] })
  const full = parseOverrideEntry({ hit: 0.02, miss: 1, out: 4 })
  assert.deepEqual(full, { kind: 'override', label: '自定义单价', hit: [0.02, 0.02], miss: [1, 1], out: [4, 4] })
  const aliases = parseOverrideEntry({ cacheHit: [0.5, 1], input: [5, 10] })
  assert.deepEqual([aliases.hit, aliases.miss, aliases.out], [[0.5, 1], [5, 10], [0, 0]])
  const single = parseOverrideEntry({ out: [8] })
  assert.deepEqual(single.out, [8, 8])
  assert.equal(single.hit[0], 0)
  assert.equal(parseOverrideEntry({}), null)
  assert.equal(parseOverrideEntry({ hit: -1 }), null)
  assert.equal(parseOverrideEntry({ hit: [1, 2, 3] }), null)
  assert.equal(parseOverrideEntry({ miss: ['a'] }), null)
  assert.equal(parseOverrideEntry('1'), null)
  assert.equal(parseOverrideEntry(null), null)
  assert.equal(parseOverrideEntry([1, 2]), null)
  assert.equal(parseOverrideEntry(5), null)
})

test('parseOverrides：按精确 > provider/* > */model > 仅 model > * 排序，并报告无效条目', () => {
  const { entries, warnings } = parseOverrides({
    '*': 'free',
    'deepseek-v4.1-flash': { hit: 0.01, miss: 0.5, out: 2 },
    '*/deepseek-v4.1-flash': { hit: 0.03, miss: 1.5, out: 5 },
    'deepseek/*': { hit: 0.04, miss: 2, out: 6 },
    'deepseek/deepseek-v4.1-flash': { hit: 0.05, miss: 3, out: 7 },
    '*/deepseek-v4.1-flash ': { hit: 0.06, miss: 4, out: 8 },
    '   ': 'free',
    'broken': { nope: 1 },
  })
  assert.deepEqual(entries.map((e) => e.key), [
    'deepseek/deepseek-v4.1-flash',
    'deepseek/*',
    '*/deepseek-v4.1-flash',
    '*/deepseek-v4.1-flash ',
    'deepseek-v4.1-flash',
    '*',
  ])
  assert.equal(entries[0].pattern.priority, 4)
  assert.equal(entries[entries.length - 1].pattern.type, 'all')
  assert.equal(warnings.length, 2)
  assert.match(warnings.join('|'), /空单价键/)
  assert.match(warnings.join('|'), /broken/)
  assert.deepEqual(parseOverrides(null), { entries: [], warnings: [] })
  assert.equal(parseOverrides([1]).warnings.length, 1)
  assert.deepEqual(parseOverrides({ '*/*': 'free' }).entries[0].pattern.type, 'all')
})

test('createPricer：内置 Flash 谷价 / 峰价与 missPenalty', () => {
  const pricer = createPricer({})
  const valley = pricer.price('deepseek', 'deepseek-v4.1-flash', BIG_USAGE, VALLEY_MON_20)
  // 1.1M × 1 + 2M × 0.02 + 0.5M × 4 = 1.1 + 0.04 + 2
  assert.equal(valley.cost, 3.14)
  assert.equal(valley.missPenalty, 1.078) // (1 - 0.02) × 1.1M
  assert.equal(valley.source, 'builtin')
  assert.equal(valley.tier, 'valley')
  assert.equal(valley.priced, true)
  assert.deepEqual(valley.rates, { hit: 0.02, miss: 1, out: 4 })

  const peak = pricer.price('a100million', 'deepseek-v4.1-flash-1017', BIG_USAGE, PEAK_MON_10)
  assert.equal(peak.cost, 6.28)
  assert.equal(peak.missPenalty, 2.156)
  assert.equal(peak.tier, 'peak')

  const pro = pricer.price('deepseek', 'deepseek-v4.1-pro', BIG_USAGE, VALLEY_MON_20)
  assert.equal(pro.cost, roundMoney(1.1 * 4.5 + 2 * 0.15 + 0.5 * 13.5))
  assert.equal(pro.label, 'DeepSeek Pro')
  assert.deepEqual(BUILTIN_PRICES.flash.hit, [0.02, 0.04])
})

test('createPricer：未知模型未定价，cost 为 0 但 priced=false', () => {
  const pricer = createPricer({})
  const r = pricer.price('acme', 'mystery-1', BIG_USAGE, VALLEY_MON_20)
  assert.equal(r.priced, false)
  assert.equal(r.source, 'none')
  assert.equal(r.cost, 0)
  assert.equal(r.missPenalty, 0)
  assert.equal(r.label, '')
  // 没有 usage 也不会炸
  assert.equal(pricer.price('acme', 'mystery-1', null, VALLEY_MON_20).cost, 0)
  assert.equal(pricer.price('deepseek', 'deepseek-v4.1-flash', null, VALLEY_MON_20).cost, 0)
})

test('createPricer：覆盖价优先级、免费与峰谷数组', () => {
  const pricer = createPricer({
    overrides: {
      '*': { hit: 1, miss: 10, out: 20 },
      'deepseek-v4.1-flash': { hit: [1, 2], miss: [10, 20], out: [30, 40] },
      'deepseek/*': 'free',
      'acme/deepseek-v4.1-flash': { hit: 0, miss: 100, out: 200 },
      'other/*': { free: true },
    },
  })
  // 精确匹配优先于 deepseek/* 的 free
  const exact = pricer.price('acme', 'deepseek-v4.1-flash', BIG_USAGE, VALLEY_MON_20)
  assert.equal(exact.source, 'override')
  assert.equal(exact.cost, roundMoney(1.1 * 100 + 0 + 0.5 * 200))
  // provider/* 优先于 */model 和仅 model
  const free = pricer.price('deepseek', 'deepseek-v4.1-flash', BIG_USAGE, PEAK_MON_10)
  assert.equal(free.source, 'free')
  assert.equal(free.priced, true)
  assert.equal(free.cost, 0)
  assert.equal(free.missPenalty, 0)
  assert.equal(free.label, '自定义免费')
  // 仅 model 的峰谷数组
  const modelOnly = pricer.price('someone', 'deepseek-v4.1-flash', BIG_USAGE, PEAK_MON_10)
  assert.equal(modelOnly.source, 'override')
  assert.equal(modelOnly.cost, roundMoney(1.1 * 20 + 2 * 2 + 0.5 * 40))
  assert.deepEqual(modelOnly.rates, { hit: 2, miss: 20, out: 40 })
  const modelOnlyValley = pricer.price('someone', 'deepseek-v4.1-flash', BIG_USAGE, VALLEY_MON_20)
  assert.equal(modelOnlyValley.cost, roundMoney(1.1 * 10 + 2 * 1 + 0.5 * 30))
  // 都不匹配时落到 *
  const wildcard = pricer.price('random', 'whatever', BIG_USAGE, VALLEY_MON_20)
  assert.equal(wildcard.source, 'override')
  assert.equal(wildcard.cost, roundMoney(1.1 * 10 + 2 * 1 + 0.5 * 20))
  // 其他 provider 的免费通配
  assert.equal(pricer.price('other', 'x', BIG_USAGE, VALLEY_MON_20).cost, 0)
})

test('createPricer：holidays 生效，非法日期被忽略，signature 随配置变化', () => {
  const holidays = ['2026-12-28', 'not-a-date', 20261228]
  const a = createPricer({ holidays })
  assert.deepEqual(a.holidays, ['2026-12-28'])
  const r = a.price('deepseek', 'deepseek-v4.1-flash', BIG_USAGE, PEAK_MON_10)
  assert.equal(r.tier, 'valley')
  assert.equal(r.cost, 3.14)

  const b = createPricer({ holidays: [] })
  const r2 = b.price('deepseek', 'deepseek-v4.1-flash', BIG_USAGE, PEAK_MON_10)
  assert.equal(r2.tier, 'peak')
  assert.equal(r2.cost, 6.28)

  assert.notEqual(a.signature, b.signature)
  assert.equal(a.signature, createPricer({ holidays }).signature)
  const c = createPricer({ overrides: { 'deepseek/*': 'free' } })
  assert.equal(c.entries.length, 1)
  assert.notEqual(c.signature, b.signature)
})

test('createPricer：无效覆盖价进入 warnings 且不生效', () => {
  const pricer = createPricer({ overrides: { 'deepseek/*': 'oops' } })
  assert.equal(pricer.entries.length, 0)
  assert.equal(pricer.warnings.length, 1)
  assert.equal(pricer.price('deepseek', 'deepseek-v4.1-flash', BIG_USAGE, VALLEY_MON_20).source, 'builtin')
})

test('roundMoney 与 overrideExample', () => {
  assert.equal(roundMoney(0.1 + 0.2), 0.3)
  assert.equal(roundMoney(1.0000004), 1)
  assert.equal(roundMoney(Number.NaN), 0)
  assert.equal(roundMoney(-2.3456789), -2.345679)
  assert.equal(roundMoney('abc'), 0)
  assert.equal(overrideExample('a100million', 'deepseek-v4.1-flash-free'), '"a100million/deepseek-v4.1-flash-free": { "hit": 0.02, "miss": 1, "out": 4 }')
})

test('isFreeModelName：只认模型名（最后一个 / 之后）里独立的 free 词元', () => {
  for (const m of ['deepseek-v4.1-flash-free', 'qiniu/conatus-free', 'conatus-free', 'FREE', 'free-model', 'deepseek/foo_free', 'x/free', 'a/nemotron-free-v2']) {
    assert.equal(isFreeModelName(m), true, String(m))
  }
  for (const m of ['', '   ', null, undefined, 'deepseek-v4.1-flash', 'freeway-1', 'cofree', 'free2', '2free', 'free-provider/deepseek-v4.1-flash', 'a/free/foo']) {
    assert.equal(isFreeModelName(m), false, String(m))
  }
})

test('createPricer：模型名带独立 free 自动免费，并按内置参考价估算节省', () => {
  const pricer = createPricer({})
  // 峰价：未命中 1.1M × 2 + 命中 2M × 0.04 + 输出 0.5M × 8 = 6.28（原本按内置 Flash 价要花的钱）
  const peak = pricer.price('a100million', 'deepseek-v4.1-flash-free', BIG_USAGE, PEAK_MON_10)
  assert.equal(peak.priced, true)
  assert.equal(peak.source, 'free')
  assert.equal(peak.label, '按名称免费')
  assert.equal(peak.cost, 0)
  assert.equal(peak.missPenalty, 0)
  assert.equal(peak.savedKnown, true)
  assert.equal(peak.saved, 6.28)
  assert.equal(peak.tier, 'peak')
  assert.deepEqual(peak.rates, { hit: 0, miss: 0, out: 0 })
  // 谷价：未命中 1.1M × 1 + 命中 2M × 0.02 + 输出 0.5M × 4 = 3.14
  const valley = pricer.price('a100million', 'deepseek-v4.1-flash-free', BIG_USAGE, VALLEY_MON_20)
  assert.equal(valley.cost, 0)
  assert.equal(valley.savedKnown, true)
  assert.equal(valley.saved, 3.14)
  assert.equal(valley.tier, 'valley')
  // Pro 参考价
  const pro = pricer.price('x', 'deepseek-v4-pro-free', BIG_USAGE, PEAK_MON_10)
  assert.equal(pro.source, 'free')
  assert.equal(pro.savedKnown, true)
  assert.equal(pro.saved, roundMoney(1.1 * BUILTIN_PRICES.pro.miss[1] + 2 * BUILTIN_PRICES.pro.hit[1] + 0.5 * BUILTIN_PRICES.pro.out[1]))
  // OpenRouter 风格的 ":free" 后缀：同样自动免费，并按内置 Flash 参考价估算
  const colon = pricer.price('openrouter', 'deepseek/deepseek-v4.1-flash:free', BIG_USAGE, PEAK_MON_10)
  assert.equal(colon.source, 'free')
  assert.equal(colon.cost, 0)
  assert.equal(colon.savedKnown, true)
  assert.equal(colon.saved, 6.28)
  // 没有内置参考价的模型：免费，但无法估算节省
  const unknown = pricer.price('nianqian1b', 'qiniu/conatus-free', BIG_USAGE, PEAK_MON_10)
  assert.equal(unknown.priced, true)
  assert.equal(unknown.source, 'free')
  assert.equal(unknown.cost, 0)
  assert.equal(unknown.saved, 0)
  assert.equal(unknown.savedKnown, false)
  // 只是包含 free 字样（freeway / cofree）或 free 出现在渠道名里：不自动免费
  assert.equal(pricer.price('x', 'deepseek-flash-freeway', BIG_USAGE, PEAK_MON_10).source, 'builtin')
  assert.equal(pricer.price('x', 'free-provider/deepseek-v4.1-flash', BIG_USAGE, PEAK_MON_10).source, 'builtin')
  assert.equal(pricer.price('x', 'cofree-1', BIG_USAGE, PEAK_MON_10).source, 'none')
  // 非免费模型：saved 恒为 0
  const paid = pricer.price('deepseek', 'deepseek-v4.1-flash', BIG_USAGE, VALLEY_MON_20)
  assert.equal(paid.source, 'builtin')
  assert.equal(paid.saved, 0)
  assert.equal(paid.savedKnown, false)
})

test('createPricer：覆盖价优先于按名称免费，free 条目可带参考价 ref', () => {
  const pricer = createPricer({
    overrides: {
      'paid/*': { hit: 0.1, miss: 1, out: 4 },
      'ref/*': { free: true, hit: [0.1, 0.2], miss: [1, 2], out: [4, 8] },
      'badref/*': { free: true, hit: -1 },
      'plain/*': 'free',
    },
  })
  // 显式单价优先：名字里带 free 也照常计费，不估算节省
  const paid = pricer.price('paid', 'deepseek-v4.1-flash-free', BIG_USAGE, PEAK_MON_10)
  assert.equal(paid.source, 'override')
  assert.equal(paid.cost, roundMoney(1.1 * 1 + 2 * 0.1 + 0.5 * 4))
  assert.equal(paid.saved, 0)
  assert.equal(paid.savedKnown, false)
  // free + ref：免费，节省按 ref 的峰谷价估算（不看内置价）
  const refValley = pricer.price('ref', 'mystery-free', BIG_USAGE, VALLEY_MON_20)
  assert.equal(refValley.source, 'free')
  assert.equal(refValley.cost, 0)
  assert.equal(refValley.savedKnown, true)
  assert.equal(refValley.saved, roundMoney(1.1 * 1 + 2 * 0.1 + 0.5 * 4))
  const refPeak = pricer.price('ref', 'mystery-free', BIG_USAGE, PEAK_MON_10)
  assert.equal(refPeak.saved, roundMoney(1.1 * 2 + 2 * 0.2 + 0.5 * 8))
  // ref 无效：仍然免费，只是不估算
  const badRef = pricer.price('badref', 'mystery-free', BIG_USAGE, PEAK_MON_10)
  assert.equal(badRef.source, 'free')
  assert.equal(badRef.cost, 0)
  assert.equal(badRef.saved, 0)
  assert.equal(badRef.savedKnown, false)
  // 显式 free 且名字带内置参考价（flash）：按内置价估算
  const plain = pricer.price('plain', 'deepseek-v4.1-flash-free', BIG_USAGE, PEAK_MON_10)
  assert.equal(plain.source, 'free')
  assert.equal(plain.savedKnown, true)
  assert.equal(plain.saved, 6.28)
  // 显式 free 且没有参考价
  const plainNoRef = pricer.price('plain', 'no-price-free', BIG_USAGE, PEAK_MON_10)
  assert.equal(plainNoRef.source, 'free')
  assert.equal(plainNoRef.cost, 0)
  assert.equal(plainNoRef.savedKnown, false)
})
