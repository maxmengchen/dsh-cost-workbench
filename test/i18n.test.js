import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  DEFAULT_LANG,
  LANGUAGES,
  LANG_CODES,
  normalizeLang,
  isSupportedLang,
  getMessages,
  readOwnMessages,
  clearLocaleCache,
  format,
  createTranslator,
  formatTokensText,
  joinList,
} from '../lib/i18n.js'

const LOCALES_DIR = new URL('../lib/locales/', import.meta.url)
const readLocale = (code) => JSON.parse(fs.readFileSync(new URL(code + '.json', LOCALES_DIR), 'utf8'))
const placeholders = (text) => [...new Set(String(text).match(/\{[a-zA-Z0-9_]+\}/g) || [])].sort().join(',')

/** 从 client.js 里取出 LANGS / NAV_NAMES（不执行整个客户端，只解析这两段字面量）。 */
function clientConstants() {
  const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const langsBlock = client.match(/const LANGS = (\[[\s\S]*?\n    \])/)
  const navBlock = client.match(/const NAV_NAMES = (\{[\s\S]*?\n    \})/)
  assert.ok(langsBlock, 'client.js 应定义 LANGS')
  assert.ok(navBlock, 'client.js 应定义 NAV_NAMES')
  // 只含字面量，用 Function 求值安全
  return {
    client,
    langs: new Function('return (' + langsBlock[1] + ')')(),
    navNames: new Function('return (' + navBlock[1] + ')')(),
  }
}

test('语言列表：服务端与客户端一致，覆盖 10 种主流语言', () => {
  assert.equal(DEFAULT_LANG, 'zh-CN')
  assert.deepEqual(LANG_CODES, ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'pt', 'ru'])
  const { langs } = clientConstants()
  assert.deepEqual(langs.map((l) => l.code), LANG_CODES)
  assert.deepEqual(langs.map((l) => l.native), LANGUAGES.map((l) => l.native))
})

test('语言字典：每种语言键完整、值非空、占位符与简体中文一致、侧栏名称与客户端一致', () => {
  const base = readLocale('zh-CN')
  const baseKeys = Object.keys(base)
  assert.equal(baseKeys.length, 363)
  const { navNames } = clientConstants()
  const files = fs.readdirSync(LOCALES_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort()
  assert.deepEqual(files, [...LANG_CODES].sort(), 'lib/locales 下的字典文件应与支持的语言一一对应')

  for (const code of LANG_CODES) {
    const dict = readLocale(code)
    assert.deepEqual(Object.keys(dict), baseKeys, code + ' 的键应与 zh-CN 完全一致（含顺序）')
    for (const key of baseKeys) {
      assert.equal(typeof dict[key], 'string', code + ' 的 ' + key + ' 应为字符串')
      assert.ok(dict[key].trim().length > 0, code + ' 的 ' + key + ' 不应为空')
      assert.equal(placeholders(dict[key]), placeholders(base[key]), code + ' 的 ' + key + ' 占位符应与 zh-CN 一致')
    }
    assert.equal(dict['app.nav'], navNames[code], code + ' 的 app.nav 应与 client.js 的 NAV_NAMES 一致')
    assert.equal(navNames[code], baseKeys.includes('app.nav') ? dict['app.nav'] : '')
  }
  // 除占位符外，译文不应整段照抄简体中文；以下条目在繁体/日文中写法本就相同
  const SAME_OK = { 'zh-TW': ['detail.updated', 'sug.concentration.others'], ja: ['detail.updated'] }
  const copied = []
  for (const code of LANG_CODES) {
    if (code === 'zh-CN') continue
    const dict = readLocale(code)
    for (const key of baseKeys) {
      if ((SAME_OK[code] || []).includes(key)) continue
      if (dict[key] === base[key] && base[key].length > 6) copied.push(code + ':' + key)
    }
  }
  assert.deepEqual(copied, [], '以下条目未翻译：' + copied.join(', '))
})

test('normalizeLang / isSupportedLang：常见语言标签归一化与别名', () => {
  const cases = [
    ['zh-CN', 'zh-CN'], ['zh_CN', 'zh-CN'], ['zh', 'zh-CN'], ['zh-Hans', 'zh-CN'], ['zh-SG', 'zh-CN'],
    ['zh-TW', 'zh-TW'], ['zh-Hant', 'zh-TW'], ['zh-HK', 'zh-TW'], ['zh-MO', 'zh-TW'], ['zh-Hant-HK', 'zh-TW'],
    ['en', 'en'], ['en-US', 'en'], ['EN-gb', 'en'], ['en-AU', 'en'],
    ['ja', 'ja'], ['ja-JP', 'ja'], ['ko-KR', 'ko'], ['de-DE', 'de'], ['de-AT', 'de'],
    ['fr-FR', 'fr'], ['fr-CA', 'fr'], ['es-ES', 'es'], ['es-419', 'es'], ['es-MX', 'es'],
    ['pt', 'pt'], ['pt-BR', 'pt'], ['pt-PT', 'pt'], ['ru-RU', 'ru'],
  ]
  for (const [input, expected] of cases) {
    assert.equal(normalizeLang(input), expected, input)
    assert.equal(isSupportedLang(input), true, input)
  }
  // 不支持或空值回落到默认语言（或调用方给的 fallback）
  for (const input of ['', null, undefined, 'xx', 'xx-YY', 'tlh', '  ']) {
    assert.equal(normalizeLang(input), 'zh-CN', String(input))
    assert.equal(normalizeLang(input, 'en'), 'en', String(input))
    assert.equal(isSupportedLang(input), false, String(input))
  }
  // 形如 en-US-x-private 的扩展标签按主语言归类
  assert.equal(normalizeLang('en-US-x-twain'), 'en')
  assert.equal(normalizeLang('zh-Hant-TW-x-private'), 'zh-TW')
})

test('getMessages / readOwnMessages：按语言取字典并缓存', () => {
  clearLocaleCache()
  const en = getMessages('en')
  assert.equal(en['app.nav'], 'Cost Workbench')
  assert.equal(getMessages('en-US'), en, '同一语言的不同标签应共享缓存')
  assert.equal(getMessages('en')['app.nav'], en['app.nav'])
  assert.equal(getMessages('de')['app.nav'], 'Kosten-Workbench')
  assert.equal(getMessages('ru')['app.nav'], 'Мастерская расходов')
  assert.equal(getMessages('unknown-lang')['app.nav'], '费用工作台')
  assert.equal(getMessages('fr')['set.save'], readOwnMessages('fr')['set.save'])
  assert.equal(Object.keys(readOwnMessages('pt')).length, 363)
  // 同一语言重复读取返回同一个缓存对象；清空缓存后重新读取得到同样的内容
  const ja = getMessages('ja')
  assert.equal(getMessages('ja'), ja)
  clearLocaleCache()
  assert.notEqual(getMessages('ja'), ja)
  assert.equal(getMessages('ja')['app.nav'], 'コストワークベンチ')
})

test('format：插值、缺参保留、空值处理', () => {
  assert.equal(format('Hello {name}, {n} items', { name: 'Ada', n: 3 }), 'Hello Ada, 3 items')
  assert.equal(format('{a} + {b}', { a: 1 }), '1 + {b}')
  assert.equal(format('{a}', { a: null }), '{a}')
  assert.equal(format('{a}', { a: 0 }), '0')
  assert.equal(format('{a}', { a: '' }), '')
  assert.equal(format('no placeholders'), 'no placeholders')
  assert.equal(format('{a}', null), '{a}')
  assert.equal(format(undefined, { a: 1 }), '')
  // 占位符按首次出现替换，不递归展开
  assert.equal(format('{a}', { a: '{b}', b: 'x' }), '{b}')
  // 多语言实测：设置页文案能正确插值
  assert.equal(format(readLocale('ja')['set.current'], { lang: '日本語', refresh: '30 秒', ttl: '30 秒' }).includes('日本語'), true)
})

test('createTranslator：绑定语言、插值、缺键回落键名', () => {
  const en = createTranslator('en')
  assert.equal(en.lang, 'en')
  assert.equal(en('sug.unpriced.sep'), '; ')
  assert.equal(en('sug.unpriced.item', { model: 'm', tokens: '1.0M', calls: 3 }), 'm (1.0M tokens, 3 calls)')
  assert.equal(en('sug.concentration.impact', { n: 3 }), 'Cost of 3 sessions')
  assert.equal(en('no.such.key'), 'no.such.key')
  const zh = createTranslator('zh-CN')
  assert.equal(zh('sug.unpriced.item', { model: 'm', tokens: '1.0万', calls: 3 }), 'm（1.0万 token，3 次调用）')
  const ru = createTranslator('ru-RU')
  assert.equal(ru.lang, 'ru')
  assert.equal(ru('set.saved'), readLocale('ru')['set.saved'])
  assert.equal(createTranslator('xx')['app.nav'], undefined, '未知语言回落到 zh-CN 翻译函数')
  assert.equal(createTranslator('xx')('app.nav'), '费用工作台')
  // 所有语言的翻译函数对同一组参数都能完整插值，不残留 {...}
  for (const code of LANG_CODES) {
    const t = createTranslator(code)
    const text = t('sug.retries.title', { n: 2, sessions: 1 })
    assert.equal(/\{\w+\}/.test(text), false, code + ': ' + text)
    assert.ok(text.includes('2') && text.includes('1'), code + ': ' + text)
    const cur = t('set.current', { lang: code, refresh: '1', ttl: '2' })
    assert.equal(/\{\w+\}/.test(cur), false, code + ': ' + cur)
  }
})

test('formatTokensText / joinList：按语言选用单位与分隔符', () => {
  // 非中日语言：不足 1 万原样显示，之后用 K / M / B
  assert.equal(formatTokensText(1500, 'en'), '1500')
  assert.equal(formatTokensText(9999, 'en'), '9999')
  assert.equal(formatTokensText(15000, 'en'), '15.0K')
  assert.equal(formatTokensText(2_000_000, 'en'), '2.0M')
  assert.equal(formatTokensText(1_500_000_000, 'en'), '1.50B')
  assert.equal(formatTokensText(1_500_000_000, 'de'), '1.50B')
  assert.equal(formatTokensText(15000, 'ko'), '15.0K')
  assert.equal(formatTokensText(0, 'en'), '0')
  assert.equal(formatTokensText('abc', 'en'), '0')
  // 中日语言：用“万 / 亿（億）”
  assert.equal(formatTokensText(9999, 'zh-CN'), '9999')
  assert.equal(formatTokensText(15000, 'zh-CN'), '1.5 万')
  assert.equal(formatTokensText(2_500_000, 'zh-CN'), '250.0 万')
  assert.equal(formatTokensText(2e8, 'zh-CN'), '2.00 亿')
  assert.equal(formatTokensText(2e8, 'zh-TW'), '2.00 億')
  assert.equal(formatTokensText(2e8, 'ja'), '2.00 億')
  assert.equal(formatTokensText(15000, 'ja'), '1.5 万')
  assert.equal(formatTokensText(15000, 'zh-TW'), '1.5 万')

  assert.equal(joinList(['a', 'b', 'c'], 'zh-CN'), 'a、b、c')
  assert.equal(joinList(['a', 'b'], 'zh-TW'), 'a、b')
  assert.equal(joinList(['a', 'b'], 'ja'), 'a、b')
  for (const code of ['en', 'ko', 'de', 'fr', 'es', 'pt', 'ru']) {
    assert.equal(joinList(['a', 'b', 'c'], code), 'a, b, c', code)
  }
  assert.equal(joinList([], 'en'), '')
  assert.equal(joinList(null, 'zh-CN'), '')
  assert.equal(joinList([1, 2], 'en'), '1, 2')
})
