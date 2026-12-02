import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { applyScriptOp, migrateRemap } from '../lib/script_ops.js'
import { apply } from '../index.js'
import { canvasFileOf, episodeFileOf } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

// ── 基准逐字稿：R01~R04（分节 A/A/B/B），voice 即内容标识 ──
const ROWS = [
  { no: 'R01', section: '冷开场', voice: 'v1', visual: 'p1', storyboard: '' },
  { no: 'R02', section: '冷开场', voice: 'v2', visual: 'p2', storyboard: '' },
  { no: 'R03', section: '论点', voice: 'v3', visual: 'p3', storyboard: 's3' },
  { no: 'R04', section: '论点', voice: 'v4', visual: 'p4', storyboard: '' },
]

const nosOf = rows => rows.map(row => row.no)
const voicesOf = rows => rows.map(row => row.voice)

test('insert-after 中部：新行继承分节拿下一号，后续全部顺延', () => {
  const result = applyScriptOp(ROWS, { type: 'insert-after', no: 'R02', voice: '插播一句', visual: '过渡卡' })
  assert.equal(result.error, undefined)
  assert.equal(result.createdNo, 'R03')
  assert.deepEqual(nosOf(result.rows), ['R01', 'R02', 'R03', 'R04', 'R05'])
  assert.equal(result.rows[2].voice, '插播一句')
  assert.equal(result.rows[2].section, '冷开场', '新行继承参照行的 section')
  assert.equal(result.rows[2].visual, '过渡卡')
  assert.equal(result.rows[2].storyboard, '', '分镜列继承空')
  assert.deepEqual(voicesOf(result.rows), ['v1', 'v2', '插播一句', 'v3', 'v4'])
  // 精确映射：R01/R02 不动，原 R03→R04、原 R04→R05；新行无旧 no 不在映射
  assert.deepEqual([...result.remap.entries()], [['R01', 'R01'], ['R02', 'R02'], ['R03', 'R04'], ['R04', 'R05']])
  assert.equal(result.remap.has('R03') && result.remap.get('R03'), 'R04')
})

test('insert-after 末尾：恒等映射（无人顺延），新行接尾号', () => {
  const result = applyScriptOp(ROWS, { type: 'insert-after', no: 'R04', voice: '结尾彩蛋' })
  assert.equal(result.createdNo, 'R05')
  assert.deepEqual(voicesOf(result.rows), ['v1', 'v2', 'v3', 'v4', '结尾彩蛋'])
  assert.deepEqual([...result.remap.entries()], [['R01', 'R01'], ['R02', 'R02'], ['R03', 'R03'], ['R04', 'R04']])
})

test('insert-after 首行后：R01 不动，R02 起顺延', () => {
  const result = applyScriptOp(ROWS, { type: 'insert-after', no: 'R01', voice: 'v新' })
  assert.equal(result.createdNo, 'R02')
  assert.deepEqual(nosOf(result.rows), ['R01', 'R02', 'R03', 'R04', 'R05'])
  assert.deepEqual([...result.remap.entries()], [['R01', 'R01'], ['R02', 'R03'], ['R03', 'R04'], ['R04', 'R05']])
})

test('up 首行 → unchanged；down 末行 → unchanged', () => {
  assert.deepEqual(applyScriptOp(ROWS, { type: 'up', no: 'R01' }), { unchanged: true })
  assert.deepEqual(applyScriptOp(ROWS, { type: 'down', no: 'R04' }), { unchanged: true })
})

test('up 正常交换：R03 上移 = R02/R03 内容互换，映射互指', () => {
  const result = applyScriptOp(ROWS, { type: 'up', no: 'R03' })
  assert.equal(result.createdNo, undefined, '调序无新行')
  assert.deepEqual(nosOf(result.rows), ['R01', 'R02', 'R03', 'R04'])
  assert.deepEqual(voicesOf(result.rows), ['v1', 'v3', 'v2', 'v4'], '内容互换，编号按位置重排')
  assert.deepEqual([...result.remap.entries()], [['R01', 'R01'], ['R02', 'R03'], ['R03', 'R02'], ['R04', 'R04']])
})

test('down 正常交换：与 up 对称（R02 下移 = R02/R03 互换）', () => {
  const result = applyScriptOp(ROWS, { type: 'down', no: 'R02' })
  assert.deepEqual(voicesOf(result.rows), ['v1', 'v3', 'v2', 'v4'])
  assert.deepEqual([...result.remap.entries()], [['R01', 'R01'], ['R02', 'R03'], ['R03', 'R02'], ['R04', 'R04']])
})

test('remap 精确性：键集=旧 no 全集（恒等项在内），不含新行号', () => {
  const result = applyScriptOp(ROWS, { type: 'insert-after', no: 'R03', voice: 'x' })
  assert.deepEqual([...result.remap.keys()].sort(), ['R01', 'R02', 'R03', 'R04'])
  assert.equal(result.remap.get('R04'), 'R05')
  assert.ok([...result.remap.keys()].includes('R05') === false, '新行 R05 无旧 no，不是映射键')
  assert.deepEqual([...result.startRemap.entries()], [[1, 1], [2, 2], [3, 3], [4, 5]], '句号映射同步产出')
})

test('边界报错：voice 空 / no 不存在 / 未知类型 / rows 非数组（返回 error 不 throw）', () => {
  assert.match(applyScriptOp(ROWS, { type: 'insert-after', no: 'R02', voice: '   ' }).error, /口播不能为空/)
  assert.match(applyScriptOp(ROWS, { type: 'insert-after', no: 'R09', voice: 'x' }).error, /镜头编号不存在：R09/)
  assert.match(applyScriptOp(ROWS, { type: 'up', no: 'R09' }).error, /镜头编号不存在：R09/)
  assert.match(applyScriptOp(ROWS, { type: 'down', no: 'R09' }).error, /镜头编号不存在：R09/)
  assert.match(applyScriptOp(ROWS, { type: 'wat', no: 'R02' }).error, /未知操作类型/)
  assert.match(applyScriptOp(null, { type: 'up', no: 'R01' }).error, /rows 必须是数组/)
})

test('migrateRemap：cards 键换新号（后到覆盖先到兜底）+ 不 mutate 入参', () => {
  const remap = new Map([['R02', 'R03'], ['R03', 'R04']])
  const card2 = { rev: 1, design: 'd2', source: 'ai', updatedAt: 't' }
  const card3 = { rev: 2, design: 'd3', source: 'human', updatedAt: 't' }
  const cards = { R02: card2, R03: card3, R01: { rev: 1, design: 'd1', source: 'ai', updatedAt: 't' } }
  const migrated = migrateRemap(remap, { cards, annotations: [] })
  assert.deepEqual(Object.keys(migrated.cards).sort(), ['R01', 'R03', 'R04'])
  assert.equal(migrated.cards.R03, card2, '原 R02 设计卡跟到新 R03')
  assert.equal(migrated.cards.R04, card3, '原 R03 设计卡跟到新 R04')
  assert.equal(cards.R02, card2, '入参 cards 不 mutate')
  // 冲突兜底：两条旧卡映射到同一新号时后到覆盖先到
  const clashed = migrateRemap(new Map([['R02', 'R04'], ['R03', 'R04']]), { cards, annotations: [] })
  assert.equal(clashed.cards.R04, card3, '后到覆盖先到')
})

test('migrateRemap：W3C 批注句号跟内容走，产物批注原样保留', () => {
  // insert-after R01：句号 1→1、2→3、3→4、4→5
  const { remap, startRemap } = applyScriptOp(ROWS, { type: 'insert-after', no: 'R01', voice: 'x' })
  const scriptAnno = {
    id: 'a1',
    target: { artifactId: '', selector: { start: 2, exact: 'v2', prefix: '', suffix: '' } },
    body: { type: '评', value: '口播不顺', created: 't', creator: 'human' },
    resolved: false,
  }
  const artifactAnno = {
    id: 'a2',
    target: { artifactId: 'w1', selector: { start: 7, exact: '引用', prefix: '', suffix: '' } },
    body: { type: '亮', value: '', created: 't', creator: 'ai' },
    resolved: false,
  }
  const legacyAnno = { id: 'a3', rxx: 'R03', kind: 'comment', quote: 'q', text: '旧形状', resolved: false }
  const annotations = [scriptAnno, artifactAnno, legacyAnno]
  const migrated = migrateRemap(remap, { cards: {}, annotations }, startRemap)
  assert.equal(migrated.annotations[0].target.selector.start, 3, '原第 2 句的批注跟到新句号 3')
  assert.equal(migrated.annotations[0].target.selector.exact, 'v2', '锚定引文随内容保留')
  assert.equal(migrated.annotations[1].target.selector.start, 7, '产物批注不按句号迁移')
  assert.equal(migrated.annotations[2].rxx, 'R04', '旧扁平 rxx 兜底换号')
  assert.deepEqual(scriptAnno.target.selector.start, 2, '入参批注不 mutate')
})

test('migrateRemap：调序互换时句号互指（批注跟内容，不跟位置）', () => {
  const { remap, startRemap } = applyScriptOp(ROWS, { type: 'up', no: 'R03' })
  const onV2 = { id: 'a', target: { artifactId: '', selector: { start: 2, exact: 'v2', prefix: '', suffix: '' } }, body: { type: '删', value: '', created: 't', creator: 'human' }, resolved: false }
  const onV3 = { id: 'b', target: { artifactId: '', selector: { start: 3, exact: 'v3', prefix: '', suffix: '' } }, body: { type: '评', value: '', created: 't', creator: 'human' }, resolved: false }
  const migrated = migrateRemap(remap, { cards: {}, annotations: [onV2, onV3] }, startRemap)
  assert.equal(migrated.annotations[0].target.selector.start, 3, 'v2 的批注跟到 v2 的新位置')
  assert.equal(migrated.annotations[1].target.selector.start, 2, 'v3 的批注跟到 v3 的新位置')
})

// ── 端点链路：POST /deepboard-dev/api/script/op 落盘 + 画布镜头卡同步 ──

const EPISODE = {
  version: 1,
  rev: 5,
  title: '测试一期',
  script: {
    mdPath: '逐字稿.md',
    sha256: 'a'.repeat(64),
    rows: [
      { no: 'R01', section: '冷开场', voice: 'v1', visual: '', storyboard: '' },
      { no: 'R02', section: '冷开场', voice: 'v2', visual: '', storyboard: '' },
      { no: 'R03', section: '论点', voice: 'v3', visual: '', storyboard: '' },
    ],
  },
  cards: {
    R02: { rev: 1, design: '二卡设计', source: 'ai', updatedAt: '2026-11-30T00:00:00.000Z' },
    R03: { rev: 1, design: '三卡设计', source: 'human', updatedAt: '2026-11-30T00:00:00.000Z' },
  },
  annotations: [
    {
      id: 'a1',
      target: { artifactId: '', selector: { start: 2, exact: 'v2', prefix: '', suffix: '' } },
      body: { type: '评', value: '节奏问题', created: '2026-11-30T00:00:00.000Z', creator: 'human' },
      resolved: false,
    },
    {
      id: 'a2',
      target: { artifactId: '', selector: { start: 3, exact: 'v3', prefix: '', suffix: '' } },
      body: { type: '删', value: '这句砍掉', created: '2026-11-30T00:00:00.000Z', creator: 'human' },
      resolved: false,
    },
  ],
  stages: { script: 'done', cards: 'active' },
  promptTemplate: '模板',
}

function fakeReq(method, url, body) {
  const req = { method, url }
  if (body !== undefined) {
    const chunks = [Buffer.from(JSON.stringify(body), 'utf8')]
    req[Symbol.asyncIterator] = () => (async function* () {
      for (const chunk of chunks) yield chunk
    })()
  }
  return req
}

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-script-op-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(dirname(episodeFileOf(dir)), { recursive: true })
  await writeFile(episodeFileOf(dir), JSON.stringify(EPISODE, null, 2), 'utf8')
  await writeFile(canvasFileOf(dir), JSON.stringify({
    nodes: {
      R01: { kind: 'script_card', rxx: 'R01', x: 0, y: 120 },
      R02: { kind: 'script_card', rxx: 'R02', x: 380, y: 120 },
      R03: { kind: 'script_card', rxx: 'R03', x: 760, y: 120, locked: true },
      ai1: { kind: 'ai', instruction: '', x: 1140, y: 120 },
    },
    edges: [{ from: 'R03', to: 'ai1', seq: 0 }],
    positions: { R03: { x: 760, y: 120 } },
    camera: { x: 0, y: 0, zoom: 1 },
  }), 'utf8')
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dir } }] })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  return { dir, api }
}

async function call(api, method, url, body) {
  const res = fakeRes()
  await api(fakeReq(method, url, body), res)
  return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
}

test('端点 insert-after：rows/cards/批注迁移落盘，画布卡改名+新卡补建+边引用跟随', async t => {
  const { dir, api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/script/op', {
    op: { type: 'insert-after', no: 'R02', voice: '插播', visual: '过渡卡' },
  })
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.createdNo, 'R03')
  assert.deepEqual(body.remap, { R01: 'R01', R02: 'R02', R03: 'R04' })
  assert.match(body.note, /不回写逐字稿源 md/, 'md 不回写口径随回执提示')

  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.deepEqual(onDisk.script.rows.map(row => row.no), ['R01', 'R02', 'R03', 'R04'])
  assert.equal(onDisk.script.rows[2].voice, '插播')
  assert.deepEqual(Object.keys(onDisk.cards).sort(), ['R02', 'R04'], '设计卡键随映射换号')
  assert.equal(onDisk.cards.R02.design, '二卡设计', 'R02 不动：设计卡原位保留')
  assert.equal(onDisk.cards.R04.design, '三卡设计', '原 R03 设计跟到新 R04')
  assert.equal(onDisk.annotations[0].target.selector.start, 2, 'v2 的批注跟内容（v2 没动，句号不变）')
  assert.equal(onDisk.annotations[1].target.selector.start, 4, 'v3 的批注跟内容（v3 顺延到句 4）')
  assert.equal(body.episodeRev, onDisk.rev)

  const canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.deepEqual(Object.keys(canvas.nodes).sort(), ['R01', 'R02', 'R03', 'R04', 'ai1'])
  assert.equal(canvas.nodes.R04.rxx, 'R04', '原 R03 卡改名 R04')
  assert.equal(canvas.nodes.R04.locked, true, '卡面字段随改名保留')
  assert.equal(canvas.nodes.R03.x === undefined, false, '新卡已落位')
  assert.equal(canvas.nodes.R03.rxx, 'R03')
  assert.deepEqual(canvas.edges, [{ from: 'R04', to: 'ai1', seq: 0 }], '边 from/to 引用跟随')
  assert.deepEqual(canvas.positions.R04, { x: 760, y: 120 }, '遗留 positions 键跟随')

  // 源 md 不回写：episode.script.mdPath 记录不变（本测试项目里也没有真 md 文件被改动）
  assert.equal(onDisk.script.mdPath, '逐字稿.md')
})

test('端点 up/down：unchanged 分支 200 不落盘；参数错误 400；rev 随操作递增', async t => {
  const { dir, api } = await setup(t)
  const top = await call(api, 'POST', '/deepboard-dev/api/script/op', { op: { type: 'up', no: 'R01' } })
  assert.equal(top.status, 200)
  assert.deepEqual({ ok: top.body.ok, unchanged: top.body.unchanged }, { ok: true, unchanged: true })

  const bad = await call(api, 'POST', '/deepboard-dev/api/script/op', { op: { type: 'insert-after', no: 'R02', voice: '' } })
  assert.equal(bad.status, 400)
  assert.match(bad.body.error, /口播不能为空/)

  const missing = await call(api, 'POST', '/deepboard-dev/api/script/op', { op: { type: 'down', no: 'R09' } })
  assert.equal(missing.status, 400)
  assert.match(missing.body.error, /镜头编号不存在/)

  const noOp = await call(api, 'POST', '/deepboard-dev/api/script/op', {})
  assert.equal(noOp.status, 400)
  assert.match(noOp.body.error, /缺少 op/)

  const down = await call(api, 'POST', '/deepboard-dev/api/script/op', { op: { type: 'down', no: 'R02' } })
  assert.equal(down.status, 200)
  assert.deepEqual(down.body.remap, { R01: 'R01', R02: 'R03', R03: 'R02' })

  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.deepEqual(voicesOf(onDisk.script.rows), ['v1', 'v3', 'v2'])
  assert.equal(onDisk.rev, EPISODE.rev + 1, 'rev 乐观锁随写递增')
})
