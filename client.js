/* global window, fetch, document, navigator */
/**
 * 费用工作台（dsh-cost-workbench）客户端：侧栏入口 + 主面板。
 * 通过 window.__ModuleLoader__.load 注册，不依赖构建步骤；所有界面用 React.createElement 生成。
 * 数据来自同源宿主路由 /dsh-cost-workbench/api/*；界面文案来自 /dsh-cost-workbench/api/i18n?lang=<code>。
 */
window.__ModuleLoader__.load({
  id: 'dsh-cost-workbench',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useCallback, useRef, useContext, createContext } = React

    const NS = 'dsh-cost-workbench'
    const API = '/dsh-cost-workbench'
    const VERSION = '0.3.6'

    // 支持的语言（与 lib/i18n.js 的 LANGUAGES 保持一致）与各语言下侧栏入口的名称（与字典里的 app.nav 一致）。
    const LANGS = [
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
    const NAV_NAMES = {
      'zh-CN': '费用工作台', 'zh-TW': '費用工作台', en: 'Cost Workbench', ja: 'コストワークベンチ', ko: '비용 워크벤치',
      de: 'Kosten-Workbench', fr: 'Workbench des coûts', es: 'Workbench de costes', pt: 'Workbench de custos', ru: 'Мастерская расходов',
    }

    // ---------- 国际化运行时 ----------

    const dictCache = new Map()
    const i18n = {
      lang: 'zh-CN',
      messages: null,
      set(code, messages) {
        i18n.lang = code
        i18n.messages = messages || null
      },
      navLabel() {
        if (i18n.messages && typeof i18n.messages['app.nav'] === 'string') return i18n.messages['app.nav']
        return NAV_NAMES[i18n.lang] || NAV_NAMES['zh-CN']
      },
    }

    async function fetchMessages(code) {
      if (dictCache.has(code)) return dictCache.get(code)
      const res = await fetch(API + '/api/i18n?lang=' + encodeURIComponent(code), { cache: 'no-store' })
      let data = null
      try { data = await res.json() } catch (e) { data = null }
      if (!res.ok || !data || data.ok !== true || !data.messages) throw new Error('i18n HTTP ' + res.status)
      dictCache.set(code, data.messages)
      return data.messages
    }

    function formatText(template, params) {
      if (!params) return template
      return template.replace(/\{(\w+)\}/g, function (whole, name) {
        return params[name] === undefined || params[name] === null ? whole : String(params[name])
      })
    }

    // 字典还没加载出来时（首屏加载态）先用到的简体中文文案，避免闪现原始键名。
    const BOOT_TEXT = {
      'app.nav': '费用工作台',
      'sub.loading': '正在读取本机会话日志',
      'loading.scan': '正在扫描本机会话日志…',
      'loading.scanHint': '首次扫描全部会话需要几秒，之后只增量解析有变化的会话',
      'common.loading': '加载中…',
      'loading.default': '加载中…',
    }

    function makeT(lang, messages) {
      function t(key, params) {
        const template = messages ? messages[key] : undefined
        if (typeof template !== 'string') return typeof BOOT_TEXT[key] === 'string' ? BOOT_TEXT[key] : key
        return formatText(template, params)
      }
      t.lang = lang
      return t
    }

    const I18nContext = createContext(null)

    function useT() {
      const value = useContext(I18nContext)
      return value || makeT('zh-CN', null)
    }

    /** 把浏览器 / 系统语言标签匹配到受支持的语言；匹配不到返回 null。 */
    function matchLang(raw) {
      const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-')
      if (!s) return null
      if (s === 'zh' || s === 'zh-cn' || s === 'zh-sg' || s.indexOf('zh-hans') === 0) return 'zh-CN'
      if (s === 'zh-tw' || s === 'zh-hk' || s === 'zh-mo' || s.indexOf('zh-hant') === 0) return 'zh-TW'
      const base = s.split('-')[0]
      const supported = { en: 'en', ja: 'ja', ko: 'ko', de: 'de', fr: 'fr', es: 'es', pt: 'pt', ru: 'ru' }
      return supported[base] || null
    }

    function detectLang() {
      const list = []
      try { if (navigator.languages && navigator.languages.length) list.push.apply(list, navigator.languages) } catch (e) {}
      try { if (navigator.language) list.push(navigator.language) } catch (e) {}
      try { if (document.documentElement && document.documentElement.lang) list.push(document.documentElement.lang) } catch (e) {}
      for (let i = 0; i < list.length; i++) {
        const code = matchLang(list[i])
        if (code) return code
      }
      return 'zh-CN'
    }

    function resolveLang(language) {
      if (!language || language === 'auto') return detectLang()
      for (let i = 0; i < LANGS.length; i++) if (LANGS[i].code === language) return language
      return detectLang()
    }

    const DEFAULT_SETTINGS = { language: 'auto', refreshIntervalSec: 30, cacheTtlSec: 30 }

    // ---------- 格式化（随语言变化的部分用 lang / t） ----------

    const LIST_SEPARATORS = { 'zh-CN': '、', 'zh-TW': '、', ja: '、' }

    function joinList(items, lang) {
      const sep = LIST_SEPARATORS[lang || 'zh-CN'] || ', '
      return (Array.isArray(items) ? items : []).map(String).join(sep)
    }

    function num(value) {
      const n = Number(value)
      return Number.isFinite(n) ? n : 0
    }

    function fmtMoney(value) {
      const n = num(value)
      const abs = Math.abs(n)
      if (abs === 0) return '0.00'
      if (abs >= 1) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      return n.toFixed(4)
    }

    function fmtInt(value) {
      return Math.round(num(value)).toLocaleString('en-US')
    }

    // 紧凑 token 文本：中文 / 日文用“万 / 亿”，其他语言用 K / M / B。
    function fmtTokens(value, lang) {
      const v = num(value)
      const code = lang || 'zh-CN'
      if (code === 'zh-CN' || code === 'zh-TW' || code === 'ja') {
        const yi = code === 'zh-TW' ? '億' : code === 'ja' ? '億' : '亿'
        const wan = code === 'zh-TW' ? '萬' : '万'
        if (Math.abs(v) >= 1e8) return (v / 1e8).toFixed(2) + ' ' + yi
        if (Math.abs(v) >= 1e4) return (v / 1e4).toFixed(1) + ' ' + wan
        return fmtInt(v)
      }
      if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + 'B'
      if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1) + 'M'
      if (Math.abs(v) >= 1e4) return (v / 1e3).toFixed(1) + 'K'
      return fmtInt(v)
    }

    function fmtPct(value) {
      const p = num(value) * 100
      if (p > 0 && p < 0.1) return '<0.1%'
      return p.toFixed(1) + '%'
    }

    function fmtDur(ms, t) {
      const v = num(ms)
      if (v < 1000) return Math.round(v) + ' ms'
      if (v < 60000) return (v / 1000).toFixed(1) + ' ' + t('unit.sec')
      return (v / 60000).toFixed(1) + ' ' + t('unit.min')
    }

    function pad2(n) {
      return n < 10 ? '0' + n : String(n)
    }

    function fmtDate(ms, withYear) {
      const t = num(ms)
      if (!t) return '—'
      const d = new Date(t)
      if (Number.isNaN(d.getTime())) return '—'
      const md = pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
      return withYear === false ? md : d.getFullYear() + '-' + md
    }

    function sessionLabel(session, t) {
      return session.title || (t ? t('common.unnamedSession') : '')
    }

    function promptTokens(session) {
      return num(session.inputTokens) + num(session.cacheReadTokens) + num(session.cacheWriteTokens)
    }


    // ---------- 样式 ----------
    const STYLE_TEXT = "\n.cw-root, .cw-root * { box-sizing: border-box; }\n.cw-root {\n  --cw-bg: var(--dsw-alias-bg-base, #ffffff);\n  --cw-panel: var(--dsw-alias-bg-layer-1, #f7f7f5);\n  --cw-panel-2: var(--dsw-alias-bg-layer-2, #eeeeea);\n  --cw-text: var(--dsw-alias-label-primary, #1f2328);\n  --cw-muted: var(--dsw-alias-label-secondary, #667085);\n  --cw-border: var(--dsw-alias-border-l1, rgba(120, 120, 120, 0.24));\n  --cw-border-2: var(--dsw-alias-border-l2, rgba(120, 120, 120, 0.4));\n  --cw-brand: var(--dsw-alias-brand-primary, #2563eb);\n  --cw-hover: var(--dsw-alias-interactive-bg-hover, rgba(120, 120, 120, 0.1));\n  --cw-good: var(--dsw-alias-state-success-primary, #15803d);\n  --cw-warn: var(--dsw-alias-state-warn-primary, #b45309);\n  --cw-bad: var(--dsw-alias-state-error-primary, #dc2626);\n  --cw-mono: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);\n  height: 100%;\n  overflow: auto;\n  background: var(--cw-bg);\n  color: var(--cw-text);\n  font-family: inherit;\n  font-size: 14px;\n  line-height: 1.55;\n}\n.cw-page { max-width: 1180px; margin: 0 auto; padding: 24px 24px 64px; display: flex; flex-direction: column; gap: 16px; }\n.cw-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }\n.cw-title { margin: 0; font-size: 24px; line-height: 1.25; font-weight: 700; letter-spacing: -0.01em; }\n.cw-sub { margin: 6px 0 0; color: var(--cw-muted); font-size: 13px; }\n.cw-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }\n.cw-btn {\n  display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 8px;\n  border: 1px solid var(--cw-border-2); background: var(--cw-bg); color: var(--cw-text);\n  font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap;\n}\n.cw-btn:hover:not(:disabled) { background: var(--cw-hover); }\n.cw-btn:disabled { opacity: 0.55; cursor: default; }\n.cw-btn.primary { background: var(--cw-brand); border-color: var(--cw-brand); color: #fff; }\n.cw-btn.primary:hover:not(:disabled) { background: var(--cw-brand); filter: brightness(1.06); }\n.cw-btn.link { border: none; background: transparent; color: var(--cw-brand); padding: 0; border-radius: 0; }\n.cw-btn.link:hover { background: transparent; text-decoration: underline; }\n.cw-card { background: var(--cw-panel); border: 1px solid var(--cw-border); border-radius: 12px; padding: 14px 16px; min-width: 0; }\n.cw-card.flat { background: transparent; }\n.cw-card-title { margin: 0 0 10px; font-size: 14px; font-weight: 600; display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; }\n.cw-card-hint { font-size: 12px; color: var(--cw-muted); font-weight: 400; }\n.cw-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(158px, 1fr)); gap: 12px; }\n.cw-stat { display: flex; flex-direction: column; gap: 3px; }\n.cw-stat-label { font-size: 12px; color: var(--cw-muted); }\n.cw-stat-value { font-size: 23px; font-weight: 700; line-height: 1.25; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; overflow-wrap: anywhere; }\n.cw-stat-sub { font-size: 12px; color: var(--cw-muted); line-height: 1.45; }\n.cw-stat.accent { background: var(--cw-bg); border-color: var(--cw-border-2); }\n.cw-stat.accent .cw-stat-value { color: var(--cw-brand); }\n.cw-banner { border: 1px solid var(--cw-border); border-left: 3px solid var(--cw-brand); border-radius: 10px; background: var(--cw-panel); padding: 11px 14px; font-size: 13px; color: var(--cw-text); }\n.cw-banner.warn { border-left-color: var(--cw-warn); }\n.cw-banner.error { border-left-color: var(--cw-bad); }\n.cw-banner p { margin: 0; }\n.cw-banner p + p { margin-top: 5px; }\n.cw-muted { color: var(--cw-muted); }\n.cw-small { font-size: 12px; }\n.cw-mono { font-family: var(--cw-mono); font-size: 12px; }\n.cw-code { font-family: var(--cw-mono); font-size: 12px; background: var(--cw-panel-2); padding: 1px 5px; border-radius: 4px; overflow-wrap: anywhere; word-break: break-word; }\n.cw-tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--cw-border); overflow-x: auto; }\n.cw-tab {\n  border: none; background: transparent; color: var(--cw-muted); font: inherit; font-size: 14px; padding: 9px 14px;\n  cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px;\n}\n.cw-tab:hover { color: var(--cw-text); }\n.cw-tab.active { color: var(--cw-brand); border-bottom-color: var(--cw-brand); font-weight: 600; }\n.cw-tab-count { font-size: 11px; font-weight: 500; padding: 0 6px; border-radius: 999px; background: var(--cw-panel-2); color: var(--cw-muted); line-height: 18px; }\n.cw-tab.active .cw-tab-count { background: color-mix(in srgb, var(--cw-brand) 14%, transparent); color: var(--cw-brand); }\n.cw-grid-2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: start; }\n.cw-stack { display: flex; flex-direction: column; gap: 16px; min-width: 0; }\n.cw-bar { display: flex; height: 12px; border-radius: 6px; overflow: hidden; background: var(--cw-panel-2); }\n.cw-bar-seg { height: 100%; }\n.cw-seg-1 { background: var(--cw-brand); }\n.cw-seg-2 { background: color-mix(in srgb, var(--cw-good) 78%, var(--cw-panel-2)); }\n.cw-seg-3 { background: var(--cw-warn); }\n.cw-legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 10px; font-size: 13px; }\n.cw-legend-item { display: inline-flex; align-items: center; gap: 6px; }\n.cw-dot { width: 9px; height: 9px; border-radius: 2px; flex: none; }\n.cw-kv { display: flex; flex-direction: column; gap: 9px; }\n.cw-kv-row { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(60px, 1fr) auto; align-items: center; gap: 10px; font-size: 13px; }\n.cw-kv-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }\n.cw-kv-bar { height: 7px; border-radius: 4px; background: var(--cw-panel-2); overflow: hidden; }\n.cw-kv-bar > i { display: block; height: 100%; border-radius: 4px; background: var(--cw-brand); }\n.cw-kv-val { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }\n.cw-kv-sub { color: var(--cw-muted); font-size: 12px; margin-left: 4px; }\n.cw-chart-wrap { overflow-x: auto; padding-bottom: 2px; }\n.cw-chart { display: flex; align-items: stretch; gap: 6px; height: 150px; min-width: 520px; padding-top: 6px; }\n.cw-day { flex: 1 1 0; min-width: 20px; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 5px; height: 100%; }\n.cw-day-bar { width: 100%; max-width: 34px; border-radius: 4px 4px 2px 2px; background: var(--cw-brand); min-height: 2px; opacity: 0.86; }\n.cw-day:hover .cw-day-bar { opacity: 1; }\n.cw-day-label { font-size: 10px; color: var(--cw-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }\n.cw-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; }\n.cw-toolbar-group { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }\n.cw-input, .cw-select {\n  font: inherit; font-size: 13px; color: var(--cw-text); background: var(--cw-bg); border: 1px solid var(--cw-border-2);\n  border-radius: 8px; padding: 7px 10px; min-height: 34px;\n}\n.cw-input { width: 260px; max-width: 100%; }\n.cw-input:focus, .cw-select:focus { outline: 2px solid color-mix(in srgb, var(--cw-brand) 35%, transparent); outline-offset: 1px; }\n.cw-table-wrap { overflow-x: auto; border: 1px solid var(--cw-border); border-radius: 12px; background: var(--cw-panel); }\n.cw-table { width: 100%; border-collapse: collapse; font-size: 13px; }\n.cw-table th {\n  text-align: left; font-weight: 500; font-size: 12px; color: var(--cw-muted); padding: 9px 12px; white-space: nowrap;\n  border-bottom: 1px solid var(--cw-border); background: color-mix(in srgb, var(--cw-panel-2) 55%, transparent);\n}\n.cw-table td { padding: 9px 12px; border-bottom: 1px solid var(--cw-border); vertical-align: middle; }\n.cw-table tr:last-child td { border-bottom: none; }\n.cw-table td.num, .cw-table th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }\n.cw-table.clickable tbody tr { cursor: pointer; }\n.cw-table.clickable tbody tr:hover, .cw-table.clickable tbody tr:focus-visible { background: var(--cw-hover); outline: none; }\n.cw-sess-title { font-weight: 600; max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.cw-sess-sub { font-size: 12px; color: var(--cw-muted); margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 320px; }\n.cw-badge { display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px; font-size: 11px; line-height: 18px; white-space: nowrap; border: 1px solid transparent; font-weight: 500; }\n.cw-badge.neutral { background: var(--cw-panel-2); color: var(--cw-muted); }\n.cw-badge.brand { background: color-mix(in srgb, var(--cw-brand) 12%, transparent); color: var(--cw-brand); }\n.cw-badge.good { background: color-mix(in srgb, var(--cw-good) 13%, transparent); color: var(--cw-good); }\n.cw-badge.warn { background: color-mix(in srgb, var(--cw-warn) 15%, transparent); color: var(--cw-warn); }\n.cw-badge.bad { background: color-mix(in srgb, var(--cw-bad) 12%, transparent); color: var(--cw-bad); }\n.cw-badge.outline { border-color: var(--cw-border-2); color: var(--cw-muted); }\n.cw-tip { display: flex; gap: 12px; align-items: flex-start; background: var(--cw-panel); border: 1px solid var(--cw-border); border-left: 4px solid var(--cw-border-2); border-radius: 12px; padding: 13px 16px; }\n.cw-tip.high { border-left-color: var(--cw-bad); }\n.cw-tip.medium { border-left-color: var(--cw-warn); }\n.cw-tip.low { border-left-color: var(--cw-brand); }\n.cw-tip.info { border-left-color: var(--cw-muted); }\n.cw-tip-body { flex: 1 1 auto; min-width: 0; }\n.cw-tip-top { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; margin-bottom: 5px; }\n.cw-tip-title { margin: 0 0 4px; font-size: 15px; font-weight: 600; line-height: 1.4; }\n.cw-tip-text { margin: 0; font-size: 13px; color: var(--cw-text); opacity: 0.88; overflow-wrap: anywhere; }\n.cw-tip-action { margin: 7px 0 0; font-size: 13px; color: var(--cw-muted); overflow-wrap: anywhere; }\n.cw-tip-action b { color: var(--cw-text); font-weight: 600; }\n.cw-tip-foot { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; margin-top: 9px; }\n.cw-tip-impact { font-size: 12px; color: var(--cw-muted); }\n.cw-tip-impact b { color: var(--cw-text); font-weight: 600; }\n.cw-detail-head { display: flex; flex-direction: column; gap: 6px; }\n.cw-detail-title { margin: 0; font-size: 20px; font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; }\n.cw-detail-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 12px; color: var(--cw-muted); align-items: center; }\n.cw-empty { text-align: center; padding: 36px 16px; color: var(--cw-muted); }\n.cw-center { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; min-height: 50vh; text-align: center; padding: 24px; }\n.cw-spinner { width: 22px; height: 22px; border-radius: 50%; border: 2px solid var(--cw-border-2); border-top-color: var(--cw-brand); animation: cw-spin 0.8s linear infinite; }\n@keyframes cw-spin { to { transform: rotate(360deg); } }\n@media (prefers-reduced-motion: reduce) { .cw-spinner { animation: none; } }\n.cw-foot { color: var(--cw-muted); font-size: 12px; padding-top: 2px; overflow-wrap: anywhere; }\n@media (max-width: 860px) {\n  .cw-grid-2 { grid-template-columns: minmax(0, 1fr); }\n}\n@media (max-width: 720px) {\n  .cw-page { padding: 16px 12px 48px; gap: 12px; }\n  .cw-title { font-size: 20px; }\n  .cw-cards { grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }\n  .cw-card { padding: 12px; }\n  .cw-stat-value { font-size: 20px; }\n  .cw-kv-row { grid-template-columns: minmax(0, 1.2fr) minmax(40px, 0.8fr) auto; gap: 8px; }\n  .cw-input { width: 100%; }\n  .cw-toolbar-group { width: 100%; }\n  .cw-sess-title, .cw-sess-sub { max-width: 220px; }\n}\n\n.cw-row-btn { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 12px; width: 100%; padding: 8px 10px; border: none; border-radius: 8px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }\n.cw-row-btn:hover, .cw-row-btn:focus-visible { background: var(--cw-hover); outline: none; }\n.cw-row-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }\n.cw-row-meta { white-space: nowrap; font-size: 12px; color: var(--cw-muted); font-variant-numeric: tabular-nums; }\n.cw-row-cost { white-space: nowrap; font-weight: 600; font-variant-numeric: tabular-nums; min-width: 82px; text-align: right; }\n.cw-share-cell { display: flex; align-items: center; gap: 8px; min-width: 128px; }\n.cw-share-cell .cw-kv-bar { flex: 1 1 auto; min-width: 40px; }\n.cw-share-cell span { flex: none; width: 46px; text-align: right; font-size: 12px; color: var(--cw-muted); font-variant-numeric: tabular-nums; }\n.cw-step-tools { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.cw-sep { height: 1px; background: var(--cw-border); margin: 2px 0; }\n@media (max-width: 720px) {\n  .cw-row-btn { grid-template-columns: minmax(0, 1fr) auto; }\n  .cw-row-meta { display: none; }\n}\n"

    // 设置页用到的少量样式（沿用主题变量）。
    const EXTRA_CSS = [
      '.cw-set { display: flex; flex-direction: column; gap: 14px; }',
      '.cw-set-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(180px, 260px); gap: 8px 18px; align-items: center; }',
      '.cw-set-name { font-weight: 600; font-size: 14px; }',
      '.cw-set-hint { font-size: 12px; color: var(--cw-muted); margin-top: 3px; line-height: 1.5; }',
      '.cw-set-row .cw-select { width: 100%; }',
      '.cw-set-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 4px; }',
      '.cw-set-status { font-size: 12px; color: var(--cw-good); }',
      '.cw-set-status.err { color: var(--cw-bad); }',
      '.cw-set-meta { font-size: 12px; color: var(--cw-muted); overflow-wrap: anywhere; line-height: 1.6; }',
      '@media (max-width: 720px) { .cw-set-row { grid-template-columns: minmax(0, 1fr); } }',
      // 免费模型区块（.cw-free-*）。
      '.cw-free-total { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 14px; padding: 10px 12px; margin-bottom: 12px; border-radius: 10px; background: color-mix(in srgb, var(--cw-good) 8%, transparent); border: 1px solid color-mix(in srgb, var(--cw-good) 26%, transparent); }',
      '.cw-free-total-main { font-size: 18px; font-weight: 700; color: var(--cw-good); font-variant-numeric: tabular-nums; }',
      '.cw-free-note { flex-basis: 100%; font-size: 12px; color: var(--cw-warn); line-height: 1.5; }',
      '.cw-free-name { display: flex; align-items: center; gap: 6px; min-width: 0; }',
      '.cw-free-name-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }',
      '.cw-free-name .cw-badge { flex: none; }',
      '.cw-free-bar > i { background: var(--cw-good); }',
      '.cw-free-bar.empty { opacity: 0.5; }',
      '.cw-free-note.hint { color: var(--cw-muted); }',
      '.cw-free-rule { margin: 10px 0 0; font-size: 12px; color: var(--cw-muted); line-height: 1.55; overflow-wrap: anywhere; }',
      // 优化建议里的“聊天省 token”清单。
      '.cw-tip-tips { margin: 10px 0 0; padding: 0; list-style: none; display: grid; gap: 8px; counter-reset: cw-tip-tip; }',
      '.cw-tip-tips > li { position: relative; padding: 8px 10px 8px 34px; border-radius: 8px; background: var(--cw-bg); border: 1px solid var(--cw-border); font-size: 13px; line-height: 1.6; counter-increment: cw-tip-tip; overflow-wrap: anywhere; }',
      '.cw-tip-tips > li::before { content: counter(cw-tip-tip); position: absolute; left: 10px; top: 9px; width: 17px; height: 17px; border-radius: 50%; background: color-mix(in srgb, var(--cw-brand) 14%, transparent); color: var(--cw-brand); font-size: 11px; font-weight: 700; line-height: 17px; text-align: center; }',
      '.cw-tip-tip-title { display: block; font-weight: 600; color: var(--cw-text); }',
      '.cw-tip-tip-text { display: block; color: var(--cw-text); opacity: 0.86; }',
      // 优化建议里的“可以这样做”：分级方法 + 一键实施按钮（0.3.4 起）。
      '.cw-methods { margin: 10px 0 0; display: grid; gap: 8px; }',
      '.cw-methods-title { font-size: 12px; font-weight: 600; color: var(--cw-muted); }',
      '.cw-method { padding: 9px 11px; border-radius: 10px; background: var(--cw-bg); border: 1px solid var(--cw-border); display: grid; gap: 5px; min-width: 0; }',
      '.cw-method-best { border-left: 3px solid var(--cw-good); }',
      '.cw-method-alt { border-left: 3px solid var(--cw-brand); }',
      '.cw-method-extra { border-left: 3px solid var(--cw-border-2); }',
      '.cw-method-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }',
      '.cw-method-title { font-size: 13px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }',
      '.cw-method-text { margin: 0; font-size: 13px; line-height: 1.6; color: var(--cw-text); opacity: 0.88; overflow-wrap: anywhere; white-space: pre-line; }',
      '.cw-method-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }',
      '.cw-method-code { margin: 0; padding: 8px 10px; border-radius: 8px; background: var(--cw-panel-2); font-family: var(--cw-mono); font-size: 12px; line-height: 1.55; overflow-x: auto; white-space: pre; }',
      '.cw-method-code + .cw-method-actions { margin-top: 2px; }',
      '.cw-tip-msg { font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }',
      '.cw-tip-msg.ok { color: var(--cw-good); }',
      '.cw-tip-msg.err { color: var(--cw-bad); }',
      '@media (max-width: 720px) { .cw-method { padding: 8px 9px; } }',
      // 模型费用 / Token 双视图与“添加免费模型”。
      '.cw-card-title-main { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; min-width: 0; }',
      '.cw-card-title > .cw-view-toggle, .cw-card-title > .cw-section-extra { align-self: center; }',
      '.cw-section-extra { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }',
      '.cw-view-toggle { display: inline-flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--cw-panel-2); border: 1px solid var(--cw-border); flex: none; }',
      '.cw-view-btn { border: none; background: transparent; color: var(--cw-muted); font: inherit; font-size: 12px; line-height: 1; padding: 5px 10px; border-radius: 6px; cursor: pointer; white-space: nowrap; }',
      '.cw-view-btn:hover { color: var(--cw-text); }',
      '.cw-view-btn.active { background: var(--cw-bg); color: var(--cw-brand); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08); }',
      '.cw-token-list { max-height: 360px; overflow-y: auto; padding-right: 4px; }',
      '.cw-btn.sm { padding: 4px 10px; font-size: 12px; border-radius: 7px; }',
      '.cw-btn.sm.active { border-color: var(--cw-brand); color: var(--cw-brand); background: color-mix(in srgb, var(--cw-brand) 8%, transparent); }',
      '.cw-free-add { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; padding: 10px 12px; border-radius: 10px; background: var(--cw-bg); border: 1px solid var(--cw-border); }',
      '.cw-free-add-hint { margin: 0; font-size: 12px; color: var(--cw-muted); line-height: 1.55; }',
      '.cw-free-add-label { margin-bottom: 5px; font-size: 12px; color: var(--cw-muted); }',
      '.cw-free-add-list { display: flex; flex-wrap: wrap; gap: 6px; max-height: 152px; overflow-y: auto; }',
      '.cw-free-add-item { font: inherit; font-size: 12px; line-height: 1.4; padding: 5px 9px; border-radius: 8px; border: 1px solid var(--cw-border-2); background: var(--cw-panel); color: var(--cw-text); cursor: pointer; text-align: left; overflow-wrap: anywhere; }',
      '.cw-free-add-item:hover:not(:disabled) { background: var(--cw-hover); }',
      '.cw-free-add-item:disabled { opacity: 0.55; cursor: default; }',
      '.cw-free-add-item small { margin-left: 5px; color: var(--cw-muted); white-space: nowrap; }',
      '.cw-free-add-form { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }',
      '.cw-free-add-form .cw-input { flex: 1 1 220px; width: auto; min-width: 0; }',
      '.cw-free-add-msg { margin-bottom: 10px; padding: 8px 10px; border-radius: 8px; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }',
      '.cw-free-add-msg.ok { color: var(--cw-good); background: color-mix(in srgb, var(--cw-good) 10%, transparent); border: 1px solid color-mix(in srgb, var(--cw-good) 26%, transparent); }',
      '.cw-free-add-msg.err { color: var(--cw-bad); background: color-mix(in srgb, var(--cw-bad) 8%, transparent); border: 1px solid color-mix(in srgb, var(--cw-bad) 26%, transparent); }',
    ].join('\n')

    // ---------- 基础组件 ----------

    function Badge(props) {
      return h('span', { className: 'cw-badge ' + (props.tone || 'neutral'), title: props.title }, props.children)
    }

    function Stat(props) {
      return h('div', { className: 'cw-card cw-stat' + (props.accent ? ' accent' : ''), title: props.title || undefined },
        h('div', { className: 'cw-stat-label' }, props.label),
        h('div', { className: 'cw-stat-value' }, props.value),
        props.sub ? h('div', { className: 'cw-stat-sub' }, props.sub) : null
      )
    }

    function Section(props) {
      const titleMain = props.extra
        ? h('span', { className: 'cw-card-title-main' },
            h('span', null, props.title),
            props.hint ? h('span', { className: 'cw-card-hint' }, props.hint) : null
          )
        : h('span', null, props.title)
      const head = props.title ? h('h3', { className: 'cw-card-title' },
        titleMain,
        props.extra || (props.hint ? h('span', { className: 'cw-card-hint' }, props.hint) : null)
      ) : null
      return h('section', { className: 'cw-card' + (props.flat ? ' flat' : '') }, head, props.children)
    }

    function CostBar(props) {
      const t = useT()
      const parts = props.parts || []
      const total = parts.reduce(function (sum, p) { return sum + num(p.value) }, 0)
      if (total <= 0) return h('div', { className: 'cw-muted cw-small' }, t('costBar.empty'))
      return h('div', null,
        h('div', { className: 'cw-bar', role: 'img', 'aria-label': props.ariaLabel || t('costBar.aria') },
          parts.filter(function (p) { return num(p.value) > 0 }).map(function (p) {
            return h('div', {
              key: p.label,
              className: 'cw-bar-seg ' + (p.cls || ''),
              style: { width: (num(p.value) / total * 100).toFixed(2) + '%' },
              title: p.label + ': ¥' + fmtMoney(p.value) + ' (' + fmtPct(num(p.value) / total) + ')',
            })
          })
        ),
        h('div', { className: 'cw-legend' }, parts.map(function (p) {
          return h('span', { key: p.label, className: 'cw-legend-item' },
            h('i', { className: 'cw-dot ' + (p.cls || '') }),
            p.label, ' ',
            h('b', null, '¥' + fmtMoney(p.value)),
            h('span', { className: 'cw-muted' }, ' (' + fmtPct(num(p.value) / total) + ')')
          )
        }))
      )
    }

    function Loading(props) {
      const t = useT()
      return h('div', { className: 'cw-center' },
        h('div', { className: 'cw-spinner' }),
        h('div', null, props.text || t('loading.default')),
        props.hint ? h('div', { className: 'cw-muted cw-small' }, props.hint) : null
      )
    }

    function ErrorBox(props) {
      const t = useT()
      return h('div', { className: 'cw-center' },
        h('div', { className: 'cw-banner error' }, h('p', null, props.title || t('common.loadFailed')), h('p', { className: 'cw-small' }, props.message || t('common.unknownError'))),
        props.onRetry ? h('button', { type: 'button', className: 'cw-btn primary', onClick: props.onRetry }, t('common.retry')) : null
      )
    }

    var SEVERITY_LABELS = { high: 'severity.high', medium: 'severity.medium', low: 'severity.low', info: 'severity.info' }
    var SEVERITY_TONES = { high: 'bad', medium: 'warn', low: 'brand', info: 'neutral' }
    var KIND_KEYS = {
      'expensive-step': 'kind.expensive-step',
      'low-cache': 'kind.low-cache',
      'unpriced': 'kind.unpriced',
      'reference-pricing': 'kind.reference-pricing',
      'concentration': 'kind.concentration',
      'tool-cost': 'kind.tool-cost',
      'tool-calls': 'kind.tool-calls',
      'tool-errors': 'kind.tool-errors',
      'retries': 'kind.retries',
      'chat-habits': 'kind.chat-habits',
    }

    // 复制到剪贴板：优先 Clipboard API，失败或不可用时回退到隐藏 textarea + execCommand。
    async function copyToClipboard(text) {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch (e) { /* 回退到 execCommand */ }
      try {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.setAttribute('readonly', '')
        ta.style.position = 'fixed'
        ta.style.top = '-1000px'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        const ok = document.execCommand('copy')
        document.body.removeChild(ta)
        return ok
      } catch (e) {
        return false
      }
    }

    function SuggestionCard(props) {
      const t = useT()
      const s = props.suggestion
      const kindKey = KIND_KEYS[s.kind]
      // 每条方法各自的反馈：busyId 正在执行的方法，msg = { id, ok, text }。
      const [busyId, setBusyId] = useState('')
      const [msg, setMsg] = useState(null)

      const setFreeKeys = async function (m) {
        const keys = (m.action && m.action.keys) || []
        if (keys.length === 0 || busyId) return
        setBusyId(m.id)
        setMsg(null)
        let failure = ''
        let done = 0
        for (let i = 0; i < keys.length; i++) {
          try {
            const res = await fetch(API + '/api/free-models', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ key: keys[i] }),
              cache: 'no-store',
            })
            let json = null
            try { json = await res.json() } catch (e) { json = null }
            if (!res.ok || !json || json.ok !== true) { failure = (json && json.error) || ('HTTP ' + res.status); break }
            done += 1
          } catch (e) {
            failure = String((e && e.message) || e)
            break
          }
        }
        setBusyId('')
        if (failure) {
          setMsg({ id: m.id, ok: false, text: t('sug.failFree', { error: failure || t('common.unknownError') }) })
        } else {
          setMsg({ id: m.id, ok: true, text: t('sug.doneFree') })
        }
        // 只要有一项写入成功就刷新总览（失败时已成功的部分也已生效）。
        if (done > 0 && typeof props.onChanged === 'function') await props.onChanged()
      }

      const runAction = async function (m) {
        const action = m.action
        if (!action || busyId) return
        if (action.type === 'session') {
          if (typeof props.onOpenSession === 'function' && action.sessionId) props.onOpenSession(action.sessionId)
          return
        }
        if (action.type === 'copy') {
          const ok = await copyToClipboard(action.text || '')
          setMsg({ id: m.id, ok: ok, text: ok ? t('sug.doneCopy') : t('sug.failCopy') })
          return
        }
        if (action.type === 'free') await setFreeKeys(m)
      }

      const rankLabels = { best: 'sug.rankBest', alt: 'sug.rankAlt', extra: 'sug.rankExtra' }
      const rankTones = { best: 'good', alt: 'brand', extra: 'neutral' }
      const methods = Array.isArray(s.methods) && s.methods.length > 0 ? s.methods : null

      const methodsBlock = methods ? h('div', { className: 'cw-methods' },
        h('div', { className: 'cw-methods-title' }, t('sug.methodsTitle')),
        methods.map(function (m, i) {
          const action = m.action || null
          const busy = busyId === m.id
          const openable = action && action.type === 'session' && typeof props.onOpenSession === 'function'
          const btn = action ? h('button', {
            type: 'button',
            className: 'cw-btn sm' + (i === 0 && action.type !== 'session' ? ' primary' : ''),
            disabled: busy || (action.type === 'session' && !openable),
            onClick: function () { runAction(m) },
          }, busy ? t('sug.working') : (action.type === 'session' && !openable ? t('sug.openSession') : (m.cta || t('sug.actCopy')))) : null
          const note = msg && msg.id === m.id ? h('span', { className: 'cw-tip-msg ' + (msg.ok ? 'ok' : 'err'), role: 'status' }, msg.text) : null
          return h('div', { key: m.id || i, className: 'cw-method cw-method-' + (m.rank || 'alt') },
            h('div', { className: 'cw-method-head' },
              m.rank ? h(Badge, { tone: rankTones[m.rank] || 'neutral' }, t(rankLabels[m.rank] || 'sug.rankAlt')) : null,
              h('strong', { className: 'cw-method-title' }, m.title || '')
            ),
            m.text ? h('p', { className: 'cw-method-text' }, m.text) : null,
            action && action.type === 'copy' && action.preview ? h('pre', { className: 'cw-method-code' }, action.text) : null,
            btn || note ? h('div', { className: 'cw-method-actions' }, btn, note) : null
          )
        })
      ) : null

      return h('div', { className: 'cw-tip ' + (s.severity || 'info') },
        h('div', { className: 'cw-tip-body' },
          h('div', { className: 'cw-tip-top' },
            h(Badge, { tone: SEVERITY_TONES[s.severity] || 'neutral' }, t(SEVERITY_LABELS[s.severity] || 'severity.info')),
            h(Badge, { tone: 'outline' }, kindKey ? t(kindKey) : (s.kind || t('severity.info'))),
            num(s.impact) > 0 ? h('span', { className: 'cw-tip-impact' }, (s.impactLabel || t('sug.impactDefault')) + ' ', h('b', null, '¥' + fmtMoney(s.impact))) : null
          ),
          h('h4', { className: 'cw-tip-title' }, s.title || ''),
          h('p', { className: 'cw-tip-text' }, s.detail || ''),
          methodsBlock,
          // 兼容旧版宿主返回的 action / tips（没带 methods 时仍按原样展示）。
          !methodsBlock && s.action ? h('p', { className: 'cw-tip-action' }, h('b', null, t('sug.howto')), s.action) : null,
          !methodsBlock && Array.isArray(s.tips) && s.tips.length > 0 ? h('ol', { className: 'cw-tip-tips' }, s.tips.map(function (tip, i) {
            return h('li', { key: i },
              h('strong', { className: 'cw-tip-tip-title' }, tip.title || ''),
              tip.text ? h('span', { className: 'cw-tip-tip-text' }, tip.text) : null
            )
          })) : null,
          s.sessionId && props.onOpenSession ? h('div', { className: 'cw-tip-foot' },
            h('button', { type: 'button', className: 'cw-btn link', onClick: function () { props.onOpenSession(s.sessionId) } }, t('sug.openSession'))
          ) : null
        )
      )
    }

    // ---------- 总览 ----------

    function OverviewTab(props) {
      const t = useT()
      const lang = t.lang
      const tk = function (v) { return fmtTokens(v, lang) }
      const data = props.data
      const totals = data.totals || {}
      const source = data.source || {}
      const pricing = data.pricing || {}
      const models = data.models || []
      const freeModels = data.freeModels || []
      // 模型卡片有「费用 / Token」两种视图；免费区块可展开“添加免费模型”。
      const [modelView, setModelView] = useState('cost')
      const [freeView, setFreeView] = useState('cost')
      const [addOpen, setAddOpen] = useState(false)
      const [manualKey, setManualKey] = useState('')
      const [addBusy, setAddBusy] = useState(false)
      const [addMsg, setAddMsg] = useState(null)
      // 「模型费用 Top」只列付费模型；免费模型在下方单独统计。
      const paidModels = models.filter(function (m) { return num(m.freeCalls) === 0 })
      const topModels = paidModels.slice(0, 8)
      // Token 视图列出全部模型（含免费与未定价），按总 token 排序。
      const tokenModels = models.slice().sort(function (a, b) { return num(b.totalTokens) - num(a.totalTokens) || num(b.modelCalls) - num(a.modelCalls) })
      const addCandidates = paidModels
      const maxModelCost = topModels.length > 0 ? Math.max(1e-9, num(topModels[0].cost)) : 1
      const maxModelTokens = tokenModels.length > 0 ? Math.max(1, num(tokenModels[0].totalTokens)) : 1
      const maxFreeSaved = freeModels.reduce(function (mx, m) { return Math.max(mx, num(m.freeSaved)) }, 0)
      // 免费模型区块同样有「费用 / Token」两种视图：Token 视图按免费调用的 token 排序。
      const tokenFreeModels = freeModels.slice().sort(function (a, b) { return num(b.freeTokens) - num(a.freeTokens) || num(b.freeCalls) - num(a.freeCalls) })
      const maxFreeTokens = tokenFreeModels.length > 0 ? Math.max(1, num(tokenFreeModels[0].freeTokens)) : 1
      const topSessions = useMemo(function () {
        return (data.sessions || []).slice().sort(function (a, b) { return num(b.cost) - num(a.cost) || num(b.updatedAt) - num(a.updatedAt) }).slice(0, 5)
      }, [data.sessions])
      const days = (data.days || []).slice(-14)
      const maxDayCost = days.reduce(function (m, d) { return Math.max(m, num(d.cost)) }, 0)
      const prompt = num(totals.inputTokens) + num(totals.cacheReadTokens) + num(totals.cacheWriteTokens)
      const unpricedModels = models.filter(function (m) { return num(m.unpricedCalls) > 0 }).length

      // 手动把模型加入免费列表：POST 给宿主写进自定义单价文件，成功后刷新总览。
      const submitFreeModel = async function (rawKey) {
        const key = String(rawKey || '').trim()
        if (!key || addBusy) return
        setAddBusy(true)
        setAddMsg(null)
        let result = null
        let failure = ''
        try {
          const res = await fetch(API + '/api/free-models', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ key: key }),
            cache: 'no-store',
          })
          let json = null
          try { json = await res.json() } catch (e) { json = null }
          if (!res.ok || !json || json.ok !== true) failure = (json && json.error) || ('HTTP ' + res.status)
          else result = json
        } catch (e) {
          failure = String((e && e.message) || e)
        }
        setAddBusy(false)
        if (!result) {
          setAddMsg({ ok: false, text: t('ov.freeAddFailed', { error: failure || t('common.unknownError') }) })
          return
        }
        setManualKey('')
        setAddOpen(false)
        setAddMsg({ ok: true, text: t('ov.freeAddDone', { model: result.key || key }) })
        if (typeof props.onModelsChanged === 'function') await props.onModelsChanged()
      }

      const costModelList = topModels.length === 0
        ? h('div', { className: 'cw-empty' }, t('ov.noModels'))
        : h('div', { className: 'cw-kv' }, topModels.map(function (m) {
            const w = Math.max(1, Math.round(num(m.cost) / maxModelCost * 100))
            return h('div', { key: m.key, className: 'cw-kv-row' },
              h('div', { className: 'cw-kv-name', title: m.key },
                h('div', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, m.key),
                h('div', { className: 'cw-kv-sub', style: { marginLeft: 0 } },
                  t('ov.modelMeta', { calls: fmtInt(m.modelCalls), rate: fmtPct(m.cacheHitRate) }) +
                  (num(m.unpricedCalls) > 0 ? t('ov.modelMetaUnpriced', { n: fmtInt(m.unpricedCalls) }) : '')
                )
              ),
              h('div', { className: 'cw-kv-bar' }, h('i', { style: { width: w + '%' } })),
              h('div', { className: 'cw-kv-val' }, '¥' + fmtMoney(m.cost), h('span', { className: 'cw-kv-sub' }, fmtPct(m.share)))
            )
          }))

      const tokenModelList = tokenModels.length === 0
        ? h('div', { className: 'cw-empty' }, t('ov.noModels'))
        : h('div', null,
            h('div', { className: 'cw-token-list' },
              h('div', { className: 'cw-kv' }, tokenModels.map(function (m) {
                const total = num(m.totalTokens)
                const w = total > 0 ? Math.max(1, Math.round(total / maxModelTokens * 100)) : 0
                const prompt = num(m.promptTokens) || (num(m.inputTokens) + num(m.cacheReadTokens) + num(m.cacheWriteTokens))
                const isFree = num(m.freeCalls) > 0
                const unpriced = num(m.unpricedCalls) > 0
                return h('div', { key: m.key, className: 'cw-kv-row' },
                  h('div', { className: 'cw-kv-name', title: m.key },
                    h('div', { className: 'cw-free-name' },
                      h('span', { className: 'cw-free-name-text' }, m.key),
                      isFree ? h(Badge, { tone: 'good' }, t('ov.freeBadge')) : null,
                      unpriced ? h(Badge, { tone: 'warn' }, t('ov.unpricedBadge')) : null
                    ),
                    h('div', { className: 'cw-kv-sub', style: { marginLeft: 0 } },
                      t('ov.modelTokenMeta', { calls: fmtInt(m.modelCalls), input: tk(prompt), rate: fmtPct(m.cacheHitRate), output: tk(m.outputTokens) }) +
                      (unpriced ? t('ov.modelMetaUnpriced', { n: fmtInt(m.unpricedCalls) }) : '')
                    )
                  ),
                  h('div', { className: 'cw-kv-bar' }, total > 0 ? h('i', { style: { width: w + '%' } }) : null),
                  h('div', { className: 'cw-kv-val', title: fmtInt(total) + ' token' }, tk(total), h('span', { className: 'cw-kv-sub' }, fmtPct(m.tokenShare)))
                )
              }))
            ),
            h('p', { className: 'cw-muted cw-small', style: { margin: '10px 0 0' } }, t('ov.modelTokenNote'))
          )

      const modelsSection = h(Section, {
        title: modelView === 'token' ? t('ov.modelsToken', { n: fmtInt(tokenModels.length) }) : t('ov.modelsTop', { n: topModels.length }),
        hint: modelView === 'token' ? t('ov.modelsTokenHint') : t('ov.modelsTopHint'),
        extra: h('div', { className: 'cw-view-toggle', role: 'group', 'aria-label': t('ov.viewCost') + ' / ' + t('ov.viewToken') },
          h('button', { type: 'button', className: 'cw-view-btn' + (modelView === 'cost' ? ' active' : ''), 'aria-pressed': modelView === 'cost', onClick: function () { setModelView('cost') } }, t('ov.viewCost')),
          h('button', { type: 'button', className: 'cw-view-btn' + (modelView === 'token' ? ' active' : ''), 'aria-pressed': modelView === 'token', onClick: function () { setModelView('token') } }, t('ov.viewToken'))
        ),
      },
        modelView === 'token' ? tokenModelList : costModelList,
        modelView === 'token' ? null : (paidModels.length > topModels.length ? h('p', { className: 'cw-muted cw-small', style: { margin: '10px 0 0' } }, t('ov.modelsMore', { n: paidModels.length })) : null)
      )

      return h('div', { className: 'cw-stack' },
        h(PricingBanner, { data: data }),

        h('div', { className: 'cw-cards' },
          h(Stat, {
            label: t('ov.totalCost'), value: '¥' + fmtMoney(totals.cost), accent: true,
            sub: t('ov.pricedUnpriced', { priced: fmtInt(totals.pricedCalls), unpriced: fmtInt(totals.unpricedCalls) }),
            title: t('ov.totalCostTitle'),
          }),
          h(Stat, {
            label: t('ov.freeSaved'), value: '¥' + fmtMoney(totals.freeSaved),
            sub: t('ov.freeSavedSub', { calls: fmtInt(totals.freeCalls), tokens: tk(totals.freeTokens) }),
            title: t('ov.freeSavedTitle'),
          }),
          h(Stat, {
            label: t('ov.sessions'), value: fmtInt(totals.sessions),
            sub: t('ov.sessionsSub', { withCost: fmtInt(totals.sessionsWithCost), steps: fmtInt(totals.steps) }),
          }),
          h(Stat, {
            label: t('ov.modelCalls'), value: fmtInt(totals.modelCalls),
            sub: t('ov.modelCallsSub', { retries: fmtInt(totals.retries), missing: fmtInt(totals.usageMissing) }),
          }),
          h(Stat, {
            label: t('ov.cacheHit'), value: fmtPct(totals.cacheHitRate),
            sub: t('ov.cacheHitSub', { hit: tk(totals.cacheReadTokens), prompt: tk(prompt) }),
          }),
          h(Stat, {
            label: t('ov.toolCalls'), value: fmtInt(totals.toolCalls),
            sub: t('ov.toolCallsSub', { cost: fmtMoney(totals.toolCost), share: fmtPct(totals.toolCostShare) }),
            title: t('ov.toolCallsTitle'),
          }),
          h(Stat, {
            label: t('ov.unpricedShare'), value: fmtPct(totals.unpricedTokenShare),
            sub: t('ov.unpricedSub', { models: unpricedModels, tokens: tk(totals.unpricedTokens) }),
          })
        ),

        h('div', { className: 'cw-grid-2' },
          h(Section, { title: t('ov.breakdown'), hint: t('ov.breakdownHint') },
            h(CostBar, {
              parts: [
                { label: t('ov.partTool'), value: totals.toolCost, cls: 'cw-seg-1' },
                { label: t('ov.partChat'), value: totals.chatCost, cls: 'cw-seg-2' },
              ],
              ariaLabel: t('ov.breakdownAria'),
            }),
            h('p', { className: 'cw-muted cw-small', style: { margin: '10px 0 0' } }, t('ov.breakdownNote'))
          ),
          h(Section, { title: t('ov.daily'), hint: days.length > 0 ? t('ov.dailyHint', { n: days.length }) : t('ov.noData') },
            days.length === 0 ? h('div', { className: 'cw-empty' }, t('ov.noUsage')) :
              h('div', { className: 'cw-chart-wrap' },
                h('div', { className: 'cw-chart', role: 'img', 'aria-label': t('ov.dailyAria') },
                  days.map(function (d) {
                    const cost = num(d.cost)
                    const height = cost > 0 && maxDayCost > 0 ? Math.max(4, Math.round(cost / maxDayCost * 86)) + '%' : '2px'
                    return h('div', {
                      key: d.day, className: 'cw-day',
                      title: t('ov.dailyTip', { day: d.day, cost: fmtMoney(cost), tokens: tk(d.tokens), calls: fmtInt(d.modelCalls) }) +
                        (d.unpricedCalls > 0 ? t('ov.dailyTipUnpriced', { n: d.unpricedCalls }) : ''),
                    },
                      h('div', { className: 'cw-day-bar', style: { height: height, opacity: cost > 0 ? 0.86 : 0.3 } }),
                      h('div', { className: 'cw-day-label' }, String(d.day).slice(5))
                    )
                  })
                )
              )
          )
        ),

        h('div', { className: 'cw-grid-2' },
          modelsSection,
          h(Section, { title: t('ov.topSessions', { n: topSessions.length }), hint: t('ov.topSessionsHint') },
            topSessions.length === 0 ? h('div', { className: 'cw-empty' }, t('ov.noSessions')) :
              h('div', { className: 'cw-stack', style: { gap: '2px' } }, topSessions.map(function (s) {
                return h('button', { key: s.id, type: 'button', className: 'cw-row-btn', onClick: function () { props.openSession(s.id) }, title: s.title || s.id },
                  h('span', { className: 'cw-row-name' }, sessionLabel(s, t)),
                  h('span', { className: 'cw-row-meta' }, t('ov.topSessionMeta', { calls: fmtInt(s.modelCalls), tools: fmtInt(s.toolCalls) })),
                  h('span', { className: 'cw-row-cost' }, '¥' + fmtMoney(s.cost))
                )
              })),
            (data.sessions || []).length > 0 ? h('div', { style: { marginTop: '8px' } },
              h('button', { type: 'button', className: 'cw-btn link', onClick: props.goSessions }, t('ov.viewAll', { n: data.sessions.length }))
            ) : null
          )
        ),

        h(Section, {
          title: freeView === 'token' ? t('ov.freeTopToken', { n: freeModels.length }) : t('ov.freeTop', { n: freeModels.length }),
          hint: freeView === 'token' ? t('ov.freeTopTokenHint') : t('ov.freeTopHint'),
          extra: h('div', { className: 'cw-section-extra' },
            h('div', { className: 'cw-view-toggle', role: 'group', 'aria-label': t('ov.viewCost') + ' / ' + t('ov.viewToken') },
              h('button', { type: 'button', className: 'cw-view-btn' + (freeView === 'cost' ? ' active' : ''), 'aria-pressed': freeView === 'cost', onClick: function () { setFreeView('cost') } }, t('ov.viewCost')),
              h('button', { type: 'button', className: 'cw-view-btn' + (freeView === 'token' ? ' active' : ''), 'aria-pressed': freeView === 'token', onClick: function () { setFreeView('token') } }, t('ov.viewToken'))
            ),
            h('button', {
              type: 'button', className: 'cw-btn sm' + (addOpen ? ' active' : ''), 'aria-expanded': addOpen,
              onClick: function () { setAddOpen(!addOpen); setAddMsg(null) },
            }, t('ov.freeAdd'))
          ),
        },
          addMsg ? h('div', { className: 'cw-free-add-msg ' + (addMsg.ok ? 'ok' : 'err'), role: 'status' }, addMsg.text) : null,
          addOpen ? h('div', { className: 'cw-free-add' },
            h('p', { className: 'cw-free-add-hint' }, t('ov.freeAddHint')),
            addCandidates.length === 0
              ? h('p', { className: 'cw-free-add-hint' }, t('ov.freeAddNone'))
              : h('div', null,
                  h('div', { className: 'cw-free-add-label' }, t('ov.freeAddPick')),
                  h('div', { className: 'cw-free-add-list' }, addCandidates.map(function (m) {
                    const priceLabel = num(m.unpricedCalls) > 0 && num(m.cost) === 0 ? t('ov.unpricedBadge') : '¥' + fmtMoney(m.cost)
                    return h('button', {
                      key: m.key, type: 'button', className: 'cw-free-add-item', disabled: addBusy, title: m.key,
                      onClick: function () { submitFreeModel(m.key) },
                    }, m.key, h('small', null, priceLabel))
                  }))
                ),
            h('div', { className: 'cw-free-add-form' },
              h('input', {
                className: 'cw-input', type: 'text', value: manualKey, placeholder: t('ov.freeAddPlaceholder'), 'aria-label': t('ov.freeAddPlaceholder'),
                maxLength: 200, onChange: function (e) { setManualKey(e.target.value) },
                onKeyDown: function (e) { if (e.key === 'Enter') { e.preventDefault(); submitFreeModel(manualKey) } },
              }),
              h('button', { type: 'button', className: 'cw-btn primary sm', disabled: addBusy || !manualKey.trim(), onClick: function () { submitFreeModel(manualKey) } },
                addBusy ? t('ov.freeAddWorking') : t('ov.freeAddSubmit'))
            )
          ) : null,
          freeModels.length === 0 ? h('div', { className: 'cw-empty' }, t('ov.noFreeModels')) :
            h('div', null,
              h('div', { className: 'cw-free-total' },
                h('div', { className: 'cw-free-total-main' }, t('ov.freeTotal', { amount: fmtMoney(totals.freeSaved) })),
                h('div', { className: 'cw-muted cw-small' }, t('ov.freeTotalSub', { calls: fmtInt(totals.freeCalls), tokens: tk(totals.freeTokens) })),
                num(totals.freeUnknownCalls) > 0 ? h('div', { className: 'cw-free-note' }, t('ov.freeUnknown', { calls: fmtInt(totals.freeUnknownCalls), tokens: tk(totals.freeUnknownTokens) })) : null,
                num(totals.freeUnknownCalls) > 0 ? h('div', { className: 'cw-free-note hint' }, t('ov.freeUnknownHint')) : null
              ),
              h('div', { className: 'cw-kv' }, (freeView === 'token' ? tokenFreeModels : freeModels).map(function (m) {
                const saved = num(m.freeSaved)
                const freeTok = num(m.freeTokens)
                const isToken = freeView === 'token'
                const ratio = isToken ? freeTok / maxFreeTokens : (maxFreeSaved > 0 ? saved / maxFreeSaved : 0)
                const w = ratio > 0 ? Math.max(1, Math.round(ratio * 100)) : 0
                const share = num(totals.freeTokens) > 0 ? freeTok / num(totals.freeTokens) : 0
                return h('div', { key: m.key, className: 'cw-kv-row' },
                  h('div', { className: 'cw-kv-name', title: m.key },
                    h('div', { className: 'cw-free-name' },
                      h('span', { className: 'cw-free-name-text' }, m.key),
                      h(Badge, { tone: 'good' }, t('ov.freeBadge'))
                    ),
                    h('div', { className: 'cw-kv-sub', style: { marginLeft: 0 } },
                      isToken
                        ? t('ov.modelMeta', { calls: fmtInt(m.freeCalls), rate: fmtPct(m.cacheHitRate) })
                        : t('ov.freeItemMeta', { calls: fmtInt(m.freeCalls), tokens: tk(freeTok), rate: fmtPct(m.cacheHitRate) })
                    )
                  ),
                  h('div', { className: 'cw-kv-bar cw-free-bar' + (w > 0 ? '' : ' empty') }, w > 0 ? h('i', { style: { width: w + '%' } }) : null),
                  isToken
                    ? h('div', { className: 'cw-kv-val', title: fmtInt(freeTok) + ' token' }, tk(freeTok), h('span', { className: 'cw-kv-sub' }, fmtPct(share)))
                    : h('div', { className: 'cw-kv-val' }, saved > 0
                        ? t('ov.freeItemSaved', { amount: fmtMoney(saved) })
                        : h('span', { className: 'cw-muted' }, t('ov.freeItemUnknown')))
                )
              })),
              freeView === 'token' ? h('p', { className: 'cw-muted cw-small', style: { margin: '10px 0 0' } }, t('ov.freeTokenNote')) : null
            ),
          h('p', { className: 'cw-free-rule' }, t('ov.freeRule'))
        ),

        source.missing ? null : h('p', { className: 'cw-muted cw-small', style: { margin: 0 } },
          t('ov.scanInfo', { files: fmtInt(source.files), sessions: fmtInt(source.sessions), errors: fmtInt(source.errors) }) +
          (pricing.overrideCount > 0 ? t('ov.scanInfoOverrides', { n: pricing.overrideCount }) : '')
        )
      )
    }

    function PricingBanner(props) {
      const t = useT()
      const data = props.data || {}
      const p = data.pricing || {}
      const src = data.source || {}
      return h('div', null,
        h('div', { className: 'cw-banner' },
          h('p', null, h('b', null, t('pricing.bold')), t('pricing.text')),
          h('p', { className: 'cw-muted cw-small' }, t('pricing.freeByName')),
          h('p', { className: 'cw-muted cw-small' },
            t('pricing.configFile'), h('code', { className: 'cw-code' }, p.configPath || ''),
            p.configFound
              ? (num(p.overrideCount) > 0 ? t('pricing.loaded', { n: p.overrideCount }) : t('pricing.foundNone'))
              : t('pricing.notCreated')
          )
        ),
        p.error ? h('div', { className: 'cw-banner error', style: { marginTop: '8px' } },
          h('p', null, t('pricing.readError'), p.error)) : null,
        p.warnings && p.warnings.length > 0 ? h('div', { className: 'cw-banner warn', style: { marginTop: '8px' } },
          p.warnings.map(function (w, i) { return h('p', { key: i }, t('pricing.warnPrefix'), w) })) : null,
        num(src.errors) > 0 ? h('div', { className: 'cw-banner warn', style: { marginTop: '8px' } },
          h('p', null, t('pricing.srcErrors', { n: src.errors }))) : null,
        src.missing ? h('div', { className: 'cw-banner warn', style: { marginTop: '8px' } },
          h('p', null, t('pricing.missing'), h('code', { className: 'cw-code' }, src.dir || ''), t('pricing.missingAfter'))) : null
      )
    }

    // ---------- 会话列表 ----------

    function SessionsTab(props) {
      const t = useT()
      const lang = t.lang
      const tk = function (v) { return fmtTokens(v, lang) }
      const [query, setQuery] = useState('')
      const [sort, setSort] = useState('cost')
      const sessions = props.data.sessions || []

      const list = useMemo(function () {
        const q = query.trim().toLowerCase()
        const filtered = q ? sessions.filter(function (s) {
          return (sessionLabel(s, t) + ' ' + s.id + ' ' + (s.workspace || '') + ' ' + (s.cwd || '')).toLowerCase().indexOf(q) !== -1
        }) : sessions.slice()
        const cmp = {
          cost: function (a, b) { return num(b.cost) - num(a.cost) || num(b.updatedAt) - num(a.updatedAt) },
          recent: function (a, b) { return num(b.updatedAt) - num(a.updatedAt) || num(b.cost) - num(a.cost) },
          calls: function (a, b) { return num(b.modelCalls) - num(a.modelCalls) },
          tokens: function (a, b) { return num(b.totalTokens) - num(a.totalTokens) },
          tools: function (a, b) { return num(b.toolCalls) - num(a.toolCalls) },
        }
        return filtered.sort(cmp[sort] || cmp.cost)
      }, [sessions, query, sort, t])

      if (props.detailId) {
        return h(SessionDetailView, {
          id: props.detailId,
          loading: props.detailLoading,
          error: props.detailError,
          data: props.detailData,
          onBack: props.closeDetail,
          onRetry: function () { props.openSession(props.detailId) },
          openSession: props.openSession,
          onChanged: props.onChanged,
        })
      }

      return h('div', { className: 'cw-stack' },
        h('div', { className: 'cw-toolbar' },
          h('div', { className: 'cw-toolbar-group' },
            h('input', {
              className: 'cw-input', type: 'search', placeholder: t('sess.searchPlaceholder'), value: query,
              'aria-label': t('sess.searchAria'), onChange: function (e) { setQuery(e.target.value) },
            }),
            h('select', { className: 'cw-select', value: sort, 'aria-label': t('sess.sortAria'), onChange: function (e) { setSort(e.target.value) } },
              h('option', { value: 'cost' }, t('sess.sort.cost')),
              h('option', { value: 'recent' }, t('sess.sort.recent')),
              h('option', { value: 'calls' }, t('sess.sort.calls')),
              h('option', { value: 'tokens' }, t('sess.sort.tokens')),
              h('option', { value: 'tools' }, t('sess.sort.tools'))
            )
          ),
          h('span', { className: 'cw-muted cw-small' }, t('sess.showing', { shown: list.length, total: sessions.length }))
        ),
        list.length === 0
          ? h('div', { className: 'cw-card cw-empty' }, sessions.length === 0 ? t('sess.empty') : t('sess.noMatch'))
          : h('div', { className: 'cw-table-wrap' },
              h('table', { className: 'cw-table clickable' },
                h('thead', null, h('tr', null,
                  h('th', null, t('sess.col.session')),
                  h('th', { className: 'num' }, t('sess.col.calls')),
                  h('th', { className: 'num' }, t('sess.col.missInput')),
                  h('th', { className: 'num' }, t('sess.col.cacheHit')),
                  h('th', { className: 'num' }, t('sess.col.output')),
                  h('th', { className: 'num' }, t('sess.col.tools')),
                  h('th', { className: 'num' }, t('sess.col.cost'))
                )),
                h('tbody', null, list.map(function (s) {
                  return h('tr', {
                    key: s.id, tabIndex: 0, title: t('sess.rowTitle', { title: sessionLabel(s, t) }),
                    onClick: function () { props.openSession(s.id) },
                    onKeyDown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.openSession(s.id) } },
                  },
                    h('td', null,
                      h('div', { className: 'cw-sess-title', title: sessionLabel(s, t) }, sessionLabel(s, t)),
                      h('div', { className: 'cw-sess-sub', title: s.cwd || s.id },
                        fmtDate(s.updatedAt, false) + ' · ' + (s.workspace || t('common.workspaceUnknown')) + ' · ' + String(s.id || '').replace(/^session-/, '').slice(0, 8))
                    ),
                    h('td', { className: 'num' }, fmtInt(s.modelCalls)),
                    h('td', { className: 'num' }, tk(num(s.inputTokens) + num(s.cacheWriteTokens))),
                    h('td', { className: 'num' }, fmtPct(s.cacheHitRate)),
                    h('td', { className: 'num' }, tk(s.outputTokens)),
                    h('td', { className: 'num' }, fmtInt(s.toolCalls)),
                    h('td', { className: 'num' },
                      h('span', { style: { fontWeight: 600 } }, '¥' + fmtMoney(s.cost)),
                      num(s.unpricedCalls) > 0 ? h('div', { style: { marginTop: '2px' } }, h(Badge, { tone: 'warn' }, t('sess.unpricedBadge', { n: fmtInt(s.unpricedCalls) }))) : null
                    )
                  )
                }))
              )
            )
      )
    }

    // ---------- 单会话明细 ----------

    function SessionDetailView(props) {
      const t = useT()
      const lang = t.lang
      const tk = function (v) { return fmtTokens(v, lang) }
      const data = props.data
      const backBar = h('div', { className: 'cw-toolbar' },
        h('button', { type: 'button', className: 'cw-btn', onClick: props.onBack }, t('detail.back')),
        h('span', { className: 'cw-muted cw-small' }, t('detail.id'), h('span', { className: 'cw-mono' }, props.id))
      )

      if (props.loading && !data) {
        return h('div', { className: 'cw-stack' }, backBar, h('div', { className: 'cw-card' }, h(Loading, { text: t('detail.loading'), hint: t('detail.loadingHint') })))
      }
      if (props.error && !data) {
        return h('div', { className: 'cw-stack' }, backBar, h('div', { className: 'cw-card' }, h(ErrorBox, { title: t('detail.errorTitle'), message: props.error, onRetry: props.onRetry })))
      }
      if (!data || !data.session) return h('div', { className: 'cw-stack' }, backBar, h('div', { className: 'cw-card cw-empty' }, t('detail.notFound')))

      const s = data.session
      const suggestions = data.suggestions || []
      const prompt = promptTokens(s)
      const models = s.models || []
      const tools = s.tools || []
      const steps = s.steps || []
      const topSteps = steps.slice(0, 10)

      return h('div', { className: 'cw-stack' },
        backBar,
        h('div', { className: 'cw-detail-head' },
          h('h2', { className: 'cw-detail-title' }, sessionLabel(s, t)),
          h('div', { className: 'cw-detail-meta' },
            h('span', null, t('detail.workspace', { ws: s.workspace || t('common.workspaceUnknown') }), s.cwd ? ' (' + s.cwd + ')' : ''),
            h('span', null, t('detail.created', { time: fmtDate(s.createdAt) })),
            h('span', null, t('detail.updated', { time: fmtDate(s.updatedAt) }))
          ),
          h('div', { className: 'cw-detail-meta' },
            num(s.unpricedCalls) > 0 ? h(Badge, { tone: 'warn' }, t('detail.badgeUnpriced', { n: fmtInt(s.unpricedCalls) })) : null,
            num(s.usageMissing) > 0 ? h(Badge, { tone: 'neutral' }, t('detail.badgeNoUsage', { n: fmtInt(s.usageMissing) })) : null,
            num(s.retries) > 0 ? h(Badge, { tone: 'neutral' }, t('detail.badgeRetries', { n: fmtInt(s.retries) })) : null,
            num(s.failedAttempts) > 0 ? h(Badge, { tone: 'neutral' }, t('detail.badgeFailed', { n: fmtInt(s.failedAttempts) })) : null
          )
        ),

        h('div', { className: 'cw-cards' },
          h(Stat, {
            label: t('detail.cost'), value: '¥' + fmtMoney(s.cost), accent: true,
            sub: t('detail.pricedSub', { priced: fmtInt(s.pricedCalls), unpriced: fmtInt(s.unpricedCalls) }),
          }),
          h(Stat, {
            label: t('detail.modelCalls'), value: fmtInt(s.modelCalls),
            sub: t('detail.modelCallsSub', { retries: fmtInt(s.retries), failed: fmtInt(s.failedAttempts) }),
          }),
          h(Stat, {
            label: t('detail.cacheHit'), value: fmtPct(prompt > 0 ? num(s.cacheReadTokens) / prompt : 0),
            sub: t('detail.cacheSub', { hit: tk(s.cacheReadTokens), prompt: tk(prompt) }),
          }),
          h(Stat, {
            label: t('detail.toolCalls'), value: fmtInt(s.toolCalls),
            sub: t('detail.toolSub', { types: tools.length, dur: fmtDur(s.toolMs, t), errors: fmtInt(s.toolErrors) }),
          }),
          h(Stat, {
            label: t('detail.tokens'), value: tk(s.totalTokens),
            sub: t('detail.tokensSub', { miss: tk(num(s.inputTokens) + num(s.cacheWriteTokens)), out: tk(s.outputTokens) }),
          })
        ),

        h(Section, { title: t('detail.breakdownTitle'), hint: t('detail.breakdownHint') },
          h(CostBar, {
            parts: [
              { label: t('ov.partTool'), value: s.toolCost, cls: 'cw-seg-1' },
              { label: t('ov.partChat'), value: s.chatCost, cls: 'cw-seg-2' },
            ],
            ariaLabel: t('detail.breakdownAria'),
          })
        ),

        h('div', { className: 'cw-grid-2' },
          h(Section, { title: t('detail.modelsTitle'), hint: t('detail.modelsHint', { n: models.length }) },
            models.length === 0 ? h('div', { className: 'cw-empty' }, t('detail.noModels')) :
              h('div', { className: 'cw-table-wrap' },
                h('table', { className: 'cw-table' },
                  h('thead', null, h('tr', null, h('th', null, t('detail.col.model')), h('th', { className: 'num' }, t('detail.col.calls')), h('th', { className: 'num' }, t('detail.col.cost')))),
                  h('tbody', null, models.map(function (m) {
                    return h('tr', { key: m.key },
                      h('td', null,
                        h('div', { style: { fontWeight: 500, overflowWrap: 'anywhere' } }, m.key),
                        h('div', { className: 'cw-sess-sub', style: { maxWidth: 'none', whiteSpace: 'normal' } },
                          t('detail.modelMeta', { miss: tk(num(m.inputTokens) + num(m.cacheWriteTokens)), cache: tk(m.cacheReadTokens), out: tk(m.outputTokens) }) +
                          (num(m.unpricedCalls) > 0 ? t('detail.modelUnpriced', { n: fmtInt(m.unpricedCalls) }) : '') +
                          (num(m.freeCalls) > 0 ? (num(m.freeSaved) > 0 ? t('detail.modelFree', { amount: fmtMoney(m.freeSaved) }) : t('detail.modelFreeUnknown')) : '')
                        )
                      ),
                      h('td', { className: 'num' }, fmtInt(m.modelCalls)),
                      h('td', { className: 'num', style: { fontWeight: 600 } }, '¥' + fmtMoney(m.cost))
                    )
                  }))
                )
              )
          ),
          h(Section, { title: t('detail.toolsTitle'), hint: t('detail.toolsHint', { types: tools.length, cost: fmtMoney(s.toolCost) }) },
            tools.length === 0 ? h('div', { className: 'cw-empty' }, t('detail.noTools')) :
              h('div', { className: 'cw-table-wrap' },
                h('table', { className: 'cw-table' },
                  h('thead', null, h('tr', null,
                    h('th', null, t('detail.col.tool')), h('th', { className: 'num' }, t('detail.col.calls')), h('th', { className: 'num' }, t('detail.col.errors')), h('th', { className: 'num' }, t('detail.col.attrCost'))
                  )),
                  h('tbody', null, tools.map(function (tl) {
                    return h('tr', { key: tl.name },
                      h('td', null,
                        h('span', { style: { fontWeight: 500, overflowWrap: 'anywhere' } }, tl.name),
                        String(tl.name).indexOf('mcp__') === 0 ? ' ' : null,
                        String(tl.name).indexOf('mcp__') === 0 ? h(Badge, { tone: 'brand' }, t('tools.badgeMcp')) : null
                      ),
                      h('td', { className: 'num' }, fmtInt(tl.calls)),
                      h('td', { className: 'num' }, num(tl.errors) > 0 ? h('span', { style: { color: 'var(--cw-warn)' } }, fmtInt(tl.errors)) : '0'),
                      h('td', { className: 'num', style: { fontWeight: 600 } }, '¥' + fmtMoney(tl.cost))
                    )
                  }))
                )
              )
          )
        ),

        h(Section, {
          title: t('detail.stepsTitle'),
          hint: steps.length === 0 ? t('detail.stepsHintNone') : t('detail.stepsHint', { shown: topSteps.length, total: fmtInt(s.totalSteps || steps.length) }),
        },
          topSteps.length === 0 ? h('div', { className: 'cw-empty' }, t('detail.noSteps')) :
            h('div', { className: 'cw-table-wrap' },
              h('table', { className: 'cw-table' },
                h('thead', null, h('tr', null,
                  h('th', { className: 'num' }, t('detail.step.colIndex')),
                  h('th', null, t('detail.step.colStep')),
                  h('th', null, t('detail.step.colModel')),
                  h('th', { className: 'num' }, t('detail.step.colMissInput')),
                  h('th', { className: 'num' }, t('detail.step.colCacheRead')),
                  h('th', { className: 'num' }, t('detail.step.colOutput')),
                  h('th', null, t('detail.step.colTools')),
                  h('th', { className: 'num' }, t('detail.step.colCost'))
                )),
                h('tbody', null, topSteps.map(function (st, i) {
                  const uniq = Array.from(new Set(st.tools || []))
                  const toolText = uniq.length === 0 ? '—'
                    : uniq.length > 2 ? t('detail.step.toolsMore', { list: joinList(uniq.slice(0, 2), lang), n: uniq.length })
                    : joinList(uniq, lang)
                  const hasTurn = st.turn !== null && st.turn !== undefined && st.step !== null && st.step !== undefined
                  const stepText = hasTurn ? t('detail.step.label', { turn: st.turn, step: st.step }) : t('detail.step.single')
                  return h('tr', { key: st.key },
                    h('td', { className: 'num cw-muted' }, String(i + 1)),
                    h('td', { style: { whiteSpace: 'nowrap' } }, stepText),
                    h('td', { style: { overflowWrap: 'anywhere' } }, st.modelKey || '—'),
                    h('td', { className: 'num' }, tk(num(st.inputTokens) + num(st.cacheWriteTokens))),
                    h('td', { className: 'num' }, tk(st.cacheReadTokens)),
                    h('td', { className: 'num' }, tk(st.outputTokens)),
                    h('td', null,
                      h('div', { className: 'cw-step-tools', title: uniq.length > 0 ? joinList(uniq, lang) : '' }, toolText),
                      (st.tools || []).length > 0 && num(st.cost) > 0
                        ? h('div', { className: 'cw-sess-sub', style: { maxWidth: 'none' } }, t('detail.step.perTool', { share: fmtMoney(st.perToolShare), n: st.tools.length }))
                        : null
                    ),
                    h('td', { className: 'num' },
                      h('span', { style: { fontWeight: 600 } }, '¥' + fmtMoney(st.cost)),
                      st.priced === false ? h('div', { style: { marginTop: '2px' } }, h(Badge, { tone: 'warn' }, t('detail.step.unpriced'))) : null
                    )
                  )
                }))
              )
            )
        ),

        suggestions.length > 0 ? h(Section, { title: t('detail.tipsTitle'), hint: t('detail.tipsHint') },
          h('div', { className: 'cw-stack', style: { gap: '10px' } }, suggestions.map(function (sug) {
            return h(SuggestionCard, { key: sug.id, suggestion: sug, onOpenSession: props.openSession || null, onChanged: props.onChanged })
          }))
        ) : null
      )
    }

    // ---------- 工具与插件 ----------

    function ToolsTab(props) {
      const t = useT()
      const tools = props.data.tools || []
      const [query, setQuery] = useState('')
      const totals = props.data.totals || {}
      const list = useMemo(function () {
        const q = query.trim().toLowerCase()
        return q ? tools.filter(function (tl) { return String(tl.name).toLowerCase().indexOf(q) !== -1 }) : tools
      }, [tools, query])

      const attributed = tools.reduce(function (sum, tl) { return sum + num(tl.cost) }, 0)
      const maxCost = tools.reduce(function (m, tl) { return Math.max(m, num(tl.cost)) }, 0)

      return h('div', { className: 'cw-stack' },
        h('div', { className: 'cw-banner' },
          h('p', null,
            h('b', null, t('tools.bannerBold')), t('tools.bannerText'), t('tools.bannerText2')
          ),
          h('p', { className: 'cw-muted cw-small' },
            t('tools.bannerSmall', { n: tools.length, cost: fmtMoney(attributed) })
          )
        ),
        h('div', { className: 'cw-toolbar' },
          h('div', { className: 'cw-toolbar-group' },
            h('input', {
              className: 'cw-input', type: 'search', placeholder: t('tools.searchPlaceholder'), value: query,
              'aria-label': t('tools.searchAria'), onChange: function (e) { setQuery(e.target.value) },
            })
          ),
          h('span', { className: 'cw-muted cw-small' }, t('tools.showing', { shown: list.length, total: tools.length }))
        ),
        list.length === 0
          ? h('div', { className: 'cw-card cw-empty' }, tools.length === 0 ? t('tools.empty') : t('tools.noMatch'))
          : h('div', { className: 'cw-table-wrap' },
              h('table', { className: 'cw-table' },
                h('thead', null, h('tr', null,
                  h('th', { className: 'num' }, t('tools.col.index')),
                  h('th', null, t('tools.col.name')),
                  h('th', null, t('tools.col.kind')),
                  h('th', { className: 'num' }, t('tools.col.calls')),
                  h('th', { className: 'num' }, t('tools.col.errors')),
                  h('th', { className: 'num' }, t('tools.col.avg')),
                  h('th', { className: 'num' }, t('tools.col.sessions')),
                  h('th', { className: 'num' }, t('tools.col.attrCost')),
                  h('th', null, t('tools.col.share'))
                )),
                h('tbody', null, list.map(function (tl, i) {
                  const shareW = maxCost > 0 ? Math.max(0, Math.round(num(tl.cost) / maxCost * 100)) : 0
                  const errTone = num(tl.errorRate) >= 0.2 && num(tl.errors) >= 2
                  return h('tr', { key: tl.name },
                    h('td', { className: 'num cw-muted' }, String(i + 1)),
                    h('td', { style: { fontWeight: 600, overflowWrap: 'anywhere' } }, tl.name),
                    h('td', null, tl.kind === 'mcp' ? h(Badge, { tone: 'brand' }, t('tools.badgeMcp')) : h(Badge, { tone: 'outline' }, t('tools.badgeTool'))),
                    h('td', { className: 'num' }, fmtInt(tl.calls)),
                    h('td', { className: 'num' }, errTone
                      ? h('span', { style: { color: 'var(--cw-warn)', fontWeight: 600 } }, fmtInt(tl.errors) + ' (' + fmtPct(tl.errorRate) + ')')
                      : fmtInt(tl.errors) + (num(tl.calls) > 0 ? ' (' + fmtPct(tl.errorRate) + ')' : '')),
                    h('td', { className: 'num' }, fmtDur(tl.avgMs, t)),
                    h('td', { className: 'num' }, fmtInt(tl.sessions)),
                    h('td', { className: 'num', style: { fontWeight: 600 } }, '¥' + fmtMoney(tl.cost)),
                    h('td', null,
                      h('div', { className: 'cw-share-cell' },
                        h('div', { className: 'cw-kv-bar' }, h('i', { style: { width: shareW + '%' } })),
                        h('span', null, fmtPct(tl.share))
                      )
                    )
                  )
                }))
              )
            ),
        num(totals.cost) === 0 ? h('p', { className: 'cw-muted cw-small', style: { margin: 0 } }, t('tools.noCost')) : null
      )
    }

    // ---------- 优化建议 ----------

    function SuggestionsTab(props) {
      const t = useT()
      const list = props.data.suggestions || []
      return h('div', { className: 'cw-stack' },
        h('div', { className: 'cw-banner' },
          h('p', null, h('b', null, t('tips.bannerBold')), t('tips.bannerText'))
        ),
        list.length === 0
          ? h('div', { className: 'cw-card cw-empty' }, t('tips.empty'))
          : list.map(function (s) { return h(SuggestionCard, { key: s.id, suggestion: s, onOpenSession: props.openSession, onChanged: props.onChanged }) })
      )
    }

    // ---------- 设置 ----------

    // 下拉框可选项：以服务端给的列表为准；如果当前保存的值不在列表里（例如手动改过设置文件），补进去并保持升序。
    function optionList(options, current, fallback) {
      const source = Array.isArray(options) && options.length > 0 ? options : fallback
      const list = source.map(Number).filter(function (v) { return Number.isFinite(v) && v >= 0 })
      const cur = Number(current)
      if (Number.isFinite(cur) && cur >= 0 && list.indexOf(cur) === -1) list.push(cur)
      return list.sort(function (a, b) { return a - b })
    }

    function nativeName(code) {
      for (let i = 0; i < LANGS.length; i++) if (LANGS[i].code === code) return LANGS[i].native
      return code
    }

    function SettingsTab(props) {
      const t = useT()
      const settings = props.settings || DEFAULT_SETTINGS
      const meta = props.meta || {}
      const [form, setForm] = useState({ language: settings.language, refreshIntervalSec: settings.refreshIntervalSec, cacheTtlSec: settings.cacheTtlSec })
      const [saving, setSaving] = useState(false)
      const [status, setStatus] = useState(null) // { ok: true } | { ok: false, error }

      useEffect(function () {
        setForm({ language: settings.language, refreshIntervalSec: settings.refreshIntervalSec, cacheTtlSec: settings.cacheTtlSec })
      }, [settings])

      const refreshOptions = optionList(meta.options && meta.options.refreshIntervalSec, form.refreshIntervalSec, [0, 10, 15, 30, 60, 120, 300, 600])
      const ttlOptions = optionList(meta.options && meta.options.cacheTtlSec, form.cacheTtlSec, [0, 10, 30, 60, 120, 300])
      const defaults = meta.defaults || DEFAULT_SETTINGS

      const secText = function (value, zeroKey) {
        const v = num(value)
        if (v === 0) return t(zeroKey)
        if (v >= 60 && v % 60 === 0) return t('set.minute', { n: v / 60 })
        return t('set.second', { n: v })
      }

      const langText = function (language) {
        if (!language || language === 'auto') return t('set.langAuto') + ' (' + nativeName(t.lang) + ')'
        return nativeName(language) + ' (' + language + ')'
      }

      const setField = function (key) {
        return function (e) {
          const value = e.target.value
          setForm(function (prev) { const next = { ...prev }; next[key] = value; return next })
          setStatus(null)
        }
      }

      const save = async function (patch) {
        if (saving) return
        setSaving(true)
        setStatus(null)
        let result = null
        try { result = await props.onSave(patch) } catch (e) { result = { ok: false, error: String((e && e.message) || e) } }
        setSaving(false)
        if (result && result.ok) setStatus({ ok: true })
        else setStatus({ ok: false, error: (result && result.error) || '' })
      }

      const dirty = form.language !== settings.language ||
        num(form.refreshIntervalSec) !== num(settings.refreshIntervalSec) ||
        num(form.cacheTtlSec) !== num(settings.cacheTtlSec)

      const row = function (name, hint, control) {
        return h('div', { className: 'cw-set-row' },
          h('div', null,
            h('div', { className: 'cw-set-name' }, name),
            h('div', { className: 'cw-set-hint' }, hint)
          ),
          control
        )
      }

      return h('div', { className: 'cw-stack' },
        h('div', { className: 'cw-banner' }, h('p', null, t('set.intro'))),
        (meta.warnings || []).map(function (w, i) {
          return h('div', { key: i, className: 'cw-banner warn' }, h('p', null, w))
        }),
        meta.error ? h('div', { className: 'cw-banner warn' }, h('p', null, meta.error)) : null,

        h(Section, { title: t('set.title'), hint: t('set.current', { lang: langText(settings.language), refresh: secText(settings.refreshIntervalSec, 'set.refreshOff'), ttl: secText(settings.cacheTtlSec, 'set.ttlZero') }) },
          h('div', { className: 'cw-set' },
            row(t('set.language'), t('set.languageHint'),
              h('select', { className: 'cw-select', value: form.language, 'aria-label': t('set.language'), onChange: setField('language') },
                h('option', { value: 'auto' }, t('set.langAuto')),
                LANGS.map(function (l) { return h('option', { key: l.code, value: l.code }, l.native + ' (' + l.code + ')') })
              )
            ),
            row(t('set.refresh'), t('set.refreshHint'),
              h('select', { className: 'cw-select', value: String(form.refreshIntervalSec), 'aria-label': t('set.refresh'), onChange: setField('refreshIntervalSec') },
                refreshOptions.map(function (v) {
                  return h('option', { key: v, value: String(v) }, secText(v, 'set.refreshOff'))
                })
              )
            ),
            row(t('set.ttl'), t('set.ttlHint'),
              h('select', { className: 'cw-select', value: String(form.cacheTtlSec), 'aria-label': t('set.ttl'), onChange: setField('cacheTtlSec') },
                ttlOptions.map(function (v) {
                  return h('option', { key: v, value: String(v) }, secText(v, 'set.ttlZero'))
                })
              )
            ),
            h('div', { className: 'cw-set-actions' },
              h('button', {
                type: 'button', className: 'cw-btn primary', disabled: saving || !dirty,
                onClick: function () {
                  save({ language: form.language, refreshIntervalSec: num(form.refreshIntervalSec), cacheTtlSec: num(form.cacheTtlSec) })
                },
              }, saving ? t('set.saving') : t('set.save')),
              h('button', {
                type: 'button', className: 'cw-btn', disabled: saving,
                onClick: function () {
                  save({ language: defaults.language, refreshIntervalSec: defaults.refreshIntervalSec, cacheTtlSec: defaults.cacheTtlSec })
                },
              }, t('set.reset')),
              status && status.ok ? h('span', { className: 'cw-set-status' }, t('set.saved')) : null
            ),
            status && !status.ok
              ? h('div', { className: 'cw-banner error' }, h('p', null, t('set.invalid', { error: status.error || t('common.unknownError') })))
              : null,
            h('div', { className: 'cw-set-meta' },
              t('set.file'), meta.settingsPath ? h('code', { className: 'cw-code' }, meta.settingsPath) : '—'
            )
          )
        )
      )
    }

    // ---------- 主面板 ----------

    function Page() {
      const [locale, setLocale] = useState({ lang: 'zh-CN', messages: null })
      const [settings, setSettings] = useState(DEFAULT_SETTINGS)
      const [settingsMeta, setSettingsMeta] = useState({ defaults: DEFAULT_SETTINGS, options: {}, settingsPath: '', error: null, warnings: [] })
      const [booted, setBooted] = useState(false)
      const [overview, setOverview] = useState(null)
      const [loading, setLoading] = useState(true)
      const [refreshing, setRefreshing] = useState(false)
      const [error, setError] = useState('')
      const [tab, setTab] = useState('overview')
      const [detailId, setDetailId] = useState(null)
      const [detailData, setDetailData] = useState(null)
      const [detailLoading, setDetailLoading] = useState(false)
      const [detailError, setDetailError] = useState('')
      const overviewBusyRef = useRef(false)
      const detailIdRef = useRef(null)
      const langRef = useRef('zh-CN')
      const localeReqRef = useRef(0)
      const settingsRef = useRef(DEFAULT_SETTINGS)

      const t = useMemo(function () { return makeT(locale.lang, locale.messages) }, [locale])

      // 切换界面语言：按设置解析出实际语言（auto 时看浏览器 / 系统语言），拉取字典并更新侧栏名称。
      const applyLocale = useCallback(async function (language) {
        const target = resolveLang(language)
        langRef.current = target
        const req = ++localeReqRef.current
        let messages = null
        try { messages = await fetchMessages(target) } catch (e) { messages = null }
        if (req !== localeReqRef.current) return
        if (!messages && target !== 'zh-CN') {
          try { messages = await fetchMessages('zh-CN') } catch (e) { messages = null }
          if (req !== localeReqRef.current) return
        }
        i18n.set(target, messages)
        setLocale({ lang: target, messages: messages })
      }, [])

      const loadOverview = useCallback(async function (force, silent) {
        if (overviewBusyRef.current && !force) return
        overviewBusyRef.current = true
        const reqLang = langRef.current
        if (force) setRefreshing(true)
        else if (!silent) setLoading(true)
        let data = null
        let message = ''
        try {
          const res = await fetch(API + '/api/overview?lang=' + encodeURIComponent(reqLang) + (force ? '&refresh=1' : ''), { cache: 'no-store' })
          let json = null
          try { json = await res.json() } catch (e) { json = null }
          if (!res.ok || !json || json.ok !== true) throw new Error((json && json.error) || ('HTTP ' + res.status))
          data = json
        } catch (e) {
          message = String((e && e.message) || e)
        }
        overviewBusyRef.current = false
        if (force) setRefreshing(false)
        if (reqLang !== langRef.current) {
          // 等待期间切换了语言：丢弃旧语言的结果，按新语言重新拉取一次。
          loadOverview(false, true)
          return
        }
        setLoading(false)
        if (data) {
          setOverview(data)
          setError('')
        } else if (!silent) {
          setError(message)
        }
      }, [])

      const fetchDetail = useCallback(async function (id, silent) {
        if (!id) return
        detailIdRef.current = id
        if (!silent) {
          setDetailData(null)
          setDetailError('')
          setDetailLoading(true)
        }
        const reqLang = langRef.current
        let data = null
        let message = ''
        try {
          const res = await fetch(API + '/api/session?id=' + encodeURIComponent(id) + '&lang=' + encodeURIComponent(reqLang), { cache: 'no-store' })
          let json = null
          try { json = await res.json() } catch (e) { json = null }
          if (!res.ok || !json || json.ok !== true) throw new Error((json && json.error) || ('HTTP ' + res.status))
          data = json
        } catch (e) {
          message = String((e && e.message) || e)
        }
        if (detailIdRef.current !== id) return
        if (data) {
          setDetailData(data)
        } else if (!silent && reqLang === langRef.current) {
          setDetailError(message)
        }
        if (!silent) setDetailLoading(false)
        // 请求期间语言变了：用当前语言再取一次（有旧数据时静默替换，没有就重新走加载态）。
        if (reqLang !== langRef.current && detailIdRef.current === id) fetchDetail(id, data !== null)
      }, [])

      // 启动：先读设置，按设置的语言加载字典，再拉数据。
      useEffect(function () {
        let cancelled = false
        ;(async function () {
          let data = null
          try {
            const res = await fetch(API + '/api/settings', { cache: 'no-store' })
            let json = null
            try { json = await res.json() } catch (e) { json = null }
            if (res.ok && json && json.ok === true) data = json
          } catch (e) { data = null }
          if (cancelled) return
          if (data) {
            const next = { ...DEFAULT_SETTINGS, ...(data.settings || {}) }
            settingsRef.current = next
            setSettings(next)
            setSettingsMeta({
              defaults: data.defaults || DEFAULT_SETTINGS,
              options: data.options || {},
              settingsPath: data.settingsPath || '',
              error: data.error || null,
              warnings: data.warnings || [],
            })
          }
          await applyLocale(settingsRef.current.language)
          if (!cancelled) setBooted(true)
        })()
        return function () { cancelled = true }
      }, [applyLocale])

      useEffect(function () {
        if (booted) loadOverview(false, false)
      }, [booted, loadOverview])

      // 自动刷新：间隔来自设置（0 表示关闭）；只在页面可见时在后台静默刷新。
      useEffect(function () {
        const sec = num(settings.refreshIntervalSec)
        if (!booted || sec <= 0) return undefined
        const timer = setInterval(function () {
          if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
          loadOverview(false, true)
          if (detailIdRef.current) fetchDetail(detailIdRef.current, true)
        }, Math.min(sec, 3600) * 1000)
        return function () { clearInterval(timer) }
      }, [booted, settings.refreshIntervalSec, loadOverview, fetchDetail])

      const openSession = useCallback(function (id) {
        if (!id) return Promise.resolve()
        setTab('sessions')
        setDetailId(id)
        return fetchDetail(id, false)
      }, [fetchDetail])

      const closeDetail = useCallback(function () {
        detailIdRef.current = null
        setDetailId(null)
        setDetailData(null)
        setDetailError('')
        setDetailLoading(false)
      }, [])

      const handleRefresh = useCallback(async function () {
        const id = detailIdRef.current
        await loadOverview(true, false)
        if (id) fetchDetail(id, false)
      }, [loadOverview, fetchDetail])

      const saveSettings = useCallback(async function (patch) {
        const prevLanguage = settingsRef.current.language
        let data = null
        let failure = ''
        try {
          const res = await fetch(API + '/api/settings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(patch || {}),
            cache: 'no-store',
          })
          let json = null
          try { json = await res.json() } catch (e) { json = null }
          if (!res.ok || !json || json.ok !== true) {
            const details = json && Array.isArray(json.details) && json.details.length > 0 ? ' [' + json.details.join(', ') + ']' : ''
            failure = ((json && json.error) || ('HTTP ' + res.status)) + details
          } else {
            data = json
          }
        } catch (e) {
          failure = String((e && e.message) || e)
        }
        if (!data) return { ok: false, error: failure }
        const next = { ...DEFAULT_SETTINGS, ...(data.settings || {}) }
        settingsRef.current = next
        setSettings(next)
        setSettingsMeta(function (prev) {
          return {
            defaults: data.defaults || prev.defaults,
            options: data.options || prev.options,
            settingsPath: data.settingsPath || prev.settingsPath,
            error: data.error || null,
            warnings: data.warnings || [],
          }
        })
        if (next.language !== prevLanguage) {
          await applyLocale(next.language)
          // 有旧语言的请求还在路上的话，它回来时发现语言已变，会自动按新语言重拉；这里再主动拉一次。
          loadOverview(false, true)
          if (detailIdRef.current) fetchDetail(detailIdRef.current, true)
        }
        return { ok: true, settings: next }
      }, [applyLocale, loadOverview, fetchDetail])

      const root = function (children) {
        return h('div', { className: 'cw-root', 'data-plugin': 'dsh-cost-workbench' },
          h('style', null, STYLE_TEXT + '\n' + EXTRA_CSS),
          h(I18nContext.Provider, { value: t }, children)
        )
      }

      if (loading && !overview) {
        return root(h('div', { className: 'cw-page' },
          h('div', { className: 'cw-head' }, h('div', null, h('h1', { className: 'cw-title' }, t('app.nav')), h('p', { className: 'cw-sub' }, t('sub.loading')))),
          h('div', { className: 'cw-card' }, h(Loading, { text: t('loading.scan'), hint: t('loading.scanHint') }))
        ))
      }
      if (!overview) {
        return root(h('div', { className: 'cw-page' },
          h('div', { className: 'cw-head' }, h('div', null, h('h1', { className: 'cw-title' }, t('app.nav'))),
            h('div', { className: 'cw-actions' }, h('button', { type: 'button', className: 'cw-btn primary', onClick: function () { loadOverview(false, false) } }, t('common.retry')))
          ),
          h('div', { className: 'cw-card' }, h(ErrorBox, { title: t('error.pageTitle'), message: error || t('error.hostUnavailable'), onRetry: function () { loadOverview(false, false) } }))
        ))
      }

      const tabs = [
        { key: 'overview', label: t('nav.overview') },
        { key: 'sessions', label: t('nav.sessions'), count: (overview.sessions || []).length },
        { key: 'tools', label: t('nav.tools'), count: (overview.tools || []).length },
        { key: 'tips', label: t('nav.tips'), count: (overview.suggestions || []).length },
        { key: 'settings', label: t('nav.settings') },
      ]

      const switchTab = function (key) {
        // 点“会话”标签时留在当前明细；返回列表请用明细页的返回按钮。
        setTab(key)
      }

      return root(h('div', { className: 'cw-page' },
        h('div', { className: 'cw-head' },
          h('div', null,
            h('h1', { className: 'cw-title' }, t('app.nav')),
            h('p', { className: 'cw-sub' }, t('sub.main'))
          ),
          h('div', { className: 'cw-actions' },
            h('span', { className: 'cw-muted cw-small' }, t('header.updatedAt', { time: fmtDate(overview.generatedAt) })),
            h('button', { type: 'button', className: 'cw-btn primary', disabled: refreshing, onClick: handleRefresh, title: t('header.rescanTitle') }, refreshing ? t('header.rescanning') : t('header.rescan'))
          )
        ),

        error ? h('div', { className: 'cw-banner error' }, h('p', null, t('error.refreshFailed', { error: error }))) : null,

        h('div', { className: 'cw-tabs', role: 'tablist', 'aria-label': t('tabs.aria') },
          tabs.map(function (item) {
            const active = tab === item.key
            return h('button', {
              key: item.key, type: 'button', role: 'tab', 'aria-selected': active,
              className: 'cw-tab' + (active ? ' active' : ''), onClick: function () { switchTab(item.key) },
            },
              item.label,
              item.count !== undefined ? h('span', { className: 'cw-tab-count' }, fmtInt(item.count)) : null
            )
          })
        ),

        tab === 'overview' ? h(OverviewTab, {
          data: overview, openSession: openSession,
          goSessions: function () { setTab('sessions'); closeDetail() },
          onModelsChanged: function () { return loadOverview(false, true) },
        }) : null,
        tab === 'sessions' ? h(SessionsTab, {
          data: overview, openSession: openSession, closeDetail: closeDetail,
          detailId: detailId, detailData: detailData, detailLoading: detailLoading, detailError: detailError,
          onChanged: function () { return loadOverview(false, true) },
        }) : null,
        tab === 'tools' ? h(ToolsTab, { data: overview }) : null,
        tab === 'tips' ? h(SuggestionsTab, {
          data: overview, openSession: openSession,
          onChanged: function () { return loadOverview(false, true) },
        }) : null,
        tab === 'settings' ? h(SettingsTab, { settings: settings, meta: settingsMeta, onSave: saveSettings }) : null,

        h('div', { className: 'cw-foot' },
          t('foot.local') + ' · dsh-cost-workbench v' + VERSION + ' · ' +
          (num(overview.scanMs) > 0 ? t('foot.scanMs', { ms: Math.round(overview.scanMs) }) : t('foot.cached')) +
          (overview.source && overview.source.dir ? ' · ' + t('foot.dir', { dir: overview.source.dir }) : '')
        )
      ))
    }

    // ---------- 侧栏图标 ----------

    function Glyph(props) {
      const size = props && props.size ? props.size : 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
        style: { display: 'block' },
      },
        h('path', { d: 'M4 19.5h16' }),
        h('path', { d: 'M6.5 19.5v-6.5' }),
        h('path', { d: 'M11 19.5V8' }),
        h('path', { d: 'M15.5 19.5V11' }),
        h('path', { d: 'M20 19.5V4.5' })
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        // 侧栏入口：DSH 宿主按自己的界面语言从这份字典里取 nav；工作台内部的语言由设置决定（见 i18n.navLabel）。
        const hostDicts = { zh: { nav: NAV_NAMES['zh-CN'] }, en: { nav: NAV_NAMES.en } }
        ctx.effect(function () { return ctx.locale.register(NS, hostDicts) }, 'dsh-cost-workbench: dictionaries')

        ctx.slots.inject('sidebar.panellist', function () {
          return ctx.slots.register({
            name: 'sidebar.panellist',
            id: 'cost-workbench',
            order: 32,
            label: function () { return i18n.navLabel() },
            locale: NS,
            inject: function () { return {} },
          }, Glyph)
        })

        ctx.slots.inject('main', function () {
          return ctx.slots.register({
            name: 'main',
            key: 'cost-workbench',
            locale: NS,
            inject: function () { return {} },
          }, Page)
        })
      },
    }
  },
})
