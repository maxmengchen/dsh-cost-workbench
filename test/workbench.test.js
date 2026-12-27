import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { createWorkbench, decodeZstdFrames, parseJsonLines, readConfigFile } from '../lib/workbench.js'
import { roundMoney } from '../lib/pricing.js'

const VALLEY = Date.UTC(2026, 11, 28, 12, 0, 0) // 周一 20:00 北京，谷价
const PEAK = Date.UTC(2026, 11, 28, 2, 0, 0) // 周一 10:00 北京，峰价

function tmpDir(prefix = 'cw-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function frames(texts, chunkSize = 2) {
  // 把文本拆成几段分别压缩再拼接，模拟真实会话文件的多帧 zstd（每帧都以换行结尾，和写入方一致）。
  const lines = texts.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const groups = []
  for (let i = 0; i < lines.length; i += chunkSize) {
    if (lines[i] === '') continue
    groups.push(lines.slice(i, i + chunkSize).join('\n') + '\n')
  }
  return Buffer.concat(groups.map((g) => zlib.zstdCompressSync(Buffer.from(g, 'utf8'))))
}

function jsonl(events) {
  return events.map((e) => JSON.stringify(e)).join('\n') + '\n'
}

function writeSession(sessionsDir, ws, id, events, { chunkSize = 2 } = {}) {
  const dir = path.join(sessionsDir, ws, id)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'session.v4.jsonl.zstd')
  fs.writeFileSync(file, frames(jsonl(events), chunkSize))
  return file
}

function msg(turn, step, provider, model, usage, time) {
  return { type: 'assistant/message', time, data: { turn, step, message: { role: 'assistant', source: { provider, model } }, usage } }
}

function setup() {
  const root = tmpDir()
  const dshHome = path.join(root, 'dsh')
  const sessionsDir = path.join(dshHome, 'sessions')
  fs.mkdirSync(sessionsDir, { recursive: true })
  return { root, dshHome, sessionsDir, configPath: path.join(dshHome, 'cost-workbench.json') }
}

test('decodeZstdFrames：多帧 zstd 逐帧解压并拼接', () => {
  const a = Buffer.from('{"type":"a"}\n', 'utf8')
  const b = Buffer.from('{"type":"b"}\n', 'utf8')
  const buf = Buffer.concat([zlib.zstdCompressSync(a), zlib.zstdCompressSync(b)])
  assert.equal(decodeZstdFrames(buf), '{"type":"a"}\n{"type":"b"}\n')
  // 单帧、Uint8Array 入参、帧之间夹垃圾字节都可以
  const junk = Buffer.concat([Buffer.from('junk-bytes'), zlib.zstdCompressSync(a), Buffer.from([0, 1, 2]), zlib.zstdCompressSync(b)])
  assert.equal(decodeZstdFrames(new Uint8Array(junk)), '{"type":"a"}\n{"type":"b"}\n')
  // 压缩数据内部偶然出现魔数 28 b5 2f fd 时，尝试解压失败会被跳过
  const tricky = Buffer.from('{"type":"x","pad":"\x28\xb5\x2f\xfd"}\n', 'utf8')
  assert.equal(decodeZstdFrames(zlib.zstdCompressSync(tricky)), tricky.toString('utf8'))
})

test('decodeZstdFrames：大量帧只解压一次，不重复拼接也不吞掉后续帧', () => {
  // 回归：旧实现从每个魔数出现的位置都解压到缓冲末尾；在 Node 24.22（Electron 44）里
  // zstdDecompressSync 会把后面的帧一并解出，几百帧的小文件会膨胀成几百 MB 的重复文本。
  const line = Buffer.from('{"type":"chunk","text":"hello world 你好"}\n', 'utf8')
  const frame = zlib.zstdCompressSync(line)
  const frames = 300
  const buf = Buffer.concat(Array.from({ length: frames }, () => frame))
  const out = decodeZstdFrames(buf)
  assert.equal(out, line.toString('utf8').repeat(frames))
  assert.equal(Buffer.byteLength(out), line.length * frames)
})

test('decodeZstdFrames：校验和、可跳过帧、截断的尾帧', () => {
  const a = Buffer.from('{"type":"a"}\n', 'utf8')
  const b = Buffer.from('{"type":"b"}\n', 'utf8')
  const constants = zlib.constants || {}
  // 带校验和的帧（尾部多 4 字节）：Node 版本支持该参数时顺带验证帧长计算
  let frameA = zlib.zstdCompressSync(a)
  if (constants.ZSTD_c_checksumFlag !== undefined) {
    const withChecksum = zlib.zstdCompressSync(a, { params: { [constants.ZSTD_c_checksumFlag]: 1 } })
    assert.ok(withChecksum.length > frameA.length)
    frameA = withChecksum
  }
  const skippable = Buffer.alloc(12)
  skippable.writeUInt32LE(0x184d2a53, 0) // 可跳过帧魔数 0x184D2A50..0x184D2A5F
  skippable.writeUInt32LE(4, 4)
  const frameB = zlib.zstdCompressSync(b)
  const truncated = frameB.subarray(0, Math.floor(frameB.length / 2))
  assert.equal(decodeZstdFrames(Buffer.concat([frameA, skippable, frameB])), '{"type":"a"}\n{"type":"b"}\n')
  // 尾帧只写了一半：前面的完整帧仍可用
  assert.equal(decodeZstdFrames(Buffer.concat([frameA, truncated])), '{"type":"a"}\n')
})

test('decodeZstdFrames：没有帧时报错', () => {
  assert.throws(() => decodeZstdFrames(Buffer.from('not zstd at all')), /没有可读的 zstd 帧/)
  assert.throws(() => decodeZstdFrames(Buffer.alloc(0)), /没有可读的 zstd 帧/)
})

test('parseJsonLines：跳过空行与坏行，只保留对象', () => {
  const events = parseJsonLines('\n{"type":"a","n":1}\n  \nnot json\n42\n"str"\nnull\n[1,2]\n{"type":"b"}\n{"type":"half"')
  assert.deepEqual(events, [{ type: 'a', n: 1 }, [1, 2], { type: 'b' }])
  assert.deepEqual(parseJsonLines(''), [])
  assert.deepEqual(parseJsonLines(null), [])
})

test('readConfigFile：缺失、合法、BOM、非法 JSON 与字段类型错误', () => {
  const dir = tmpDir()
  const p = path.join(dir, 'cost-workbench.json')
  assert.deepEqual(readConfigFile(p), { found: false, overrides: {}, holidays: [], error: null, warnings: [] })

  fs.writeFileSync(p, '\uFEFF{"overrides":{"a/b":"free"},"holidays":["2026-12-28"]}', 'utf8')
  assert.deepEqual(readConfigFile(p), { found: true, overrides: { 'a/b': 'free' }, holidays: ['2026-12-28'], error: null, warnings: [] })

  fs.writeFileSync(p, '{"overrides":"nope","holidays":"2026-12-28"}', 'utf8')
  const bad = readConfigFile(p)
  assert.equal(bad.found, true)
  assert.equal(bad.error, null)
  assert.equal(bad.overrides, 'nope')
  assert.deepEqual(bad.holidays, [])
  assert.equal(bad.warnings.length, 1)

  fs.writeFileSync(p, '{"overrides":', 'utf8')
  const broken = readConfigFile(p)
  assert.equal(broken.found, true)
  assert.equal(broken.error.startsWith('不是合法的 JSON：'), true)
  assert.deepEqual(broken.overrides, {})

  fs.writeFileSync(p, '[1,2]', 'utf8')
  assert.equal(readConfigFile(p).error, '配置文件顶层应该是一个对象')

  fs.writeFileSync(p, 'null', 'utf8')
  assert.equal(readConfigFile(p).error, '配置文件顶层应该是一个对象')

  fs.writeFileSync(p, '{}', 'utf8')
  assert.deepEqual(readConfigFile(p), { found: true, overrides: {}, holidays: [], error: null, warnings: [] })

  // 路径是目录（读取失败但不是 ENOENT）→ 报错而不是当作缺失
  const asDir = path.join(dir, 'sub')
  fs.mkdirSync(asDir)
  const e = readConfigFile(asDir)
  assert.equal(e.found, false)
  assert.match(e.error, /读取失败/)
})

test('createWorkbench：首次扫描、TTL 内复用缓存、强制刷新', async () => {
  const { dshHome, sessionsDir, configPath } = setup()
  writeSession(sessionsDir, 'ws-alpha', 'session-one', [
    { type: 'session', version: 4, id: 'session-one', createdAt: VALLEY - 1000, cwd: 'C:\\work\\alpha' },
    { type: 'session/title', time: VALLEY - 500, data: { title: '会话一' } },
    { type: 'turn/start', time: VALLEY - 400, data: { turn: 1 } },
    { type: 'step/start', time: VALLEY - 300, data: { turn: 1, step: 1 } },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1_000_000, outputTokens: 100_000 }, VALLEY),
    { type: 'step/end', time: VALLEY + 100 },
  ])
  writeSession(sessionsDir, 'ws-beta', 'session-two', [
    { type: 'session', version: 4, id: 'session-two', createdAt: PEAK - 1000, cwd: '/home/u/beta' },
    msg(1, 1, 'acme', 'mystery-1', { inputTokens: 500, outputTokens: 250 }, PEAK),
  ], { chunkSize: 10 })
  const logs = []
  const wb = createWorkbench({ dshHome, ttlMs: 60000, log: (level, message) => logs.push(level + ':' + message) })
  assert.equal(wb.sessionsDir, sessionsDir)
  assert.equal(wb.configPath, configPath)
  assert.equal(wb.ttlMs, 60000)

  const first = await wb.getOverview()
  assert.equal(first.ok, true)
  assert.equal(first.rescanned, true)
  assert.equal(typeof first.scanMs, 'number')
  assert.ok(first.scanMs >= 0)
  assert.equal(first.currency, 'CNY')
  assert.deepEqual(first.source, { dir: sessionsDir, missing: false, sourceError: null, files: 2, sessions: 2, errors: 0, changedFiles: 2 })
  assert.deepEqual(first.pricing, { configPath, configFound: false, overrideCount: 0, warnings: [], error: null })
  assert.equal(first.totals.sessions, 2)
  assert.equal(first.totals.cost, 1.4) // 1M × 1 + 0.1M × 4 = 1.4
  assert.equal(first.totals.unpricedCalls, 1)
  assert.equal(first.totals.steps, 1) // 数字，不是字符串
  assert.equal(first.totals.unpricedTokens, 750)
  assert.deepEqual(first.sessions.map((s) => s.id).sort(), ['session-one', 'session-two'])
  assert.deepEqual(logs, [])

  // TTL 内不重新扫描
  const second = await wb.getOverview()
  assert.equal(second.rescanned, false)
  assert.equal(second.scanMs, 0)
  assert.equal(second.source.changedFiles, 0)
  assert.equal(second.totals.cost, 1.4)
  assert.equal(second.generatedAt >= first.generatedAt, true)

  // force 会重新 stat 所有文件，但没变化的文件不重新解析
  const third = await wb.getOverview(true)
  assert.equal(third.rescanned, true)
  assert.equal(third.source.changedFiles, 0)
  assert.equal(third.source.files, 2)
  assert.equal(third.totals.cost, 1.4)
})

test('createWorkbench：ttlMs=0 时每次都重新扫描；并发请求共享同一次扫描', async () => {
  const { dshHome, sessionsDir } = setup()
  writeSession(sessionsDir, 'ws', 's1', [
    { type: 'session', id: 's1', createdAt: VALLEY, cwd: '/w' },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1_000_000 }, VALLEY),
  ])
  const wb = createWorkbench({ dshHome, ttlMs: 0 })
  const a = await wb.getOverview()
  const b = await wb.getOverview()
  assert.equal(a.rescanned, true)
  assert.equal(b.rescanned, true)
  assert.equal(b.source.changedFiles, 0)

  const [c, d] = await Promise.all([wb.getOverview(), wb.getOverview()])
  assert.equal(c.rescanned, true)
  assert.equal(d.rescanned, true)
  assert.equal(c.source.changedFiles, 0)
  assert.equal(c.totals.cost, 1)
})

test('createWorkbench：文件变化只重新解析变化的会话；新增与删除都会反映', async () => {
  const { dshHome, sessionsDir } = setup()
  const f1 = writeSession(sessionsDir, 'ws', 's1', [
    { type: 'session', id: 's1', createdAt: VALLEY, cwd: '/w' },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1_000_000 }, VALLEY),
  ])
  writeSession(sessionsDir, 'ws', 's2', [
    { type: 'session', id: 's2', createdAt: VALLEY, cwd: '/w' },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 2_000_000 }, VALLEY),
  ])
  const wb = createWorkbench({ dshHome, ttlMs: 60000 })
  const base1 = await wb.getOverview()
  assert.equal(base1.totals.cost, 3)

  // 给 s1 追加一帧新消息：大小和 mtime 都变
  const extra = frames(jsonl([msg(1, 2, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 500_000 }, VALLEY + 10)]), 10)
  fs.appendFileSync(f1, extra)
  const afterAppend = await wb.getOverview(true)
  assert.equal(afterAppend.source.changedFiles, 1) // 只有 s1 重新解析
  assert.equal(afterAppend.source.files, 2)
  assert.equal(afterAppend.totals.cost, 3.5)
  assert.equal(afterAppend.totals.modelCalls, 3)
  const s1 = afterAppend.sessions.find((s) => s.id === 's1')
  assert.equal(s1.cost, 1.5)
  assert.equal(s1.modelCalls, 2)

  // 新增第三个会话
  writeSession(sessionsDir, 'ws-other', 's3', [
    { type: 'session', id: 's3', createdAt: VALLEY, cwd: '/w3' },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-pro', { inputTokens: 1_000_000 }, VALLEY),
  ])
  const afterAdd = await wb.getOverview(true)
  assert.equal(afterAdd.source.files, 3)
  assert.equal(afterAdd.source.sessions, 3)
  assert.equal(afterAdd.source.changedFiles, 1)
  assert.equal(afterAdd.totals.cost, 3.5 + 4.5)

  // 删除会话 s2
  fs.rmSync(path.join(sessionsDir, 'ws', 's2'), { recursive: true, force: true })
  const afterDelete = await wb.getOverview(true)
  assert.equal(afterDelete.source.files, 2)
  assert.equal(afterDelete.source.sessions, 2)
  assert.equal(afterDelete.sessions.some((s) => s.id === 's2'), false)
  assert.equal(afterDelete.totals.cost, 1.5 + 4.5)
  assert.equal(await wb.getSession('s2'), null)
})

test('createWorkbench：损坏的会话文件不拖垮整体，并保留上一次成功解析的结果', async () => {
  const { dshHome, sessionsDir } = setup()
  const f1 = writeSession(sessionsDir, 'ws', 's1', [
    { type: 'session', id: 's1', createdAt: VALLEY, cwd: '/w' },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1_000_000 }, VALLEY),
  ])
  writeSession(sessionsDir, 'ws', 's2', [
    { type: 'session', id: 's2', createdAt: VALLEY, cwd: '/w' },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1_000_000 }, VALLEY),
  ])
  const logs = []
  const wb = createWorkbench({ dshHome, ttlMs: 0, log: (level, message) => logs.push(level + ':' + message) })
  const ok = await wb.getOverview()
  assert.equal(ok.totals.cost, 2)
  assert.equal(ok.source.errors, 0)

  // 把 s1 覆盖成非 zstd 垃圾数据
  fs.writeFileSync(f1, Buffer.from('this is not zstd data at all, definitely longer than before'))
  const after = await wb.getOverview(true)
  assert.equal(after.source.errors, 1)
  assert.equal(after.source.files, 2)
  assert.equal(after.source.changedFiles, 1)
  // s1 保留上一次成功解析的数据（cost 1），s2 正常重算
  assert.equal(after.totals.cost, 2)
  assert.equal(after.sessions.some((s) => s.id === 's1'), true)
  assert.equal(logs.length, 1)
  assert.match(logs[0], /^warn:读取会话失败 s1：/)
  assert.equal(after.ok, true)

  // 只有坏文件、之前也没有成功结果时：文件计数但不产生会话
  const fresh = createWorkbench({ dshHome, ttlMs: 0 })
  fs.rmSync(path.join(sessionsDir, 'ws', 's2'), { recursive: true, force: true })
  const onlyBad = await fresh.getOverview()
  assert.equal(onlyBad.source.files, 1)
  assert.equal(onlyBad.source.errors, 1)
  assert.equal(onlyBad.source.sessions, 0)
  assert.equal(onlyBad.sessions.length, 0)
})

test('createWorkbench：会话目录缺失或为空时返回空总览', async () => {
  const root = tmpDir()
  const dshHome = path.join(root, 'no-such-dsh')
  const wb = createWorkbench({ dshHome, ttlMs: 0 })
  const o = await wb.getOverview()
  assert.equal(o.ok, true)
  assert.equal(o.totals.sessions, 0)
  assert.equal(o.totals.cost, 0)
  assert.equal(o.source.missing, true)
  assert.equal(o.source.files, 0)
  assert.equal(o.source.dir, path.join(dshHome, 'sessions'))
  assert.deepEqual(o.sessions, [])
  assert.equal(await wb.getSession('anything'), null)

  // sessions 目录存在但为空 / 只有杂项文件
  const home2 = path.join(root, 'dsh2')
  fs.mkdirSync(path.join(home2, 'sessions', 'ws'), { recursive: true })
  fs.writeFileSync(path.join(home2, 'sessions', 'stray.txt'), 'x')
  fs.mkdirSync(path.join(home2, 'sessions', 'ws', 'not-a-session'), { recursive: true })
  const wb2 = createWorkbench({ dshHome: home2, ttlMs: 0 })
  const o2 = await wb2.getOverview()
  assert.equal(o2.source.missing, false)
  assert.equal(o2.source.files, 0)
  assert.equal(o2.source.errors, 0)
  assert.equal(o2.totals.sessions, 0)
})

test('createWorkbench：单价配置生效、配置变化清空缓存、坏配置回退内置价', async () => {
  const { dshHome, sessionsDir, configPath } = setup()
  writeSession(sessionsDir, 'ws', 's1', [
    { type: 'session', id: 's1', createdAt: VALLEY, cwd: '/w' },
    msg(1, 1, 'a100million', 'deepseek-v4.1-flash-1017', { inputTokens: 1_000_000, outputTokens: 100_000 }, VALLEY),
  ])
  writeSession(sessionsDir, 'ws', 's2', [
    { type: 'session', id: 's2', createdAt: PEAK, cwd: '/w' },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1_000_000 }, PEAK),
  ])
  const wb = createWorkbench({ dshHome, ttlMs: 60000 })
  const base1 = await wb.getOverview()
  // s1：第三方渠道按官方参考价 1.4；s2：峰价 2.0
  assert.equal(base1.totals.cost, 3.4)
  assert.equal(base1.pricing.configFound, false)
  const ref = base1.suggestions.find((s) => s.kind === 'reference-pricing')
  assert.ok(ref)
  assert.deepEqual(ref.methods[0].action, { type: 'free', keys: ['a100million/deepseek-v4.1-flash-1017'] })
  assert.equal(ref.methods[0].cta, '设为免费')
  assert.match(ref.methods[1].action.text, /"a100million\/deepseek-v4\.1-flash-1017": \{ "hit": \[0\.02, 0\.04\], "miss": \[1, 2\], "out": \[4, 8\] \}/)
  assert.equal(ref.methods[1].action.preview, true)
  // 没有免费模型时，免费统计为 0
  assert.deepEqual(base1.freeModels, [])
  assert.equal(base1.totals.freeCalls, 0)
  assert.equal(base1.totals.freeSaved, 0)

  // 写覆盖价：a100million 免费 + 节假日把周一按谷价
  fs.writeFileSync(configPath, JSON.stringify({ overrides: { 'a100million/*': 'free' }, holidays: ['2026-12-28'] }), 'utf8')
  const cfg1 = await wb.getOverview(true)
  assert.equal(cfg1.pricing.configFound, true)
  assert.equal(cfg1.pricing.overrideCount, 1)
  assert.equal(cfg1.pricing.error, null)
  assert.deepEqual(cfg1.pricing.warnings, [])
  assert.equal(cfg1.source.changedFiles, 2) // 配置 signature 变了 → 缓存清空，两个文件都重新折叠
  assert.equal(cfg1.totals.cost, 1) // s1 免费，s2 节假日按谷价 1.0
  assert.equal(cfg1.models.find((m) => m.provider === 'a100million').freeCalls, 1)
  assert.equal(cfg1.suggestions.some((s) => s.kind === 'reference-pricing'), false)
  // 免费模型单独列出，并按内置 Flash 参考价估算节省（s1 在谷价时段，原本要 1.4）
  assert.deepEqual(cfg1.freeModels.map((m) => m.key), ['a100million / deepseek-v4.1-flash-1017'])
  assert.equal(cfg1.freeModels[0].freeSaved, 1.4)
  assert.equal(cfg1.totals.freeCalls, 1)
  assert.equal(cfg1.totals.freeSaved, 1.4)
  assert.equal(cfg1.totals.cost, 1)

  // 配置没变时不会清缓存
  const cfg2 = await wb.getOverview(true)
  assert.equal(cfg2.source.changedFiles, 0)
  assert.equal(cfg2.totals.cost, 1)

  // 配置里有无效条目 → 警告 + 该条目不生效
  fs.writeFileSync(configPath, JSON.stringify({ overrides: { 'a100million/*': 'nope', 'deepseek/*': { hit: [1, 2, 3] } } }), 'utf8')
  const cfg3 = await wb.getOverview(true)
  assert.equal(cfg3.pricing.overrideCount, 0)
  assert.equal(cfg3.pricing.warnings.length, 2)
  assert.equal(cfg3.source.changedFiles, 2)
  assert.equal(cfg3.totals.cost, 3.4) // 回到内置参考价，节假日也取消了

  // 配置不是合法 JSON → pricing.error，但继续用内置价
  fs.writeFileSync(configPath, '{ not json', 'utf8')
  const cfg4 = await wb.getOverview(true)
  assert.match(cfg4.pricing.error, /不是合法的 JSON/)
  assert.equal(cfg4.pricing.configFound, true)
  assert.equal(cfg4.pricing.overrideCount, 0)
  assert.equal(cfg4.totals.cost, 3.4)
  assert.equal(cfg4.ok, true)

  // 删除配置文件 → 回到“尚未创建”
  fs.rmSync(configPath)
  const cfg5 = await wb.getOverview(true)
  assert.equal(cfg5.pricing.configFound, false)
  assert.equal(cfg5.pricing.error, null)
  assert.equal(cfg5.totals.cost, 3.4)
})

test('createWorkbench：getSession 返回单会话明细，steps 截为前 30 个最贵步骤并附带本会话建议', async () => {
  const { dshHome, sessionsDir } = setup()
  const events = [
    { type: 'session', id: 's-big', createdAt: VALLEY - 1000, cwd: 'C:\\work\\big' },
    { type: 'session/title', time: VALLEY - 500, data: { title: '一个很长的会话' } },
  ]
  // 36 步，每步 0.05M 输入 × 1 = ¥0.05，第 i 步输出 i × 0.005M × 4 逐渐变贵
  for (let i = 1; i <= 36; i++) {
    events.push({ type: 'step/start', time: VALLEY + i, data: { turn: 1, step: i } })
    events.push(msg(1, i, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 50_000, outputTokens: i * 5_000 }, VALLEY + i * 10))
    events.push({ type: 'tool/call', time: VALLEY + i * 10 + 1, data: { turn: 1, step: i, callId: 'c' + i, name: 'read' } })
    events.push({ type: 'tool/result', time: VALLEY + i * 10 + 51, data: { turn: 1, step: i, message: { toolCallId: 'c' + i, isError: false } } })
  }
  events.push({ type: 'llm/retry', time: VALLEY + 5000, data: { turn: 1, step: 36 } })
  writeSession(sessionsDir, 'ws', 's-big', events)
  writeSession(sessionsDir, 'ws', 's-other', [
    { type: 'session', id: 's-other', createdAt: VALLEY, cwd: '/w' },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 3_000_000 }, VALLEY),
  ])
  const wb = createWorkbench({ dshHome, ttlMs: 60000 })

  const detail = await wb.getSession('s-big')
  assert.equal(detail.ok, true)
  assert.equal(detail.builtAt > 0, true)
  const s = detail.session
  assert.equal(s.id, 's-big')
  assert.equal(s.title, '一个很长的会话')
  assert.equal('file' in s, false)
  assert.equal('days' in s, false)
  assert.equal(s.totalSteps, 36)
  assert.equal(s.steps.length, 30)
  assert.equal(s.stepCount, 36)
  // steps 按费用降序：最贵的第 36 步在最前
  assert.equal(s.steps[0].key, 't1:s36')
  assert.equal(s.steps[0].cost, roundMoney(0.05 + 36 * 0.005 * 4))
  assert.deepEqual(s.steps.map((x) => x.step), Array.from({ length: 30 }, (_, i) => 36 - i))
  assert.equal(s.cost, roundMoney(36 * 0.05 + (36 * 37 / 2) * 0.005 * 4))
  assert.equal(s.cost, 15.12) // 36 × 0.05 + 0.02 × (1 + 2 + … + 36)
  assert.equal(s.toolCost, s.cost)
  assert.equal(s.chatCost, 0)
  assert.equal(s.retries, 1)
  assert.equal(s.tools[0].name, 'read')
  assert.equal(s.tools[0].calls, 36)
  assert.equal(s.tools[0].ms, 36 * 50)
  // 建议只带本会话的
  assert.ok(detail.suggestions.length > 0)
  assert.equal(detail.suggestions.every((x) => x.sessionId === 's-big'), true)

  const other = await wb.getSession('s-other')
  assert.equal(other.session.totalSteps, 1)
  assert.equal(other.session.steps.length, 1)
  assert.equal(other.session.cost, 3)
  assert.equal(other.suggestions.every((x) => x.sessionId === 's-other'), true)
  assert.equal(JSON.stringify(other.suggestions).includes('s-big'), false)

  assert.equal(await wb.getSession('s-big/../s-other'), null)
  assert.equal(await wb.getSession(''), null)
})

test('createWorkbench：默认读取 DSH_HOME 环境变量，显式 sessionsDir/configPath 优先', async () => {
  const { dshHome, sessionsDir } = setup()
  writeSession(sessionsDir, 'ws', 's1', [
    { type: 'session', id: 's1', createdAt: VALLEY, cwd: '/w' },
    msg(1, 1, 'deepseek', 'deepseek-v4.1-flash', { inputTokens: 1_000_000 }, VALLEY),
  ])
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  try {
    const fromEnv = createWorkbench({ ttlMs: 0 })
    assert.equal(fromEnv.sessionsDir, sessionsDir)
    assert.equal(fromEnv.configPath, path.join(dshHome, 'cost-workbench.json'))
    assert.equal((await fromEnv.getOverview()).totals.cost, 1)
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
  }
  const custom = createWorkbench({ dshHome: path.join(tmpDir(), 'ignored'), sessionsDir, configPath: path.join(dshHome, 'custom.json'), ttlMs: 0 })
  assert.equal(custom.sessionsDir, sessionsDir)
  assert.equal(custom.configPath, path.join(dshHome, 'custom.json'))
  const o = await custom.getOverview()
  assert.equal(o.totals.cost, 1)
  assert.equal(o.pricing.configPath, path.join(dshHome, 'custom.json'))
  const refreshed = await custom.refresh()
  assert.equal(refreshed.ok, true)
  assert.equal(refreshed.totals.cost, 1)
})
