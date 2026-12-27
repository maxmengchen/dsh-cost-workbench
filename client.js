/* global window, fetch, document */
/**
 * 费用工作台（dsh-cost-workbench）客户端：侧栏入口 + 主面板。
 * 通过 window.__ModuleLoader__.load 注册，不依赖构建步骤；所有界面用 React.createElement 生成。
 * 数据来自同源宿主路由 /dsh-cost-workbench/api/*。
 */
window.__ModuleLoader__.load({
  id: 'dsh-cost-workbench',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useCallback, useRef } = React

    const NS = 'dsh-cost-workbench'
    const API = '/dsh-cost-workbench'
    const STYLE_TEXT = "\n.cw-root, .cw-root * { box-sizing: border-box; }\n.cw-root {\n  --cw-bg: var(--dsw-alias-bg-base, #ffffff);\n  --cw-panel: var(--dsw-alias-bg-layer-1, #f7f7f5);\n  --cw-panel-2: var(--dsw-alias-bg-layer-2, #eeeeea);\n  --cw-text: var(--dsw-alias-label-primary, #1f2328);\n  --cw-muted: var(--dsw-alias-label-secondary, #667085);\n  --cw-border: var(--dsw-alias-border-l1, rgba(120, 120, 120, 0.24));\n  --cw-border-2: var(--dsw-alias-border-l2, rgba(120, 120, 120, 0.4));\n  --cw-brand: var(--dsw-alias-brand-primary, #2563eb);\n  --cw-hover: var(--dsw-alias-interactive-bg-hover, rgba(120, 120, 120, 0.1));\n  --cw-good: var(--dsw-alias-state-success-primary, #15803d);\n  --cw-warn: var(--dsw-alias-state-warn-primary, #b45309);\n  --cw-bad: var(--dsw-alias-state-error-primary, #dc2626);\n  --cw-mono: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);\n  height: 100%;\n  overflow: auto;\n  background: var(--cw-bg);\n  color: var(--cw-text);\n  font-family: inherit;\n  font-size: 14px;\n  line-height: 1.55;\n}\n.cw-page { max-width: 1180px; margin: 0 auto; padding: 24px 24px 64px; display: flex; flex-direction: column; gap: 16px; }\n.cw-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }\n.cw-title { margin: 0; font-size: 24px; line-height: 1.25; font-weight: 700; letter-spacing: -0.01em; }\n.cw-sub { margin: 6px 0 0; color: var(--cw-muted); font-size: 13px; }\n.cw-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }\n.cw-btn {\n  display: inline-flex; align-items: center; gap: 6px; padding: 7px 14px; border-radius: 8px;\n  border: 1px solid var(--cw-border-2); background: var(--cw-bg); color: var(--cw-text);\n  font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap;\n}\n.cw-btn:hover:not(:disabled) { background: var(--cw-hover); }\n.cw-btn:disabled { opacity: 0.55; cursor: default; }\n.cw-btn.primary { background: var(--cw-brand); border-color: var(--cw-brand); color: #fff; }\n.cw-btn.primary:hover:not(:disabled) { background: var(--cw-brand); filter: brightness(1.06); }\n.cw-btn.link { border: none; background: transparent; color: var(--cw-brand); padding: 0; border-radius: 0; }\n.cw-btn.link:hover { background: transparent; text-decoration: underline; }\n.cw-card { background: var(--cw-panel); border: 1px solid var(--cw-border); border-radius: 12px; padding: 14px 16px; min-width: 0; }\n.cw-card.flat { background: transparent; }\n.cw-card-title { margin: 0 0 10px; font-size: 14px; font-weight: 600; display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; }\n.cw-card-hint { font-size: 12px; color: var(--cw-muted); font-weight: 400; }\n.cw-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(158px, 1fr)); gap: 12px; }\n.cw-stat { display: flex; flex-direction: column; gap: 3px; }\n.cw-stat-label { font-size: 12px; color: var(--cw-muted); }\n.cw-stat-value { font-size: 23px; font-weight: 700; line-height: 1.25; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; overflow-wrap: anywhere; }\n.cw-stat-sub { font-size: 12px; color: var(--cw-muted); line-height: 1.45; }\n.cw-stat.accent { background: var(--cw-bg); border-color: var(--cw-border-2); }\n.cw-stat.accent .cw-stat-value { color: var(--cw-brand); }\n.cw-banner { border: 1px solid var(--cw-border); border-left: 3px solid var(--cw-brand); border-radius: 10px; background: var(--cw-panel); padding: 11px 14px; font-size: 13px; color: var(--cw-text); }\n.cw-banner.warn { border-left-color: var(--cw-warn); }\n.cw-banner.error { border-left-color: var(--cw-bad); }\n.cw-banner p { margin: 0; }\n.cw-banner p + p { margin-top: 5px; }\n.cw-muted { color: var(--cw-muted); }\n.cw-small { font-size: 12px; }\n.cw-mono { font-family: var(--cw-mono); font-size: 12px; }\n.cw-code { font-family: var(--cw-mono); font-size: 12px; background: var(--cw-panel-2); padding: 1px 5px; border-radius: 4px; overflow-wrap: anywhere; word-break: break-word; }\n.cw-tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--cw-border); overflow-x: auto; }\n.cw-tab {\n  border: none; background: transparent; color: var(--cw-muted); font: inherit; font-size: 14px; padding: 9px 14px;\n  cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px;\n}\n.cw-tab:hover { color: var(--cw-text); }\n.cw-tab.active { color: var(--cw-brand); border-bottom-color: var(--cw-brand); font-weight: 600; }\n.cw-tab-count { font-size: 11px; font-weight: 500; padding: 0 6px; border-radius: 999px; background: var(--cw-panel-2); color: var(--cw-muted); line-height: 18px; }\n.cw-tab.active .cw-tab-count { background: color-mix(in srgb, var(--cw-brand) 14%, transparent); color: var(--cw-brand); }\n.cw-grid-2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; align-items: start; }\n.cw-stack { display: flex; flex-direction: column; gap: 16px; min-width: 0; }\n.cw-bar { display: flex; height: 12px; border-radius: 6px; overflow: hidden; background: var(--cw-panel-2); }\n.cw-bar-seg { height: 100%; }\n.cw-seg-1 { background: var(--cw-brand); }\n.cw-seg-2 { background: color-mix(in srgb, var(--cw-good) 78%, var(--cw-panel-2)); }\n.cw-seg-3 { background: var(--cw-warn); }\n.cw-legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 10px; font-size: 13px; }\n.cw-legend-item { display: inline-flex; align-items: center; gap: 6px; }\n.cw-dot { width: 9px; height: 9px; border-radius: 2px; flex: none; }\n.cw-kv { display: flex; flex-direction: column; gap: 9px; }\n.cw-kv-row { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(60px, 1fr) auto; align-items: center; gap: 10px; font-size: 13px; }\n.cw-kv-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }\n.cw-kv-bar { height: 7px; border-radius: 4px; background: var(--cw-panel-2); overflow: hidden; }\n.cw-kv-bar > i { display: block; height: 100%; border-radius: 4px; background: var(--cw-brand); }\n.cw-kv-val { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }\n.cw-kv-sub { color: var(--cw-muted); font-size: 12px; margin-left: 4px; }\n.cw-chart-wrap { overflow-x: auto; padding-bottom: 2px; }\n.cw-chart { display: flex; align-items: stretch; gap: 6px; height: 150px; min-width: 520px; padding-top: 6px; }\n.cw-day { flex: 1 1 0; min-width: 20px; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 5px; height: 100%; }\n.cw-day-bar { width: 100%; max-width: 34px; border-radius: 4px 4px 2px 2px; background: var(--cw-brand); min-height: 2px; opacity: 0.86; }\n.cw-day:hover .cw-day-bar { opacity: 1; }\n.cw-day-label { font-size: 10px; color: var(--cw-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }\n.cw-toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; }\n.cw-toolbar-group { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }\n.cw-input, .cw-select {\n  font: inherit; font-size: 13px; color: var(--cw-text); background: var(--cw-bg); border: 1px solid var(--cw-border-2);\n  border-radius: 8px; padding: 7px 10px; min-height: 34px;\n}\n.cw-input { width: 260px; max-width: 100%; }\n.cw-input:focus, .cw-select:focus { outline: 2px solid color-mix(in srgb, var(--cw-brand) 35%, transparent); outline-offset: 1px; }\n.cw-table-wrap { overflow-x: auto; border: 1px solid var(--cw-border); border-radius: 12px; background: var(--cw-panel); }\n.cw-table { width: 100%; border-collapse: collapse; font-size: 13px; }\n.cw-table th {\n  text-align: left; font-weight: 500; font-size: 12px; color: var(--cw-muted); padding: 9px 12px; white-space: nowrap;\n  border-bottom: 1px solid var(--cw-border); background: color-mix(in srgb, var(--cw-panel-2) 55%, transparent);\n}\n.cw-table td { padding: 9px 12px; border-bottom: 1px solid var(--cw-border); vertical-align: middle; }\n.cw-table tr:last-child td { border-bottom: none; }\n.cw-table td.num, .cw-table th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }\n.cw-table.clickable tbody tr { cursor: pointer; }\n.cw-table.clickable tbody tr:hover, .cw-table.clickable tbody tr:focus-visible { background: var(--cw-hover); outline: none; }\n.cw-sess-title { font-weight: 600; max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.cw-sess-sub { font-size: 12px; color: var(--cw-muted); margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 320px; }\n.cw-badge { display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px; font-size: 11px; line-height: 18px; white-space: nowrap; border: 1px solid transparent; font-weight: 500; }\n.cw-badge.neutral { background: var(--cw-panel-2); color: var(--cw-muted); }\n.cw-badge.brand { background: color-mix(in srgb, var(--cw-brand) 12%, transparent); color: var(--cw-brand); }\n.cw-badge.good { background: color-mix(in srgb, var(--cw-good) 13%, transparent); color: var(--cw-good); }\n.cw-badge.warn { background: color-mix(in srgb, var(--cw-warn) 15%, transparent); color: var(--cw-warn); }\n.cw-badge.bad { background: color-mix(in srgb, var(--cw-bad) 12%, transparent); color: var(--cw-bad); }\n.cw-badge.outline { border-color: var(--cw-border-2); color: var(--cw-muted); }\n.cw-tip { display: flex; gap: 12px; align-items: flex-start; background: var(--cw-panel); border: 1px solid var(--cw-border); border-left: 4px solid var(--cw-border-2); border-radius: 12px; padding: 13px 16px; }\n.cw-tip.high { border-left-color: var(--cw-bad); }\n.cw-tip.medium { border-left-color: var(--cw-warn); }\n.cw-tip.low { border-left-color: var(--cw-brand); }\n.cw-tip.info { border-left-color: var(--cw-muted); }\n.cw-tip-body { flex: 1 1 auto; min-width: 0; }\n.cw-tip-top { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; margin-bottom: 5px; }\n.cw-tip-title { margin: 0 0 4px; font-size: 15px; font-weight: 600; line-height: 1.4; }\n.cw-tip-text { margin: 0; font-size: 13px; color: var(--cw-text); opacity: 0.88; overflow-wrap: anywhere; }\n.cw-tip-action { margin: 7px 0 0; font-size: 13px; color: var(--cw-muted); overflow-wrap: anywhere; }\n.cw-tip-action b { color: var(--cw-text); font-weight: 600; }\n.cw-tip-foot { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; margin-top: 9px; }\n.cw-tip-impact { font-size: 12px; color: var(--cw-muted); }\n.cw-tip-impact b { color: var(--cw-text); font-weight: 600; }\n.cw-detail-head { display: flex; flex-direction: column; gap: 6px; }\n.cw-detail-title { margin: 0; font-size: 20px; font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; }\n.cw-detail-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 12px; color: var(--cw-muted); align-items: center; }\n.cw-empty { text-align: center; padding: 36px 16px; color: var(--cw-muted); }\n.cw-center { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; min-height: 50vh; text-align: center; padding: 24px; }\n.cw-spinner { width: 22px; height: 22px; border-radius: 50%; border: 2px solid var(--cw-border-2); border-top-color: var(--cw-brand); animation: cw-spin 0.8s linear infinite; }\n@keyframes cw-spin { to { transform: rotate(360deg); } }\n@media (prefers-reduced-motion: reduce) { .cw-spinner { animation: none; } }\n.cw-foot { color: var(--cw-muted); font-size: 12px; padding-top: 2px; overflow-wrap: anywhere; }\n@media (max-width: 860px) {\n  .cw-grid-2 { grid-template-columns: minmax(0, 1fr); }\n}\n@media (max-width: 720px) {\n  .cw-page { padding: 16px 12px 48px; gap: 12px; }\n  .cw-title { font-size: 20px; }\n  .cw-cards { grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }\n  .cw-card { padding: 12px; }\n  .cw-stat-value { font-size: 20px; }\n  .cw-kv-row { grid-template-columns: minmax(0, 1.2fr) minmax(40px, 0.8fr) auto; gap: 8px; }\n  .cw-input { width: 100%; }\n  .cw-toolbar-group { width: 100%; }\n  .cw-sess-title, .cw-sess-sub { max-width: 220px; }\n}\n\n.cw-row-btn { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 12px; width: 100%; padding: 8px 10px; border: none; border-radius: 8px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }\n.cw-row-btn:hover, .cw-row-btn:focus-visible { background: var(--cw-hover); outline: none; }\n.cw-row-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }\n.cw-row-meta { white-space: nowrap; font-size: 12px; color: var(--cw-muted); font-variant-numeric: tabular-nums; }\n.cw-row-cost { white-space: nowrap; font-weight: 600; font-variant-numeric: tabular-nums; min-width: 82px; text-align: right; }\n.cw-share-cell { display: flex; align-items: center; gap: 8px; min-width: 128px; }\n.cw-share-cell .cw-kv-bar { flex: 1 1 auto; min-width: 40px; }\n.cw-share-cell span { flex: none; width: 46px; text-align: right; font-size: 12px; color: var(--cw-muted); font-variant-numeric: tabular-nums; }\n.cw-step-tools { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.cw-sep { height: 1px; background: var(--cw-border); margin: 2px 0; }\n@media (max-width: 720px) {\n  .cw-row-btn { grid-template-columns: minmax(0, 1fr) auto; }\n  .cw-row-meta { display: none; }\n}\n"

    const DICTIONARIES = {
      zh: { nav: '费用工作台' },
      en: { nav: 'Cost Workbench' },
    }

    // ---------- 格式化 ----------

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

    function fmtTokens(value) {
      const v = num(value)
      if (Math.abs(v) >= 1e8) return (v / 1e8).toFixed(2) + ' 亿'
      if (Math.abs(v) >= 1e4) return (v / 1e4).toFixed(1) + ' 万'
      return fmtInt(v)
    }

    function fmtPct(value) {
      const p = num(value) * 100
      if (p > 0 && p < 0.1) return '<0.1%'
      return p.toFixed(1) + '%'
    }

    function fmtDur(ms) {
      const v = num(ms)
      if (v < 1000) return Math.round(v) + ' ms'
      if (v < 60000) return (v / 1000).toFixed(1) + ' 秒'
      return (v / 60000).toFixed(1) + ' 分钟'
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

    function sessionLabel(session) {
      return session.title || '未命名会话'
    }

    function promptTokens(session) {
      return num(session.inputTokens) + num(session.cacheReadTokens) + num(session.cacheWriteTokens)
    }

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
      const head = props.title ? h('h3', { className: 'cw-card-title' },
        h('span', null, props.title),
        props.hint ? h('span', { className: 'cw-card-hint' }, props.hint) : null
      ) : null
      return h('section', { className: 'cw-card' + (props.flat ? ' flat' : '') }, head, props.children)
    }

    function CostBar(props) {
      const parts = props.parts || []
      const total = parts.reduce(function (sum, p) { return sum + num(p.value) }, 0)
      if (total <= 0) return h('div', { className: 'cw-muted cw-small' }, '暂无已定价费用可拆分。')
      return h('div', null,
        h('div', { className: 'cw-bar', role: 'img', 'aria-label': props.ariaLabel || '费用构成' },
          parts.filter(function (p) { return num(p.value) > 0 }).map(function (p) {
            return h('div', {
              key: p.label,
              className: 'cw-bar-seg ' + (p.cls || ''),
              style: { width: (num(p.value) / total * 100).toFixed(2) + '%' },
              title: p.label + '：¥' + fmtMoney(p.value) + '（' + fmtPct(num(p.value) / total) + '）',
            })
          })
        ),
        h('div', { className: 'cw-legend' }, parts.map(function (p) {
          return h('span', { key: p.label, className: 'cw-legend-item' },
            h('i', { className: 'cw-dot ' + (p.cls || '') }),
            p.label, ' ',
            h('b', null, '¥' + fmtMoney(p.value)),
            h('span', { className: 'cw-muted' }, '（' + fmtPct(num(p.value) / total) + '）')
          )
        }))
      )
    }

    function Loading(props) {
      return h('div', { className: 'cw-center' },
        h('div', { className: 'cw-spinner' }),
        h('div', null, props.text || '加载中…'),
        props.hint ? h('div', { className: 'cw-muted cw-small' }, props.hint) : null
      )
    }

    function ErrorBox(props) {
      return h('div', { className: 'cw-center' },
        h('div', { className: 'cw-banner error' }, h('p', null, props.title || '加载失败'), h('p', { className: 'cw-small' }, props.message || '未知错误')),
        props.onRetry ? h('button', { type: 'button', className: 'cw-btn primary', onClick: props.onRetry }, '重试') : null
      )
    }

    var SEVERITY_LABELS = { high: '高优先级', medium: '中优先级', low: '低优先级', info: '提示' }
    var SEVERITY_TONES = { high: 'bad', medium: 'warn', low: 'brand', info: 'neutral' }
    var KIND_LABELS = {
      'expensive-step': '单步费用',
      'low-cache': '缓存命中',
      'unpriced': '未定价模型',
      'reference-pricing': '估算口径',
      'concentration': '费用集中',
      'tool-cost': '工具归因',
      'tool-calls': '调用频率',
      'tool-errors': '工具失败',
      'retries': '模型重试',
    }

    function SuggestionCard(props) {
      const s = props.suggestion
      return h('div', { className: 'cw-tip ' + (s.severity || 'info') },
        h('div', { className: 'cw-tip-body' },
          h('div', { className: 'cw-tip-top' },
            h(Badge, { tone: SEVERITY_TONES[s.severity] || 'neutral' }, SEVERITY_LABELS[s.severity] || '提示'),
            h(Badge, { tone: 'outline' }, KIND_LABELS[s.kind] || s.kind || '建议'),
            num(s.impact) > 0 ? h('span', { className: 'cw-tip-impact' }, (s.impactLabel || '涉及费用') + ' ', h('b', null, '¥' + fmtMoney(s.impact))) : null
          ),
          h('h4', { className: 'cw-tip-title' }, s.title || ''),
          h('p', { className: 'cw-tip-text' }, s.detail || ''),
          s.action ? h('p', { className: 'cw-tip-action' }, h('b', null, '怎么做：'), s.action) : null,
          s.sessionId && props.onOpenSession ? h('div', { className: 'cw-tip-foot' },
            h('button', { type: 'button', className: 'cw-btn link', onClick: function () { props.onOpenSession(s.sessionId) } }, '查看该会话 →')
          ) : null
        )
      )
    }

    // ---------- 总览 ----------

    function OverviewTab(props) {
      const data = props.data
      const totals = data.totals || {}
      const source = data.source || {}
      const pricing = data.pricing || {}
      const models = data.models || []
      const topModels = models.slice(0, 8)
      const maxModelCost = topModels.length > 0 ? Math.max(1e-9, num(topModels[0].cost)) : 1
      const topSessions = useMemo(function () {
        return (data.sessions || []).slice().sort(function (a, b) { return num(b.cost) - num(a.cost) || num(b.updatedAt) - num(a.updatedAt) }).slice(0, 5)
      }, [data.sessions])
      const days = (data.days || []).slice(-14)
      const maxDayCost = days.reduce(function (m, d) { return Math.max(m, num(d.cost)) }, 0)
      const prompt = num(totals.inputTokens) + num(totals.cacheReadTokens) + num(totals.cacheWriteTokens)
      const unpricedModels = models.filter(function (m) { return num(m.unpricedCalls) > 0 }).length

      return h('div', { className: 'cw-stack' },
        h(PricingBanner, { data: data }),

        h('div', { className: 'cw-cards' },
          h(Stat, {
            label: '估算总费用（CNY）', value: '¥' + fmtMoney(totals.cost), accent: true,
            sub: '已定价 ' + fmtInt(totals.pricedCalls) + ' 次 · 未定价 ' + fmtInt(totals.unpricedCalls) + ' 次',
            title: '按日志 token × 单价估算，不是账单',
          }),
          h(Stat, {
            label: '会话', value: fmtInt(totals.sessions),
            sub: '有费用 ' + fmtInt(totals.sessionsWithCost) + ' 个 · 共 ' + fmtInt(totals.steps) + ' 步',
          }),
          h(Stat, {
            label: '模型调用', value: fmtInt(totals.modelCalls),
            sub: '重试 ' + fmtInt(totals.retries) + ' 次 · 无 usage ' + fmtInt(totals.usageMissing) + ' 次',
          }),
          h(Stat, {
            label: '缓存命中率', value: fmtPct(totals.cacheHitRate),
            sub: '命中 ' + fmtTokens(totals.cacheReadTokens) + ' / 输入 ' + fmtTokens(prompt),
          }),
          h(Stat, {
            label: '工具调用', value: fmtInt(totals.toolCalls),
            sub: '归因费用 ¥' + fmtMoney(totals.toolCost) + '（' + fmtPct(totals.toolCostShare) + '）',
            title: '归因费用 = 发起该工具调用的那一步模型费用，按同一步的工具调用数均摊；不是工具自身的收费',
          }),
          h(Stat, {
            label: '未定价 token 占比', value: fmtPct(totals.unpricedTokenShare),
            sub: unpricedModels + ' 个模型 · ' + fmtTokens(totals.unpricedTokens) + ' token 未计入费用',
          })
        ),

        h('div', { className: 'cw-grid-2' },
          h(Section, { title: '费用构成', hint: '按“步骤是否调用工具”拆分' },
            h(CostBar, {
              parts: [
                { label: '工具 / 插件归因', value: totals.toolCost, cls: 'cw-seg-1' },
                { label: '对话生成（无工具步骤）', value: totals.chatCost, cls: 'cw-seg-2' },
              ],
              ariaLabel: '费用构成：工具归因与对话生成',
            }),
            h('p', { className: 'cw-muted cw-small', style: { margin: '10px 0 0' } },
              '工具归因 = 发起该工具调用的那一步模型费用，同一步有多个工具调用时均摊；没有工具调用的步骤归入“对话生成”。这只是归因口径，不是工具本身的收费。')
          ),
          h(Section, { title: '每日估算费用', hint: days.length > 0 ? '最近 ' + days.length + ' 个有记录的日期 · 北京时间' : '暂无数据' },
            days.length === 0 ? h('div', { className: 'cw-empty' }, '还没有带 usage 的记录。') :
              h('div', { className: 'cw-chart-wrap' },
                h('div', { className: 'cw-chart', role: 'img', 'aria-label': '每日估算费用柱状图' },
                  days.map(function (d) {
                    const cost = num(d.cost)
                    const height = cost > 0 && maxDayCost > 0 ? Math.max(4, Math.round(cost / maxDayCost * 86)) + '%' : '2px'
                    return h('div', {
                      key: d.day, className: 'cw-day',
                      title: d.day + '：¥' + fmtMoney(cost) + ' · ' + fmtTokens(d.tokens) + ' token · ' + fmtInt(d.modelCalls) + ' 次模型调用' + (d.unpricedCalls > 0 ? ' · 其中 ' + d.unpricedCalls + ' 次未定价' : ''),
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
          h(Section, { title: '模型费用 Top ' + topModels.length, hint: '条长按该模型费用相对最高者' },
            topModels.length === 0 ? h('div', { className: 'cw-empty' }, '暂无模型记录。') :
              h('div', { className: 'cw-kv' }, topModels.map(function (m) {
                const w = Math.max(1, Math.round(num(m.cost) / maxModelCost * 100))
                return h('div', { key: m.key, className: 'cw-kv-row' },
                  h('div', { className: 'cw-kv-name', title: m.key },
                    h('div', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, m.key),
                    h('div', { className: 'cw-kv-sub', style: { marginLeft: 0 } },
                      fmtInt(m.modelCalls) + ' 次 · 缓存命中 ' + fmtPct(m.cacheHitRate) + (num(m.unpricedCalls) > 0 ? ' · 未定价 ' + fmtInt(m.unpricedCalls) + ' 次' : '')
                    )
                  ),
                  h('div', { className: 'cw-kv-bar' }, h('i', { style: { width: w + '%' } })),
                  h('div', { className: 'cw-kv-val' }, '¥' + fmtMoney(m.cost), h('span', { className: 'cw-kv-sub' }, fmtPct(m.share)))
                )
              })),
            models.length > topModels.length ? h('p', { className: 'cw-muted cw-small', style: { margin: '10px 0 0' } }, '共 ' + models.length + ' 个模型/渠道组合，其余的在“会话”里逐个查看。') : null
          ),
          h(Section, { title: '最贵的会话 Top ' + topSessions.length, hint: '点击查看该会话的费用明细' },
            topSessions.length === 0 ? h('div', { className: 'cw-empty' }, '暂无会话。') :
              h('div', { className: 'cw-stack', style: { gap: '2px' } }, topSessions.map(function (s) {
                return h('button', { key: s.id, type: 'button', className: 'cw-row-btn', onClick: function () { props.openSession(s.id) }, title: s.title || s.id },
                  h('span', { className: 'cw-row-name' }, sessionLabel(s)),
                  h('span', { className: 'cw-row-meta' }, fmtInt(s.modelCalls) + ' 次调用 · ' + fmtInt(s.toolCalls) + ' 次工具'),
                  h('span', { className: 'cw-row-cost' }, '¥' + fmtMoney(s.cost))
                )
              })),
            (data.sessions || []).length > 0 ? h('div', { style: { marginTop: '8px' } },
              h('button', { type: 'button', className: 'cw-btn link', onClick: props.goSessions }, '查看全部 ' + data.sessions.length + ' 个会话 →')
            ) : null
          )
        ),

        source.missing ? null : h('p', { className: 'cw-muted cw-small', style: { margin: 0 } },
          '当前扫描：' + fmtInt(source.files) + ' 个会话文件，' + fmtInt(source.sessions) + ' 个会话，读取失败 ' + fmtInt(source.errors) + ' 个' +
          (pricing.overrideCount > 0 ? ' · 自定义单价 ' + pricing.overrideCount + ' 条' : '')
        )
      )
    }

    function PricingBanner(props) {
      const data = props.data || {}
      const p = data.pricing || {}
      const src = data.source || {}
      return h('div', null,
        h('div', { className: 'cw-banner' },
          h('p', null,
            h('b', null, '估算口径：费用 = 日志 token × 单价，单位为人民币，不是账单。'),
            ' 内置单价是 DeepSeek 官方峰谷参考价，只按模型族套用，第三方渠道的实际扣费可能不同；未定价模型只统计 token，不按 0 元计入。价格表最后核对：2026-12。'
          ),
          h('p', { className: 'cw-muted cw-small' },
            '自定义单价文件：', h('code', { className: 'cw-code' }, p.configPath || ''),
            p.configFound
              ? (num(p.overrideCount) > 0 ? ' · 已加载 ' + p.overrideCount + ' 条自定义单价' : ' · 已找到文件，暂无自定义单价')
              : ' · 尚未创建（可选）'
          )
        ),
        p.error ? h('div', { className: 'cw-banner error', style: { marginTop: '8px' } },
          h('p', null, '单价配置读取失败，当前继续使用内置参考价：', p.error)) : null,
        p.warnings && p.warnings.length > 0 ? h('div', { className: 'cw-banner warn', style: { marginTop: '8px' } },
          p.warnings.map(function (w, i) { return h('p', { key: i }, '单价配置提示：', w) })) : null,
        num(src.errors) > 0 ? h('div', { className: 'cw-banner warn', style: { marginTop: '8px' } },
          h('p', null, '有 ' + src.errors + ' 个会话文件这次没有读取成功：下面展示的是其余会话，或这些会话上一次成功解析的结果。')) : null,
        src.missing ? h('div', { className: 'cw-banner warn', style: { marginTop: '8px' } },
          h('p', null, '没有找到会话日志目录：', h('code', { className: 'cw-code' }, src.dir || ''), '。有会话记录后重新扫描即可。')) : null
      )
    }

    // ---------- 会话列表 ----------

    function SessionsTab(props) {
      const [query, setQuery] = useState('')
      const [sort, setSort] = useState('cost')
      const sessions = props.data.sessions || []

      const list = useMemo(function () {
        const q = query.trim().toLowerCase()
        const filtered = q ? sessions.filter(function (s) {
          return (sessionLabel(s) + ' ' + s.id + ' ' + (s.workspace || '') + ' ' + (s.cwd || '')).toLowerCase().indexOf(q) !== -1
        }) : sessions.slice()
        const cmp = {
          cost: function (a, b) { return num(b.cost) - num(a.cost) || num(b.updatedAt) - num(a.updatedAt) },
          recent: function (a, b) { return num(b.updatedAt) - num(a.updatedAt) || num(b.cost) - num(a.cost) },
          calls: function (a, b) { return num(b.modelCalls) - num(a.modelCalls) },
          tokens: function (a, b) { return num(b.totalTokens) - num(a.totalTokens) },
          tools: function (a, b) { return num(b.toolCalls) - num(a.toolCalls) },
        }
        return filtered.sort(cmp[sort] || cmp.cost)
      }, [sessions, query, sort])

      if (props.detailId) {
        return h(SessionDetailView, {
          id: props.detailId,
          loading: props.detailLoading,
          error: props.detailError,
          data: props.detailData,
          onBack: props.closeDetail,
          onRetry: function () { props.openSession(props.detailId) },
          openSession: props.openSession,
        })
      }

      return h('div', { className: 'cw-stack' },
        h('div', { className: 'cw-toolbar' },
          h('div', { className: 'cw-toolbar-group' },
            h('input', {
              className: 'cw-input', type: 'search', placeholder: '搜索标题 / 会话 ID / 工作区', value: query,
              'aria-label': '搜索会话', onChange: function (e) { setQuery(e.target.value) },
            }),
            h('select', { className: 'cw-select', value: sort, 'aria-label': '排序方式', onChange: function (e) { setSort(e.target.value) } },
              h('option', { value: 'cost' }, '按费用从高到低'),
              h('option', { value: 'recent' }, '按最近更新'),
              h('option', { value: 'calls' }, '按模型调用次数'),
              h('option', { value: 'tokens' }, '按 Token 总数'),
              h('option', { value: 'tools' }, '按工具调用次数')
            )
          ),
          h('span', { className: 'cw-muted cw-small' }, '显示 ' + list.length + ' / ' + sessions.length + ' 个会话 · 点击任意一行查看明细')
        ),
        list.length === 0
          ? h('div', { className: 'cw-card cw-empty' }, sessions.length === 0 ? '还没有会话记录。' : '没有匹配的会话，换个关键词试试。')
          : h('div', { className: 'cw-table-wrap' },
              h('table', { className: 'cw-table clickable' },
                h('thead', null, h('tr', null,
                  h('th', null, '会话'),
                  h('th', { className: 'num' }, '模型调用'),
                  h('th', { className: 'num' }, '未命中输入'),
                  h('th', { className: 'num' }, '缓存命中率'),
                  h('th', { className: 'num' }, '输出'),
                  h('th', { className: 'num' }, '工具调用'),
                  h('th', { className: 'num' }, '费用（CNY）')
                )),
                h('tbody', null, list.map(function (s) {
                  return h('tr', {
                    key: s.id, tabIndex: 0, title: '查看《' + sessionLabel(s) + '》的费用明细',
                    onClick: function () { props.openSession(s.id) },
                    onKeyDown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.openSession(s.id) } },
                  },
                    h('td', null,
                      h('div', { className: 'cw-sess-title', title: sessionLabel(s) }, sessionLabel(s)),
                      h('div', { className: 'cw-sess-sub', title: s.cwd || s.id }, fmtDate(s.updatedAt, false) + ' · ' + (s.workspace || '未知工作区') + ' · ' + s.id.replace(/^session-/, '').slice(0, 8))
                    ),
                    h('td', { className: 'num' }, fmtInt(s.modelCalls)),
                    h('td', { className: 'num' }, fmtTokens(num(s.inputTokens) + num(s.cacheWriteTokens))),
                    h('td', { className: 'num' }, fmtPct(s.cacheHitRate)),
                    h('td', { className: 'num' }, fmtTokens(s.outputTokens)),
                    h('td', { className: 'num' }, fmtInt(s.toolCalls)),
                    h('td', { className: 'num' },
                      h('span', { style: { fontWeight: 600 } }, '¥' + fmtMoney(s.cost)),
                      num(s.unpricedCalls) > 0 ? h('div', { style: { marginTop: '2px' } }, h(Badge, { tone: 'warn' }, '未定价 ' + fmtInt(s.unpricedCalls) + ' 次')) : null
                    )
                  )
                }))
              )
            )
      )
    }

    // ---------- 单会话明细 ----------

    function SessionDetailView(props) {
      const data = props.data
      const backBar = h('div', { className: 'cw-toolbar' },
        h('button', { type: 'button', className: 'cw-btn', onClick: props.onBack }, '← 返回会话列表'),
        h('span', { className: 'cw-muted cw-small' }, '会话 ID：', h('span', { className: 'cw-mono' }, props.id))
      )

      if (props.loading && !data) {
        return h('div', { className: 'cw-stack' }, backBar, h('div', { className: 'cw-card' }, h(Loading, { text: '正在读取会话明细…', hint: '可能触发一次增量扫描，请稍等' })))
      }
      if (props.error && !data) {
        return h('div', { className: 'cw-stack' }, backBar, h('div', { className: 'cw-card' }, h(ErrorBox, { title: '会话明细加载失败', message: props.error, onRetry: props.onRetry })))
      }
      if (!data || !data.session) return h('div', { className: 'cw-stack' }, backBar, h('div', { className: 'cw-card cw-empty' }, '没有找到这个会话。'))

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
          h('h2', { className: 'cw-detail-title' }, sessionLabel(s)),
          h('div', { className: 'cw-detail-meta' },
            h('span', null, '工作区 ', h('b', { style: { fontWeight: 500 } }, s.workspace || '未知工作区'), s.cwd ? '（' + s.cwd + '）' : ''),
            h('span', null, '创建 ' + fmtDate(s.createdAt)),
            h('span', null, '更新 ' + fmtDate(s.updatedAt))
          ),
          h('div', { className: 'cw-detail-meta' },
            num(s.unpricedCalls) > 0 ? h(Badge, { tone: 'warn' }, '未定价 ' + fmtInt(s.unpricedCalls) + ' 次调用') : null,
            num(s.usageMissing) > 0 ? h(Badge, { tone: 'neutral' }, '无 usage ' + fmtInt(s.usageMissing) + ' 次') : null,
            num(s.retries) > 0 ? h(Badge, { tone: 'neutral' }, '重试 ' + fmtInt(s.retries) + ' 次') : null,
            num(s.failedAttempts) > 0 ? h(Badge, { tone: 'neutral' }, '失败尝试 ' + fmtInt(s.failedAttempts) + ' 次') : null
          )
        ),

        h('div', { className: 'cw-cards' },
          h(Stat, { label: '该会话估算费用', value: '¥' + fmtMoney(s.cost), accent: true, sub: '已定价 ' + fmtInt(s.pricedCalls) + ' 次 · 未定价 ' + fmtInt(s.unpricedCalls) + ' 次' }),
          h(Stat, { label: '模型调用', value: fmtInt(s.modelCalls), sub: '重试 ' + fmtInt(s.retries) + ' 次 · 失败尝试 ' + fmtInt(s.failedAttempts) + ' 次' }),
          h(Stat, { label: '缓存命中率', value: fmtPct(prompt > 0 ? num(s.cacheReadTokens) / prompt : 0), sub: '命中 ' + fmtTokens(s.cacheReadTokens) + ' / 输入 ' + fmtTokens(prompt) }),
          h(Stat, { label: '工具调用', value: fmtInt(s.toolCalls), sub: tools.length + ' 种 · 耗时 ' + fmtDur(s.toolMs) + ' · 出错 ' + fmtInt(s.toolErrors) + ' 次' }),
          h(Stat, { label: 'Token 合计', value: fmtTokens(s.totalTokens), sub: '未命中 ' + fmtTokens(num(s.inputTokens) + num(s.cacheWriteTokens)) + ' · 输出 ' + fmtTokens(s.outputTokens) })
        ),

        h(Section, { title: '该会话的费用构成', hint: '工具归因 = 发起调用的那一步模型费用，同一步多个工具调用时均摊' },
          h(CostBar, {
            parts: [
              { label: '工具 / 插件归因', value: s.toolCost, cls: 'cw-seg-1' },
              { label: '对话生成（无工具步骤）', value: s.chatCost, cls: 'cw-seg-2' },
            ],
            ariaLabel: '该会话费用构成',
          })
        ),

        h('div', { className: 'cw-grid-2' },
          h(Section, { title: '模型构成', hint: models.length + ' 个模型/渠道' },
            models.length === 0 ? h('div', { className: 'cw-empty' }, '没有模型记录。') :
              h('div', { className: 'cw-table-wrap' },
                h('table', { className: 'cw-table' },
                  h('thead', null, h('tr', null, h('th', null, '模型 / 渠道'), h('th', { className: 'num' }, '调用'), h('th', { className: 'num' }, '费用'))),
                  h('tbody', null, models.map(function (m) {
                    return h('tr', { key: m.key },
                      h('td', null,
                        h('div', { style: { fontWeight: 500, overflowWrap: 'anywhere' } }, m.key),
                        h('div', { className: 'cw-sess-sub', style: { maxWidth: 'none', whiteSpace: 'normal' } },
                          '未命中 ' + fmtTokens(num(m.inputTokens) + num(m.cacheWriteTokens)) + ' · 缓存 ' + fmtTokens(m.cacheReadTokens) + ' · 输出 ' + fmtTokens(m.outputTokens) +
                          (num(m.unpricedCalls) > 0 ? ' · 未定价 ' + fmtInt(m.unpricedCalls) + ' 次' : '')
                        )
                      ),
                      h('td', { className: 'num' }, fmtInt(m.modelCalls)),
                      h('td', { className: 'num', style: { fontWeight: 600 } }, '¥' + fmtMoney(m.cost))
                    )
                  }))
                )
              )
          ),
          h(Section, { title: '工具 / 插件费用归因', hint: tools.length + ' 种工具 · 合计 ¥' + fmtMoney(s.toolCost) },
            tools.length === 0 ? h('div', { className: 'cw-empty' }, '这个会话没有调用工具。') :
              h('div', { className: 'cw-table-wrap' },
                h('table', { className: 'cw-table' },
                  h('thead', null, h('tr', null,
                    h('th', null, '工具 / 插件'), h('th', { className: 'num' }, '调用'), h('th', { className: 'num' }, '出错'), h('th', { className: 'num' }, '归因费用')
                  )),
                  h('tbody', null, tools.map(function (t) {
                    return h('tr', { key: t.name },
                      h('td', null,
                        h('span', { style: { fontWeight: 500, overflowWrap: 'anywhere' } }, t.name),
                        t.name.indexOf('mcp__') === 0 ? ' ' : null,
                        t.name.indexOf('mcp__') === 0 ? h(Badge, { tone: 'brand' }, 'MCP') : null
                      ),
                      h('td', { className: 'num' }, fmtInt(t.calls)),
                      h('td', { className: 'num' }, num(t.errors) > 0 ? h('span', { style: { color: 'var(--cw-warn)' } }, fmtInt(t.errors)) : '0'),
                      h('td', { className: 'num', style: { fontWeight: 600 } }, '¥' + fmtMoney(t.cost))
                    )
                  }))
                )
              )
          )
        ),

        h(Section, { title: '最贵的步骤', hint: steps.length === 0 ? '没有步骤记录' : '展示最贵的 ' + topSteps.length + ' 步（共 ' + fmtInt(s.totalSteps || steps.length) + ' 步）' },
          topSteps.length === 0 ? h('div', { className: 'cw-empty' }, '没有可展示的步骤。') :
            h('div', { className: 'cw-table-wrap' },
              h('table', { className: 'cw-table' },
                h('thead', null, h('tr', null,
                  h('th', { className: 'num' }, '#'),
                  h('th', null, '步骤'),
                  h('th', null, '模型 / 渠道'),
                  h('th', { className: 'num' }, '未命中输入'),
                  h('th', { className: 'num' }, '缓存读取'),
                  h('th', { className: 'num' }, '输出'),
                  h('th', null, '工具（均摊）'),
                  h('th', { className: 'num' }, '这一步费用')
                )),
                h('tbody', null, topSteps.map(function (st, i) {
                  const uniq = Array.from(new Set(st.tools || []))
                  const toolText = uniq.length === 0 ? '—' : uniq.length > 2 ? uniq.slice(0, 2).join('、') + ' 等 ' + uniq.length + ' 个' : uniq.join('、')
                  const stepText = (st.turn !== null && st.turn !== undefined && st.step !== null && st.step !== undefined) ? '第 ' + st.turn + ' 轮 · 第 ' + st.step + ' 步' : '单独一步'
                  return h('tr', { key: st.key },
                    h('td', { className: 'num cw-muted' }, String(i + 1)),
                    h('td', { style: { whiteSpace: 'nowrap' } }, stepText),
                    h('td', { style: { overflowWrap: 'anywhere' } }, st.modelKey || '—'),
                    h('td', { className: 'num' }, fmtTokens(num(st.inputTokens) + num(st.cacheWriteTokens))),
                    h('td', { className: 'num' }, fmtTokens(st.cacheReadTokens)),
                    h('td', { className: 'num' }, fmtTokens(st.outputTokens)),
                    h('td', null,
                      h('div', { className: 'cw-step-tools', title: uniq.length > 0 ? uniq.join('、') : '' }, toolText),
                      (st.tools || []).length > 0 && num(st.cost) > 0 ? h('div', { className: 'cw-sess-sub', style: { maxWidth: 'none' } }, '每步归因 ¥' + fmtMoney(st.perToolShare) + ' × ' + st.tools.length) : null
                    ),
                    h('td', { className: 'num' },
                      h('span', { style: { fontWeight: 600 } }, '¥' + fmtMoney(st.cost)),
                      st.priced === false ? h('div', { style: { marginTop: '2px' } }, h(Badge, { tone: 'warn' }, '含未定价')) : null
                    )
                  )
                }))
              )
            )
        ),

        suggestions.length > 0 ? h(Section, { title: '这个会话的优化提示', hint: '只列出直接关联本会话的建议' },
          h('div', { className: 'cw-stack', style: { gap: '10px' } }, suggestions.map(function (sug) {
            return h(SuggestionCard, { key: sug.id, suggestion: sug, onOpenSession: null })
          }))
        ) : null
      )
    }

    // ---------- 工具与插件 ----------

    function ToolsTab(props) {
      const tools = props.data.tools || []
      const [query, setQuery] = useState('')
      const totals = props.data.totals || {}
      const list = useMemo(function () {
        const q = query.trim().toLowerCase()
        return q ? tools.filter(function (t) { return String(t.name).toLowerCase().indexOf(q) !== -1 }) : tools
      }, [tools, query])

      const attributed = tools.reduce(function (sum, t) { return sum + num(t.cost) }, 0)
      const maxCost = tools.reduce(function (m, t) { return Math.max(m, num(t.cost)) }, 0)

      return h('div', { className: 'cw-stack' },
        h('div', { className: 'cw-banner' },
          h('p', null,
            h('b', null, '费用归因口径：'), '工具 / 插件名下的费用，是“发起该工具调用的那一步模型费用”。同一步发了多个工具调用时按调用次数均摊，没有调用工具的步骤归入“对话生成”。',
            ' 这不是工具自身的收费（例如插件自己的订阅费、MCP 服务费不在日志里）。'
          ),
          h('p', { className: 'cw-muted cw-small' },
            '名称以 mcp__ 开头的是 MCP 工具；其余工具在日志里无法区分是内置还是插件提供，统一标为“工具 / 插件”。共 ' + tools.length + ' 个名称，合计归因 ¥' + fmtMoney(attributed) + '。'
          )
        ),
        h('div', { className: 'cw-toolbar' },
          h('div', { className: 'cw-toolbar-group' },
            h('input', {
              className: 'cw-input', type: 'search', placeholder: '搜索工具 / 插件名，例如 pwsh、mcp__', value: query,
              'aria-label': '搜索工具或插件', onChange: function (e) { setQuery(e.target.value) },
            })
          ),
          h('span', { className: 'cw-muted cw-small' }, '显示 ' + list.length + ' / ' + tools.length + ' 个 · 按归因费用从高到低')
        ),
        list.length === 0
          ? h('div', { className: 'cw-card cw-empty' }, tools.length === 0 ? '还没有工具调用记录。' : '没有匹配的工具，换个关键词试试。')
          : h('div', { className: 'cw-table-wrap' },
              h('table', { className: 'cw-table' },
                h('thead', null, h('tr', null,
                  h('th', { className: 'num' }, '#'),
                  h('th', null, '工具 / 插件'),
                  h('th', null, '类型'),
                  h('th', { className: 'num' }, '调用次数'),
                  h('th', { className: 'num' }, '出错'),
                  h('th', { className: 'num' }, '平均耗时'),
                  h('th', { className: 'num' }, '涉及会话'),
                  h('th', { className: 'num' }, '归因费用'),
                  h('th', null, '占总费用')
                )),
                h('tbody', null, list.map(function (t, i) {
                  const shareW = maxCost > 0 ? Math.max(0, Math.round(num(t.cost) / maxCost * 100)) : 0
                  const errTone = num(t.errorRate) >= 0.2 && num(t.errors) >= 2
                  return h('tr', { key: t.name },
                    h('td', { className: 'num cw-muted' }, String(i + 1)),
                    h('td', { style: { fontWeight: 600, overflowWrap: 'anywhere' } }, t.name),
                    h('td', null, t.kind === 'mcp' ? h(Badge, { tone: 'brand' }, 'MCP') : h(Badge, { tone: 'outline' }, '工具 / 插件')),
                    h('td', { className: 'num' }, fmtInt(t.calls)),
                    h('td', { className: 'num' }, errTone
                      ? h('span', { style: { color: 'var(--cw-warn)', fontWeight: 600 } }, fmtInt(t.errors) + '（' + fmtPct(t.errorRate) + '）')
                      : fmtInt(t.errors) + (num(t.calls) > 0 ? '（' + fmtPct(t.errorRate) + '）' : '')),
                    h('td', { className: 'num' }, fmtDur(t.avgMs)),
                    h('td', { className: 'num' }, fmtInt(t.sessions)),
                    h('td', { className: 'num', style: { fontWeight: 600 } }, '¥' + fmtMoney(t.cost)),
                    h('td', null,
                      h('div', { className: 'cw-share-cell' },
                        h('div', { className: 'cw-kv-bar' }, h('i', { style: { width: shareW + '%' } })),
                        h('span', null, fmtPct(t.share))
                      )
                    )
                  )
                }))
              )
            ),
        num(totals.cost) === 0 ? h('p', { className: 'cw-muted cw-small', style: { margin: 0 } }, '目前没有已定价费用；给模型配置单价或覆盖价后，这里的归因费用才有意义。') : null
      )
    }

    // ---------- 优化建议 ----------

    function SuggestionsTab(props) {
      const list = props.data.suggestions || []
      return h('div', { className: 'cw-stack' },
        h('div', { className: 'cw-banner' },
          h('p', null,
            h('b', null, '这些建议来自你本机的真实会话数据'), '，按优先级排序。带金额的建议是估算或上界（例如“未命中全命中最多可省”），不是承诺一定能省到；点“查看该会话”可以直接跳到对应明细。'
          )
        ),
        list.length === 0
          ? h('div', { className: 'cw-card cw-empty' }, '暂时没有发现明显的优化点，继续保持。')
          : list.map(function (s) { return h(SuggestionCard, { key: s.id, suggestion: s, onOpenSession: props.openSession }) })
      )
    }

    // ---------- 主面板 ----------

    function Page(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return DICTIONARIES.zh[key] || key }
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

      const loadOverview = useCallback(async function (force, silent) {
        if (overviewBusyRef.current && !force) return
        overviewBusyRef.current = true
        if (force) setRefreshing(true)
        else if (!silent) setLoading(true)
        try {
          const res = await fetch(API + '/api/overview' + (force ? '?refresh=1' : ''), { cache: 'no-store' })
          let data = null
          try { data = await res.json() } catch (e) { data = null }
          if (!res.ok || !data || data.ok !== true) throw new Error((data && data.error) || ('HTTP ' + res.status))
          setOverview(data)
          setError('')
        } catch (e) {
          if (!silent) setError(String((e && e.message) || e))
        } finally {
          overviewBusyRef.current = false
          if (force) setRefreshing(false)
          setLoading(false)
        }
      }, [])

      useEffect(function () {
        loadOverview(false, false)
      }, [loadOverview])

      useEffect(function () {
        const timer = setInterval(function () {
          if (typeof document === 'undefined' || document.visibilityState === 'visible') loadOverview(false, true)
        }, 30000)
        return function () { clearInterval(timer) }
      }, [loadOverview])

      const openSession = useCallback(async function (id) {
        if (!id) return
        detailIdRef.current = id
        setTab('sessions')
        setDetailId(id)
        setDetailData(null)
        setDetailError('')
        setDetailLoading(true)
        try {
          const res = await fetch(API + '/api/session?id=' + encodeURIComponent(id), { cache: 'no-store' })
          let data = null
          try { data = await res.json() } catch (e) { data = null }
          if (!res.ok || !data || data.ok !== true) throw new Error((data && data.error) || ('HTTP ' + res.status))
          if (detailIdRef.current === id) setDetailData(data)
        } catch (e) {
          if (detailIdRef.current === id) setDetailError(String((e && e.message) || e))
        } finally {
          if (detailIdRef.current === id) setDetailLoading(false)
        }
      }, [])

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
        if (id) openSession(id)
      }, [loadOverview, openSession])

      const root = function (children) {
        return h('div', { className: 'cw-root', 'data-plugin': 'dsh-cost-workbench' }, h('style', null, STYLE_TEXT), children)
      }

      if (loading && !overview) {
        return root(h('div', { className: 'cw-page' },
          h('div', { className: 'cw-head' }, h('div', null, h('h1', { className: 'cw-title' }, t('nav')), h('p', { className: 'cw-sub' }, '正在读取本机会话日志'))),
          h('div', { className: 'cw-card' }, h(Loading, { text: '正在扫描本机会话日志…', hint: '首次扫描全部会话需要几秒，之后只增量解析有变化的会话' }))
        ))
      }
      if (!overview) {
        return root(h('div', { className: 'cw-page' },
          h('div', { className: 'cw-head' }, h('div', null, h('h1', { className: 'cw-title' }, t('nav'))),
            h('div', { className: 'cw-actions' }, h('button', { type: 'button', className: 'cw-btn primary', onClick: function () { loadOverview(false, false) } }, '重试'))
          ),
          h('div', { className: 'cw-card' }, h(ErrorBox, { title: '费用工作台加载失败', message: error || '宿主接口暂时不可用', onRetry: function () { loadOverview(false, false) } }))
        ))
      }

      const tabs = [
        { key: 'overview', label: '总览' },
        { key: 'sessions', label: '会话', count: (overview.sessions || []).length },
        { key: 'tools', label: '工具与插件', count: (overview.tools || []).length },
        { key: 'tips', label: '优化建议', count: (overview.suggestions || []).length },
      ]

      const switchTab = function (key) {
        // 点“会话”标签时留在当前明细；返回列表请用明细页的返回按钮。
        setTab(key)
      }

      return root(h('div', { className: 'cw-page' },
        h('div', { className: 'cw-head' },
          h('div', null,
            h('h1', { className: 'cw-title' }, t('nav')),
            h('p', { className: 'cw-sub' }, '所有会话的估算费用、单会话明细与工具费用归因 · 只读本机日志 · 单位人民币 CNY')
          ),
          h('div', { className: 'cw-actions' },
            h('span', { className: 'cw-muted cw-small' }, '更新于 ' + fmtDate(overview.generatedAt)),
            h('button', { type: 'button', className: 'cw-btn primary', disabled: refreshing, onClick: handleRefresh, title: '重新扫描发生变化的会话并重算费用' }, refreshing ? '正在扫描…' : '重新扫描')
          )
        ),

        error ? h('div', { className: 'cw-banner error' },
          h('p', null, '刷新失败：', error, '。下面显示的是上一次成功加载的数据。')) : null,

        h('div', { className: 'cw-tabs', role: 'tablist', 'aria-label': '费用工作台分区' },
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
        }) : null,
        tab === 'sessions' ? h(SessionsTab, {
          data: overview, openSession: openSession, closeDetail: closeDetail,
          detailId: detailId, detailData: detailData, detailLoading: detailLoading, detailError: detailError,
        }) : null,
        tab === 'tools' ? h(ToolsTab, { data: overview }) : null,
        tab === 'tips' ? h(SuggestionsTab, { data: overview, openSession: openSession }) : null,

        h('div', { className: 'cw-foot' },
          '数据只在本机读取，不会写回会话 · dsh-cost-workbench v0.2.2 · ' +
          (num(overview.scanMs) > 0 ? '本次扫描 ' + Math.round(overview.scanMs) + ' ms' : '使用缓存') +
          (overview.source && overview.source.dir ? ' · 日志目录 ' + overview.source.dir : '')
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
        const t = ctx.locale.bind(NS)
        ctx.effect(function () { return ctx.locale.register(NS, DICTIONARIES) }, 'dsh-cost-workbench: dictionaries')

        ctx.slots.inject('sidebar.panellist', function () {
          return ctx.slots.register({
            name: 'sidebar.panellist',
            id: 'cost-workbench',
            order: 32,
            label: function () { return t('nav') },
            locale: NS,
            inject: function () { return { t: t } },
          }, Glyph)
        })

        ctx.slots.inject('main', function () {
          return ctx.slots.register({
            name: 'main',
            key: 'cost-workbench',
            locale: NS,
            inject: function () { return { t: t } },
          }, Page)
        })
      },
    }
  },
})
