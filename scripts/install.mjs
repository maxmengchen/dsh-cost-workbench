/**
 * dsh-cost-workbench 离线安装 / 卸载脚本。
 *
 * 不依赖 pnpm、不联网：直接改 profile 的 package.json、pnpm-lock.yaml，
 * 并创建 node_modules/dsh-cost-workbench 链接（Windows 用 junction）。
 * 每次真正修改前都会备份被改的文件（*.bak-cost-workbench-<时间>）。
 *
 * 用法：
 *   node scripts/install.mjs [--profile desktop] [--dsh-home <dir>] [--dry-run]
 *   node scripts/install.mjs --uninstall [--profile desktop] [--dsh-home <dir>] [--dry-run]
 *
 * 也可以作为模块导入：parseArgs / resolveDshHome / editLock / installProfile / uninstallProfile。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const PLUGIN_NAME = 'dsh-cost-workbench'

export function pluginRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
}

export function parseArgs(argv) {
  const opts = { profile: 'desktop', dshHome: null, uninstall: false, dryRun: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--profile' || arg === '-p') {
      const v = argv[++i]
      if (!v) throw new Error('--profile 需要一个 profile 名称')
      opts.profile = v
    } else if (arg.startsWith('--profile=')) {
      opts.profile = arg.slice('--profile='.length)
    } else if (arg === '--dsh-home') {
      const v = argv[++i]
      if (!v) throw new Error('--dsh-home 需要一个目录')
      opts.dshHome = v
    } else if (arg.startsWith('--dsh-home=')) {
      opts.dshHome = arg.slice('--dsh-home='.length)
    } else if (arg === '--uninstall') {
      opts.uninstall = true
    } else if (arg === '--dry-run') {
      opts.dryRun = true
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true
    } else {
      throw new Error('未知参数：' + arg + '（用 --help 查看用法）')
    }
  }
  if (!opts.profile) throw new Error('--profile 不能为空')
  return opts
}

export function resolveDshHome(explicit, env = process.env) {
  return path.resolve(explicit || env.DSH_HOME || path.join(os.homedir(), '.dsh'))
}

function linkSpec(dir) {
  return 'link:' + dir.replace(/\\/g, '/')
}

function timestamp() {
  const d = new Date()
  const p = function (n) { return String(n).padStart(2, '0') }
  return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
}

function linkType() {
  return process.platform === 'win32' ? 'junction' : 'dir'
}

function removeLink(linkPath) {
  if (process.platform === 'win32') {
    try { fs.rmdirSync(linkPath); return } catch (err) {
      if (!err || (err.code !== 'ENOTDIR' && err.code !== 'EPERM')) throw err
    }
  }
  fs.unlinkSync(linkPath)
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^$\x7b}()|[\]\\]/g, '\\$&')
}

function readPackage(pkgPath, profile) {
  if (!fs.existsSync(pkgPath)) {
    throw new Error(
      '找不到 profile "' + profile + '"：' + pkgPath + ' 不存在。\n' +
      '请先打开一次 DSH 桌面版（或先用 dsh plugin --profile ' + profile + ' add ... 初始化该 profile）再安装。'
    )
  }
  const text = fs.readFileSync(pkgPath, 'utf8')
  let json
  try {
    json = JSON.parse(text)
  } catch (err) {
    throw new Error('profile 的 package.json 不是合法 JSON：' + pkgPath + '（' + err.message + '）')
  }
  return { text, json }
}

function backupFile(file, stamp, dryRun, actions, backups) {
  const bak = file + '.bak-cost-workbench-' + stamp
  if (dryRun) {
    actions.push('将备份 ' + path.basename(file) + ' -> ' + path.basename(bak))
    return bak
  }
  fs.copyFileSync(file, bak)
  backups.push(bak)
  return bak
}

/**
 * 在 pnpm-lock.yaml 文本的 importer "." 里插入 / 更新 / 删除本插件条目。
 * @returns {{ changed: boolean, text: string }}
 */
export function editLock(text, opts) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex(function (l) { return /^ {2}\.\s*:\s*$/.test(l) })
  if (start < 0) return { changed: false, text }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i] !== '' && !/^\s/.test(lines[i])) { end = i; break }
  }
  const entryRe = new RegExp('^ {6}' + escapeRegExp(PLUGIN_NAME) + ':\\s*$')
  let entryIdx = -1
  for (let i = start + 1; i < end; i++) {
    if (entryRe.test(lines[i])) { entryIdx = i; break }
  }
  if (!opts.install) {
    if (entryIdx < 0) return { changed: false, text }
    let blockEnd = entryIdx + 1
    while (blockEnd < end && /^ {7,}\S/.test(lines[blockEnd])) blockEnd++
    lines.splice(entryIdx, blockEnd - entryIdx)
    return { changed: true, text: lines.join(eol) }
  }
  const entryLines = [
    '      ' + PLUGIN_NAME + ':',
    '        specifier: ' + opts.spec,
    '        version: ' + opts.version,
  ]
  if (entryIdx >= 0) {
    let blockEnd = entryIdx + 1
    while (blockEnd < end && /^ {7,}\S/.test(lines[blockEnd])) blockEnd++
    const current = lines.slice(entryIdx, blockEnd)
    if (current.join('\n') === entryLines.join('\n')) return { changed: false, text }
    lines.splice(entryIdx, blockEnd - entryIdx, ...entryLines)
    return { changed: true, text: lines.join(eol) }
  }
  let depIdx = -1
  for (let i = start + 1; i < end; i++) {
    if (/^ {4}dependencies:\s*\{\s*\}\s*$/.test(lines[i])) {
      lines.splice(i, 1, '    dependencies:', ...entryLines)
      return { changed: true, text: lines.join(eol) }
    }
    if (/^ {4}dependencies:\s*$/.test(lines[i])) { depIdx = i; break }
  }
  if (depIdx < 0) {
    lines.splice(start + 1, 0, '    dependencies:', ...entryLines)
    return { changed: true, text: lines.join(eol) }
  }
  let depEnd = depIdx + 1
  while (depEnd < end && (lines[depEnd] === '' || /^ {6,}\S/.test(lines[depEnd]))) depEnd++
  const entries = []
  for (let i = depIdx + 1; i < depEnd; i++) {
    const m = lines[i].match(/^ {6}('[^']+'|"[^"]+"|[^:\s][^:]*):\s*$/)
    if (m) entries.push({ key: m[1].replace(/^['"]|['"]$/g, ''), idx: i })
  }
  let insertAt = depEnd
  while (insertAt > depIdx + 1 && lines[insertAt - 1] === '') insertAt--
  for (let k = 0; k < entries.length; k++) {
    if (entries[k].key > PLUGIN_NAME) { insertAt = entries[k].idx; break }
  }
  lines.splice(insertAt, 0, ...entryLines)
  return { changed: true, text: lines.join(eol) }
}

/** 在已有键有序时按字母序插入新依赖（与 pnpm 写 package.json 的习惯一致）；无序时追加在末尾，不打乱用户原有顺序。 */
function insertSorted(obj, key, value) {
  const keys = Object.keys(obj)
  if (Object.prototype.hasOwnProperty.call(obj, key)) {
    obj[key] = value
    return obj
  }
  const isSorted = keys.every(function (k, i) { return i === 0 || keys[i - 1] <= k })
  if (!isSorted) {
    obj[key] = value
    return obj
  }
  const out = {}
  let placed = false
  for (const k of keys) {
    if (!placed && key < k) { out[key] = value; placed = true }
    out[k] = obj[k]
  }
  if (!placed) out[key] = value
  return out
}

/**
 * 离线安装到指定 DSH profile：改 package.json、pnpm-lock.yaml，并创建 node_modules 链接。
 * @param {{ dshHome?: string, profile?: string, pluginDir?: string, dryRun?: boolean, stamp?: string, env?: object }} options
 */
export function installProfile(options = {}) {
  const profile = options.profile || 'desktop'
  const dshHome = resolveDshHome(options.dshHome, options.env)
  const pluginDir = path.resolve(options.pluginDir || pluginRoot())
  const dryRun = options.dryRun === true
  const stamp = options.stamp || timestamp()
  const profileDir = path.join(dshHome, 'profiles', profile)
  const pkgPath = path.join(profileDir, 'package.json')
  const lockPath = path.join(profileDir, 'pnpm-lock.yaml')
  const nmDir = path.join(profileDir, 'node_modules')
  const linkPath = path.join(nmDir, PLUGIN_NAME)
  const actions = []
  const backups = []
  const warnings = []

  if (!fs.existsSync(path.join(pluginDir, 'package.json'))) {
    throw new Error('插件目录无效（找不到 package.json）：' + pluginDir)
  }
  const spec = linkSpec(pluginDir)
  const versionRel = 'link:' + path.relative(profileDir, pluginDir).split(path.sep).join('/')

  // 先检查链接位置，避免改完 package.json 才发现冲突。
  let linkStat = null
  try { linkStat = fs.lstatSync(linkPath) } catch (err) { linkStat = null }
  if (linkStat && !linkStat.isSymbolicLink()) {
    throw new Error(linkPath + ' 已存在且不是链接，为避免覆盖已安装的内容已中止。请先手动移除它再安装。')
  }

  const pkg = readPackage(pkgPath, profile).json
  const before = JSON.stringify(pkg)
  if (!pkg.dependencies || typeof pkg.dependencies !== 'object') pkg.dependencies = {}
  if (pkg.dependencies[PLUGIN_NAME] !== spec) {
    pkg.dependencies = insertSorted(pkg.dependencies, PLUGIN_NAME, spec)
    actions.push('package.json: dependencies["' + PLUGIN_NAME + '"] = "' + spec + '"')
  }
  if (!pkg.dsh || typeof pkg.dsh !== 'object') pkg.dsh = {}
  if (!pkg.dsh.profile || typeof pkg.dsh.profile !== 'object') pkg.dsh.profile = {}
  if (!Array.isArray(pkg.dsh.profile.bundles)) pkg.dsh.profile.bundles = []
  if (!pkg.dsh.profile.bundles.includes(PLUGIN_NAME)) {
    pkg.dsh.profile.bundles.push(PLUGIN_NAME)
    actions.push('package.json: bundles 追加 "' + PLUGIN_NAME + '"')
  }
  if (JSON.stringify(pkg) !== before) {
    backupFile(pkgPath, stamp, dryRun, actions, backups)
    if (!dryRun) fs.writeFileSync(pkgPath, JSON.stringify(pkg, undefined, 2) + '\n')
  }

  if (fs.existsSync(lockPath)) {
    const res = editLock(fs.readFileSync(lockPath, 'utf8'), { install: true, spec: spec, version: versionRel })
    if (res.changed) {
      actions.push('pnpm-lock.yaml: importer "." 写入 ' + PLUGIN_NAME + '（' + versionRel + '）')
      backupFile(lockPath, stamp, dryRun, actions, backups)
      if (!dryRun) fs.writeFileSync(lockPath, res.text)
    }
  } else {
    warnings.push('没有找到 pnpm-lock.yaml，已跳过锁文件（pnpm 下次安装时会自行补全）。')
  }

  if (linkStat) {
    let current = null
    try { current = fs.realpathSync(linkPath) } catch (err) { current = null }
    const target = fs.realpathSync(pluginDir)
    if (current !== target) {
      actions.push('node_modules/' + PLUGIN_NAME + ': 更新链接 -> ' + pluginDir)
      if (!dryRun) {
        removeLink(linkPath)
        fs.symlinkSync(pluginDir, linkPath, linkType())
      }
    }
  } else {
    actions.push('node_modules/' + PLUGIN_NAME + ': 创建指向 ' + pluginDir + ' 的链接')
    if (!dryRun) {
      fs.mkdirSync(nmDir, { recursive: true })
      fs.symlinkSync(pluginDir, linkPath, linkType())
    }
  }

  return { profile: profile, profileDir: profileDir, dshHome: dshHome, pluginDir: pluginDir, dryRun: dryRun, changed: actions.length > 0, actions: actions, backups: backups, warnings: warnings }
}

/**
 * 从指定 DSH profile 离线卸载。
 */
export function uninstallProfile(options = {}) {
  const profile = options.profile || 'desktop'
  const dshHome = resolveDshHome(options.dshHome, options.env)
  const dryRun = options.dryRun === true
  const stamp = options.stamp || timestamp()
  const profileDir = path.join(dshHome, 'profiles', profile)
  const pkgPath = path.join(profileDir, 'package.json')
  const lockPath = path.join(profileDir, 'pnpm-lock.yaml')
  const linkPath = path.join(profileDir, 'node_modules', PLUGIN_NAME)
  const actions = []
  const backups = []
  const warnings = []

  const pkg = readPackage(pkgPath, profile).json
  const before = JSON.stringify(pkg)
  if (pkg.dependencies && Object.prototype.hasOwnProperty.call(pkg.dependencies, PLUGIN_NAME)) {
    delete pkg.dependencies[PLUGIN_NAME]
    actions.push('package.json: 删除 dependencies["' + PLUGIN_NAME + '"]')
  }
  if (pkg.dsh && pkg.dsh.profile && Array.isArray(pkg.dsh.profile.bundles) && pkg.dsh.profile.bundles.includes(PLUGIN_NAME)) {
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter(function (n) { return n !== PLUGIN_NAME })
    actions.push('package.json: 从 bundles 移除 "' + PLUGIN_NAME + '"')
  }
  if (JSON.stringify(pkg) !== before) {
    backupFile(pkgPath, stamp, dryRun, actions, backups)
    if (!dryRun) fs.writeFileSync(pkgPath, JSON.stringify(pkg, undefined, 2) + '\n')
  }

  if (fs.existsSync(lockPath)) {
    const res = editLock(fs.readFileSync(lockPath, 'utf8'), { install: false })
    if (res.changed) {
      actions.push('pnpm-lock.yaml: 移除 importer "." 里的 ' + PLUGIN_NAME)
      backupFile(lockPath, stamp, dryRun, actions, backups)
      if (!dryRun) fs.writeFileSync(lockPath, res.text)
    }
  }

  let linkStat = null
  try { linkStat = fs.lstatSync(linkPath) } catch (err) { linkStat = null }
  if (linkStat) {
    if (linkStat.isSymbolicLink()) {
      actions.push('node_modules/' + PLUGIN_NAME + ': 删除链接')
      if (!dryRun) removeLink(linkPath)
    } else {
      warnings.push('node_modules/' + PLUGIN_NAME + ' 不是链接（可能是 pnpm 安装的实体目录），已保留未删除。')
    }
  }

  return { profile: profile, profileDir: profileDir, dshHome: dshHome, dryRun: dryRun, changed: actions.length > 0, actions: actions, backups: backups, warnings: warnings }
}

const HELP = [
  '用法：node scripts/install.mjs [选项]',
  '',
  '离线把 dsh-cost-workbench 安装进一个 DSH profile（不依赖 pnpm、不联网）。',
  '安装前请先完全退出 DSH 桌面版；改完后重新打开即可。',
  '',
  '选项：',
  '  -p, --profile <name>   要安装的 profile（默认 desktop；web / tui 等也行）',
  '      --dsh-home <dir>   DSH 主目录（默认 $DSH_HOME 或 ~/.dsh）',
  '      --uninstall        卸载（移除依赖、bundles 条目、锁文件条目和 node_modules 链接）',
  '      --dry-run          只显示会做什么，不修改任何文件',
  '  -h, --help             显示本帮助',
  '',
  '示例：',
  '  node scripts/install.mjs',
  '  node scripts/install.mjs --profile web',
  '  node scripts/install.mjs --dsh-home D:/dsh-data --dry-run',
  '  node scripts/install.mjs --uninstall',
].join('\n')

function printResult(result) {
  const prefix = result.dryRun ? '[预览] ' : ''
  if (result.actions.length === 0) {
    console.log(prefix + '无需修改：profile "' + result.profile + '" 已是目标状态。')
  } else {
    console.log(prefix + (result.dryRun ? '将执行：profile "' : '已完成：profile "') + result.profile + '"（' + result.profileDir + '）')
    for (const action of result.actions) console.log('  - ' + action)
    for (const bak of result.backups) console.log('  备份：' + bak)
  }
  for (const warning of result.warnings) console.log('  提示：' + warning)
}

function isMain() {
  if (!process.argv[1]) return false
  try { return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) } catch (err) { return false }
}

if (isMain()) {
  try {
    const opts = parseArgs(process.argv.slice(2))
    if (opts.help) {
      console.log(HELP)
    } else {
      const run = opts.uninstall ? uninstallProfile : installProfile
      const result = run({ profile: opts.profile, dshHome: opts.dshHome, dryRun: opts.dryRun })
      printResult(result)
      if (!opts.dryRun && result.actions.length > 0) console.log('下一步：完全退出并重新打开 DSH 桌面版。')
    }
  } catch (err) {
    console.error('错误：' + (err && err.message ? err.message : String(err)))
    process.exitCode = 1
  }
}
