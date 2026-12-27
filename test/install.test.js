import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  PLUGIN_NAME,
  parseArgs,
  resolveDshHome,
  editLock,
  installProfile,
  uninstallProfile,
} from '../scripts/install.mjs'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = path.join(PLUGIN_ROOT, 'scripts', 'install.mjs')

function tmpDir(prefix = 'cw-install-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function toPosix(p) {
  return p.replace(/\\/g, '/')
}

const LOCK = [
  "lockfileVersion: '9.0'",
  '',
  'importers:',
  '',
  '  .:',
  '    dependencies:',
  '      dsh-computer-use-win:',
  '        specifier: 0.7.0',
  '        version: 0.7.0',
  '      dsh-flash-sale-plugin:',
  '        specifier: link:C:/x/flash',
  '        version: link:../../flash',
  '',
  'packages:',
  '',
  '  dsh-computer-use-win@0.7.0:',
  '    resolution: {integrity: sha512-abc}',
  '',
].join('\n') + '\n'

const BASE_MANIFEST = {
  name: 'dsh-profile-desktop',
  private: true,
  dependencies: { 'dsh-computer-use-win': '0.7.0' },
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
}

function setup(options = {}) {
  const home = options.home || tmpDir()
  const profile = options.profile || 'desktop'
  const profileDir = path.join(home, 'profiles', profile)
  fs.mkdirSync(profileDir, { recursive: true })
  if (options.manifest !== null) {
    const manifest = options.manifest === undefined ? BASE_MANIFEST : options.manifest
    fs.writeFileSync(path.join(profileDir, 'package.json'), JSON.stringify(manifest, undefined, 2) + '\n')
  }
  if (options.lock !== null) {
    fs.writeFileSync(path.join(profileDir, 'pnpm-lock.yaml'), options.lock === undefined ? LOCK : options.lock)
  }
  return { home, profile, profileDir }
}

function cleanup(env) {
  const link = path.join(env.profileDir, 'node_modules', PLUGIN_NAME)
  try { fs.rmdirSync(link) } catch (err) { /* 不是链接或不存在 */ }
  fs.rmSync(env.home, { recursive: true, force: true })
}

function backupsIn(dir) {
  return fs.readdirSync(dir).filter((n) => n.includes('.bak-cost-workbench-')).sort()
}

test('parseArgs：默认值与各种写法', () => {
  assert.deepEqual(parseArgs([]), { profile: 'desktop', dshHome: null, uninstall: false, dryRun: false, help: false })
  assert.equal(parseArgs(['-p', 'web']).profile, 'web')
  assert.equal(parseArgs(['--profile=tui']).profile, 'tui')
  assert.equal(parseArgs(['--dsh-home', 'D:/dsh']).dshHome, 'D:/dsh')
  assert.equal(parseArgs(['--dsh-home=C:/x']).dshHome, 'C:/x')
  const flags = parseArgs(['--uninstall', '--dry-run'])
  assert.equal(flags.uninstall, true)
  assert.equal(flags.dryRun, true)
  assert.equal(parseArgs(['-h']).help, true)
})

test('parseArgs：非法参数抛错', () => {
  assert.throws(() => parseArgs(['--nope']), /未知参数/)
  assert.throws(() => parseArgs(['--profile']), /需要一个 profile/)
  assert.throws(() => parseArgs(['--dsh-home']), /需要一个目录/)
  assert.throws(() => parseArgs(['--profile=']), /不能为空/)
})

test('resolveDshHome：显式参数 > DSH_HOME > ~/.dsh', () => {
  assert.equal(resolveDshHome('C:/custom/dsh', { DSH_HOME: 'C:/env/dsh' }), path.resolve('C:/custom/dsh'))
  assert.equal(resolveDshHome(null, { DSH_HOME: 'C:/env/dsh' }), path.resolve('C:/env/dsh'))
  assert.equal(resolveDshHome(null, {}), path.join(os.homedir(), '.dsh'))
})

test('editLock：按字母序插入、幂等、可移除且不影响其他内容', () => {
  const spec = 'link:C:/Users/me/dsh-cost-workbench'
  const version = 'link:../../../Documents/dsh-cost-workbench'
  const first = editLock(LOCK, { install: true, spec, version })
  assert.equal(first.changed, true)
  const lines = first.text.split('\n')
  const i = lines.indexOf('      ' + PLUGIN_NAME + ':')
  assert.ok(i > 0)
  assert.equal(lines[i + 1], '        specifier: ' + spec)
  assert.equal(lines[i + 2], '        version: ' + version)
  assert.equal(lines[i - 1], '        version: 0.7.0')
  assert.equal(lines[i + 3], '      dsh-flash-sale-plugin:')
  assert.ok(first.text.includes('packages:\n\n  dsh-computer-use-win@0.7.0:'))
  const again = editLock(first.text, { install: true, spec, version })
  assert.equal(again.changed, false)
  assert.equal(again.text, first.text)
  const removed = editLock(first.text, { install: false })
  assert.equal(removed.changed, true)
  assert.equal(removed.text, LOCK)
  assert.equal(editLock(removed.text, { install: false }).changed, false)
})

test('editLock：兼容缺少 dependencies、dependencies: {}、CRLF 与没有 importer 的文件', () => {
  const spec = 'link:C:/x/cw'
  const version = 'link:../cw'
  const noDeps = "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    devDependencies:\n      foo:\n        specifier: 1.0.0\n        version: 1.0.0\n\npackages: {}\n"
  const a = editLock(noDeps, { install: true, spec, version })
  assert.equal(a.changed, true)
  assert.equal(a.text, "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      dsh-cost-workbench:\n        specifier: link:C:/x/cw\n        version: link:../cw\n    devDependencies:\n      foo:\n        specifier: 1.0.0\n        version: 1.0.0\n\npackages: {}\n")

  const empty = "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies: {}\n\npackages: {}\n"
  const b = editLock(empty, { install: true, spec, version })
  assert.equal(b.changed, true)
  assert.ok(b.text.includes('  .:\n    dependencies:\n      dsh-cost-workbench:\n        specifier: link:C:/x/cw\n        version: link:../cw\n\npackages: {}\n'))

  const crlf = LOCK.replace(/\n/g, '\r\n')
  const c = editLock(crlf, { install: true, spec, version })
  assert.equal(c.changed, true)
  assert.ok(c.text.includes('\r\n'))
  assert.equal(/[^\r]\n/.test(c.text), false)
  assert.equal(editLock(c.text, { install: false }).text, crlf)

  const other = "lockfileVersion: '9.0'\n\nimporters:\n\n  sub:\n    dependencies:\n      foo:\n        specifier: 1.0.0\n        version: 1.0.0\n\npackages: {}\n"
  assert.equal(editLock(other, { install: true, spec, version }).changed, false)
  assert.equal(editLock(other, { install: false }).changed, false)
})

test('installProfile：首次安装写入依赖、bundles、锁文件、链接和备份', () => {
  const env = setup()
  try {
    const res = installProfile({ dshHome: env.home, profile: 'desktop', pluginDir: PLUGIN_ROOT, stamp: '20260101000000' })
    assert.equal(res.changed, true)
    assert.deepEqual(res.warnings, [])
    const pkg = JSON.parse(fs.readFileSync(path.join(env.profileDir, 'package.json'), 'utf8'))
    assert.equal(pkg.dependencies[PLUGIN_NAME], 'link:' + toPosix(PLUGIN_ROOT))
    assert.equal(pkg.dependencies['dsh-computer-use-win'], '0.7.0')
    assert.deepEqual(pkg.dsh.profile.bundles, ['@deepseek-ai/dsh-base', PLUGIN_NAME])

    const lock = fs.readFileSync(path.join(env.profileDir, 'pnpm-lock.yaml'), 'utf8')
    const rel = toPosix(path.relative(env.profileDir, PLUGIN_ROOT))
    assert.ok(lock.includes('      dsh-cost-workbench:\n        specifier: link:' + toPosix(PLUGIN_ROOT) + '\n        version: link:' + rel + '\n'))
    assert.ok(lock.includes('packages:\n\n  dsh-computer-use-win@0.7.0:'))

    const linkPath = path.join(env.profileDir, 'node_modules', PLUGIN_NAME)
    assert.ok(fs.lstatSync(linkPath).isSymbolicLink())
    assert.equal(fs.realpathSync(linkPath), fs.realpathSync(PLUGIN_ROOT))

    assert.deepEqual(backupsIn(env.profileDir), ['package.json.bak-cost-workbench-20260101000000', 'pnpm-lock.yaml.bak-cost-workbench-20260101000000'])
    assert.equal(fs.readFileSync(path.join(env.profileDir, 'package.json.bak-cost-workbench-20260101000000'), 'utf8'), JSON.stringify(BASE_MANIFEST, undefined, 2) + '\n')
    assert.equal(fs.readFileSync(path.join(env.profileDir, 'pnpm-lock.yaml.bak-cost-workbench-20260101000000'), 'utf8'), LOCK)
  } finally {
    cleanup(env)
  }
})

test('installProfile：重复运行是幂等的，不再改文件也不新增备份', () => {
  const env = setup()
  try {
    installProfile({ dshHome: env.home, profile: 'desktop', pluginDir: PLUGIN_ROOT, stamp: '20260101000000' })
    const pkgBefore = fs.readFileSync(path.join(env.profileDir, 'package.json'), 'utf8')
    const lockBefore = fs.readFileSync(path.join(env.profileDir, 'pnpm-lock.yaml'), 'utf8')
    const second = installProfile({ dshHome: env.home, profile: 'desktop', pluginDir: PLUGIN_ROOT, stamp: '20260101000001' })
    assert.equal(second.changed, false)
    assert.deepEqual(second.actions, [])
    assert.deepEqual(second.backups, [])
    assert.equal(fs.readFileSync(path.join(env.profileDir, 'package.json'), 'utf8'), pkgBefore)
    assert.equal(fs.readFileSync(path.join(env.profileDir, 'pnpm-lock.yaml'), 'utf8'), lockBefore)
    assert.deepEqual(backupsIn(env.profileDir), ['package.json.bak-cost-workbench-20260101000000', 'pnpm-lock.yaml.bak-cost-workbench-20260101000000'])
  } finally {
    cleanup(env)
  }
})

test('installProfile：--dry-run 不改任何文件', () => {
  const env = setup()
  try {
    const pkgBefore = fs.readFileSync(path.join(env.profileDir, 'package.json'), 'utf8')
    const res = installProfile({ dshHome: env.home, profile: 'desktop', pluginDir: PLUGIN_ROOT, dryRun: true, stamp: '20260101000000' })
    assert.equal(res.changed, true)
    assert.equal(res.dryRun, true)
    assert.ok(res.actions.some((a) => a.startsWith('将备份 package.json')))
    assert.ok(res.actions.some((a) => a.startsWith('node_modules/' + PLUGIN_NAME + ': 创建')))
    assert.equal(fs.readFileSync(path.join(env.profileDir, 'package.json'), 'utf8'), pkgBefore)
    assert.equal(fs.readFileSync(path.join(env.profileDir, 'pnpm-lock.yaml'), 'utf8'), LOCK)
    assert.equal(fs.existsSync(path.join(env.profileDir, 'node_modules')), false)
    assert.deepEqual(backupsIn(env.profileDir), [])
  } finally {
    cleanup(env)
  }
})

test('installProfile：没有锁文件时给出提示并跳过', () => {
  const env = setup({ lock: null })
  try {
    const res = installProfile({ dshHome: env.home, profile: 'desktop', pluginDir: PLUGIN_ROOT, stamp: '20260101000000' })
    assert.equal(res.changed, true)
    assert.equal(res.warnings.length, 1)
    assert.match(res.warnings[0], /pnpm-lock\.yaml/)
    assert.equal(fs.existsSync(path.join(env.profileDir, 'pnpm-lock.yaml')), false)
    assert.ok(fs.lstatSync(path.join(env.profileDir, 'node_modules', PLUGIN_NAME)).isSymbolicLink())
    assert.deepEqual(backupsIn(env.profileDir), ['package.json.bak-cost-workbench-20260101000000'])
  } finally {
    cleanup(env)
  }
})

test('installProfile：缺少 dependencies 与 dsh 字段时自动补全', () => {
  const env = setup({ manifest: { name: 'dsh-profile-desktop', private: true } })
  try {
    const res = installProfile({ dshHome: env.home, profile: 'desktop', pluginDir: PLUGIN_ROOT, stamp: '20260101000000' })
    assert.equal(res.changed, true)
    const pkg = JSON.parse(fs.readFileSync(path.join(env.profileDir, 'package.json'), 'utf8'))
    assert.equal(pkg.dependencies[PLUGIN_NAME], 'link:' + toPosix(PLUGIN_ROOT))
    assert.deepEqual(pkg.dsh.profile.bundles, [PLUGIN_NAME])
    assert.equal(pkg.name, 'dsh-profile-desktop')
  } finally {
    cleanup(env)
  }
})

test('installProfile：已有依赖有序时按字母序插入，无序时追加在末尾', () => {
  const sorted = setup({ manifest: { name: 'p', private: true, dependencies: { 'aaa-dep': '1.0.0', 'dsh-flash-sale-plugin': 'link:C:/x/flash', 'zzz-dep': '2.0.0' }, dsh: { profile: { bundles: [] } } } })
  try {
    installProfile({ dshHome: sorted.home, profile: 'desktop', pluginDir: PLUGIN_ROOT, stamp: '20260101000000' })
    const pkg = JSON.parse(fs.readFileSync(path.join(sorted.profileDir, 'package.json'), 'utf8'))
    assert.deepEqual(Object.keys(pkg.dependencies), ['aaa-dep', PLUGIN_NAME, 'dsh-flash-sale-plugin', 'zzz-dep'])
  } finally {
    cleanup(sorted)
  }
  const unsorted = setup({ manifest: { name: 'p', private: true, dependencies: { 'zzz-dep': '2.0.0', 'aaa-dep': '1.0.0' }, dsh: { profile: { bundles: [] } } } })
  try {
    installProfile({ dshHome: unsorted.home, profile: 'desktop', pluginDir: PLUGIN_ROOT, stamp: '20260101000000' })
    const pkg = JSON.parse(fs.readFileSync(path.join(unsorted.profileDir, 'package.json'), 'utf8'))
    assert.deepEqual(Object.keys(pkg.dependencies), ['zzz-dep', 'aaa-dep', PLUGIN_NAME])
  } finally {
    cleanup(unsorted)
  }
})

test('installProfile：链接位置已是真实目录时报错且不改任何文件', () => {
  const env = setup()
  try {
    const realDir = path.join(env.profileDir, 'node_modules', PLUGIN_NAME)
    fs.mkdirSync(realDir, { recursive: true })
    fs.writeFileSync(path.join(realDir, 'keep.txt'), 'keep')
    const pkgBefore = fs.readFileSync(path.join(env.profileDir, 'package.json'), 'utf8')
    assert.throws(() => installProfile({ dshHome: env.home, profile: 'desktop', pluginDir: PLUGIN_ROOT, stamp: '20260101000000' }), /不是链接/)
    assert.equal(fs.readFileSync(path.join(env.profileDir, 'package.json'), 'utf8'), pkgBefore)
    assert.equal(fs.readFileSync(path.join(env.profileDir, 'pnpm-lock.yaml'), 'utf8'), LOCK)
    assert.equal(fs.readFileSync(path.join(realDir, 'keep.txt'), 'utf8'), 'keep')
    assert.deepEqual(backupsIn(env.profileDir), [])
  } finally {
    cleanup(env)
  }
})

test('installProfile：profile 不存在或清单非法时给出明确错误', () => {
  const env = setup({ manifest: null })
  try {
    assert.throws(() => installProfile({ dshHome: env.home, profile: 'desktop', pluginDir: PLUGIN_ROOT }), /找不到 profile "desktop"/)
    fs.writeFileSync(path.join(env.profileDir, 'package.json'), '{ not json')
    assert.throws(() => installProfile({ dshHome: env.home, profile: 'desktop', pluginDir: PLUGIN_ROOT }), /不是合法 JSON/)
  } finally {
    cleanup(env)
  }
})

test('uninstallProfile：移除依赖、bundles、锁条目、链接并备份；重复运行幂等', () => {
  const env = setup()
  try {
    installProfile({ dshHome: env.home, profile: 'desktop', pluginDir: PLUGIN_ROOT, stamp: '20260101000000' })
    const res = uninstallProfile({ dshHome: env.home, profile: 'desktop', stamp: '20260101000001' })
    assert.equal(res.changed, true)
    assert.deepEqual(res.warnings, [])
    assert.deepEqual(res.actions, [
      'package.json: 删除 dependencies["' + PLUGIN_NAME + '"]',
      'package.json: 从 bundles 移除 "' + PLUGIN_NAME + '"',
      'pnpm-lock.yaml: 移除 importer "." 里的 ' + PLUGIN_NAME,
      'node_modules/' + PLUGIN_NAME + ': 删除链接',
    ])
    const pkg = JSON.parse(fs.readFileSync(path.join(env.profileDir, 'package.json'), 'utf8'))
    assert.deepEqual(pkg.dependencies, { 'dsh-computer-use-win': '0.7.0' })
    assert.deepEqual(pkg.dsh.profile.bundles, ['@deepseek-ai/dsh-base'])
    assert.equal(fs.readFileSync(path.join(env.profileDir, 'pnpm-lock.yaml'), 'utf8'), LOCK)
    assert.equal(fs.existsSync(path.join(env.profileDir, 'node_modules', PLUGIN_NAME)), false)
    assert.deepEqual(backupsIn(env.profileDir), [
      'package.json.bak-cost-workbench-20260101000000',
      'package.json.bak-cost-workbench-20260101000001',
      'pnpm-lock.yaml.bak-cost-workbench-20260101000000',
      'pnpm-lock.yaml.bak-cost-workbench-20260101000001',
    ])

    const again = uninstallProfile({ dshHome: env.home, profile: 'desktop', stamp: '20260101000002' })
    assert.equal(again.changed, false)
    assert.deepEqual(again.actions, [])
    assert.equal(backupsIn(env.profileDir).length, 4)
  } finally {
    cleanup(env)
  }
})

test('uninstallProfile：--dry-run 只预览；真实目录不删除并给出提示', () => {
  const env = setup()
  try {
    installProfile({ dshHome: env.home, profile: 'desktop', pluginDir: PLUGIN_ROOT, stamp: '20260101000000' })
    const dry = uninstallProfile({ dshHome: env.home, profile: 'desktop', dryRun: true, stamp: '20260101000001' })
    assert.equal(dry.changed, true)
    assert.equal(dry.actions.filter((a) => !a.startsWith('将备份')).length, 4)
    assert.equal(dry.actions.filter((a) => a.startsWith('将备份')).length, 2)
    assert.ok(fs.lstatSync(path.join(env.profileDir, 'node_modules', PLUGIN_NAME)).isSymbolicLink())
    assert.equal(backupsIn(env.profileDir).length, 2)
  } finally {
    cleanup(env)
  }

  const env2 = setup()
  try {
    const realDir = path.join(env2.profileDir, 'node_modules', PLUGIN_NAME)
    fs.mkdirSync(realDir, { recursive: true })
    fs.writeFileSync(path.join(realDir, 'keep.txt'), 'keep')
    const res = uninstallProfile({ dshHome: env2.home, profile: 'desktop', stamp: '20260101000000' })
    assert.equal(res.changed, false)
    assert.equal(res.warnings.length, 1)
    assert.match(res.warnings[0], /不是链接/)
    assert.equal(fs.readFileSync(path.join(realDir, 'keep.txt'), 'utf8'), 'keep')
  } finally {
    cleanup(env2)
  }
})

test('uninstallProfile：profile 不存在时报错', () => {
  const home = tmpDir()
  try {
    assert.throws(() => uninstallProfile({ dshHome: home, profile: 'nope' }), /找不到 profile "nope"/)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

function runCli(args) {
  const env = { ...process.env }
  delete env.DSH_HOME
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env })
}

test('CLI：--help 输出用法并以 0 退出', () => {
  const r = runCli(['--help'])
  assert.equal(r.status, 0)
  assert.match(r.stdout, /用法：node scripts\/install\.mjs/)
  assert.match(r.stdout, /--uninstall/)
})

test('CLI：在隔离的 DSH_HOME 上安装、预览与卸载', () => {
  const env = setup()
  try {
    const dry = runCli(['--dsh-home', env.home, '--profile', 'desktop', '--dry-run'])
    assert.equal(dry.status, 0)
    assert.match(dry.stdout, /\[预览\] 将执行：profile "desktop"/)
    assert.match(dry.stdout, /将备份 package\.json -> package\.json\.bak-cost-workbench-\d{14}/)
    assert.equal(dry.stdout.split('\n').filter((l) => l.startsWith('  - ')).length, 6)
    assert.deepEqual(backupsIn(env.profileDir), [])

    const inst = runCli(['--dsh-home', env.home, '-p', 'desktop'])
    assert.equal(inst.status, 0)
    assert.match(inst.stdout, /已完成：profile "desktop"/)
    assert.match(inst.stdout, /下一步：完全退出并重新打开 DSH 桌面版/)
    assert.equal(backupsIn(env.profileDir).length, 2)

    const again = runCli(['--dsh-home=' + env.home, '--profile=desktop'])
    assert.equal(again.status, 0)
    assert.match(again.stdout, /无需修改：profile "desktop" 已是目标状态/)

    const un = runCli(['--dsh-home', env.home, '--uninstall'])
    assert.equal(un.status, 0)
    assert.match(un.stdout, /已完成：profile "desktop"/)
    assert.equal(fs.readFileSync(path.join(env.profileDir, 'pnpm-lock.yaml'), 'utf8'), LOCK)

    const none = runCli(['--dsh-home', env.home, '--uninstall'])
    assert.equal(none.status, 0)
    assert.match(none.stdout, /无需修改/)
  } finally {
    cleanup(env)
  }
})

test('CLI：未知参数与不存在的 profile 以非 0 退出并给出中文提示', () => {
  const bad = runCli(['--nope'])
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /未知参数：--nope/)

  const home = tmpDir()
  try {
    const missing = runCli(['--dsh-home', home, '--profile', 'ghost'])
    assert.notEqual(missing.status, 0)
    assert.match(missing.stderr, /找不到 profile "ghost"/)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
