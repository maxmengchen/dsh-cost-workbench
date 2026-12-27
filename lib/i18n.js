/**
 * 轻量 i18n：语言列表、语言代码归一化、字典加载与 {name} 插值。
 *
 * - 字典放在 lib/locales/<code>.json（扁平键，值是普通字符串，占位符写成 {name}）。
 * - 服务端用它生成本地化的优化建议；客户端通过 /dsh-cost-workbench/api/i18n 获取界面文案。
 * - 某语言缺少的键自动回落到默认语言（简体中文）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LOCALES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'locales')

export const DEFAULT_LANG = 'zh-CN'

/** 支持的语言；顺序即设置页下拉框顺序，native 是各语言自己的写法。 */
export const LANGUAGES = [
  { code: 'zh-CN', native: '简体中文' },
  { code: 'zh-TW', native: '繁體中文' },
  { code: 'en', native: 'English' },
  { code: 'ja', native: '日本語' },
  { code: 'ko', native: '한국어' },
  { code: 'de', native: 'Deutsch' },
  { code: 'fr', native: 'Français' },
  { code: 'es', native: 'Español' },
  { code: 'pt', native: 'Português' },
  { code: 'ru', native: 'Русский' },
]

export const LANG_CODES = LANGUAGES.map((item) => item.code)
const CANONICAL = new Map(LANG_CODES.map((code) => [code.toLowerCase(), code]))

// 常见语言标签（浏览器、系统、DSH 自己用的 zh / en 等）到支持语言的映射。
const ALIASES = {
  zh: 'zh-CN', 'zh-cn': 'zh-CN', 'zh-hans': 'zh-CN', 'zh-hans-cn': 'zh-CN', 'zh-sg': 'zh-CN', 'zh-hans-sg': 'zh-CN',
  'zh-tw': 'zh-TW', 'zh-hant': 'zh-TW', 'zh-hk': 'zh-TW', 'zh-mo': 'zh-TW', 'zh-hant-tw': 'zh-TW', 'zh-hant-hk': 'zh-TW',
  en: 'en', 'en-us': 'en', 'en-gb': 'en', 'en-au': 'en', 'en-ca': 'en',
  ja: 'ja', 'ja-jp': 'ja',
  ko: 'ko', 'ko-kr': 'ko',
  de: 'de', 'de-de': 'de', 'de-at': 'de', 'de-ch': 'de',
  fr: 'fr', 'fr-fr': 'fr', 'fr-ca': 'fr', 'fr-be': 'fr',
  es: 'es', 'es-es': 'es', 'es-mx': 'es', 'es-ar': 'es', 'es-419': 'es',
  pt: 'pt', 'pt-br': 'pt', 'pt-pt': 'pt',
  ru: 'ru', 'ru-ru': 'ru',
}

/**
 * 把任意语言标签归一化成受支持的代码；识别不了时返回 fallback。
 * “zh-Hant” / “zh-TW” / “zh-HK” 归为繁体中文，其余中文归为简体中文。
 */
function resolveLang(input) {
  const raw = String(input ?? '').trim().toLowerCase().replace(/_/g, '-')
  if (!raw) return null
  if (CANONICAL.has(raw)) return CANONICAL.get(raw)
  if (ALIASES[raw]) return ALIASES[raw]
  const parts = raw.split('-')
  // 带扩展子标签的中文（如 zh-Hant-TW-x-private）：有繁体标记或台/港/澳地区即为繁体，其余中文为简体。
  if (parts[0] === 'zh') {
    if (parts.includes('hant') || parts.some((p) => p === 'tw' || p === 'hk' || p === 'mo')) return 'zh-TW'
    return 'zh-CN'
  }
  if (ALIASES[parts[0]]) return ALIASES[parts[0]]
  return null
}

export function normalizeLang(input, fallback = DEFAULT_LANG) {
  return resolveLang(input) || fallback
}

export function isSupportedLang(input) {
  return resolveLang(input) !== null
}

const cache = new Map()

function readDict(code) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, code + '.json'), 'utf8'))
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
  } catch {
    return null
  }
}

/** 取某语言的完整字典（缺的键回落到简体中文）；结果会缓存。 */
export function getMessages(lang) {
  const code = normalizeLang(lang)
  if (cache.has(code)) return cache.get(code)
  const base = readDict(DEFAULT_LANG) || {}
  const own = code === DEFAULT_LANG ? null : readDict(code)
  const merged = own ? { ...base, ...own } : { ...base }
  cache.set(code, merged)
  return merged
}

/** 只导出某语言自己的字典（不合并、不缓存）；文件不存在返回 null。 */
export function readOwnMessages(lang) {
  const code = normalizeLang(lang)
  return readDict(code)
}

/** 供测试使用：清空字典缓存。 */
export function clearLocaleCache() {
  cache.clear()
}

/** 把模板里的 {name} 换成 params.name；没有提供的占位符原样保留。 */
export function format(template, params) {
  const text = String(template ?? '')
  if (!params) return text
  return text.replace(/\{(\w+)\}/g, (whole, name) => (params[name] === undefined || params[name] === null ? whole : String(params[name])))
}

const LIST_SEPARATORS = { 'zh-CN': '、', 'zh-TW': '、', ja: '、' }

export function joinList(items, lang) {
  const sep = LIST_SEPARATORS[normalizeLang(lang)] || ', '
  return (Array.isArray(items) ? items : []).map(String).join(sep)
}

/** 创建一个绑定到某语言的翻译函数 t(key, params)。 */
export function createTranslator(lang) {
  const code = normalizeLang(lang)
  const messages = getMessages(code)
  function t(key, params) {
    const template = messages[key]
    if (typeof template !== 'string') return key
    return format(template, params)
  }
  t.lang = code
  return t
}

/** 紧凑 token 文本：中文用“万 / 亿”，其他语言用 K / M / B；用于优化建议等由服务端拼出的文字。 */
export function formatTokensText(n, lang) {
  const v = Number(n) || 0
  const code = normalizeLang(lang)
  if (code === 'zh-CN' || code === 'zh-TW' || code === 'ja') {
    const yi = code === 'zh-TW' ? '億' : code === 'ja' ? '億' : '亿'
    if (v >= 1e8) return (v / 1e8).toFixed(2) + ' ' + yi
    if (v >= 1e4) return (v / 1e4).toFixed(1) + ' 万'
    return String(Math.round(v))
  }
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B'
  if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M'
  if (v >= 1e4) return (v / 1e3).toFixed(1) + 'K'
  return String(Math.round(v))
}
