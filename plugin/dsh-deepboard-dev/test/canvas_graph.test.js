import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { apply } from '../index.js'
import { episodeFileOf, canvasFileOf } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

// 端点单测基座：预置 episode（cards active + 未决批注 a1 + 两条产物）与画布（n1→ai1→v1，v2 独立），
// 经 prefix handler 以 GET /deepboard-dev/api/canvas-graph?... 应答。
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-canvas-graph-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const episode = {
    version: 1,
    rev: 3,
    title: '测试一期',
    script: {
      mdPath: '逐字稿.md',
      sha256: 'a'.repeat(64),
      rows: [{ no: 'R01', section: '冷开场', voice: '你好呀', visual: '' }],
    },
    cards: {},
    annotations: [
      { id: 'a1', rxx: 'R01', kind: 'comment', quote: '你好', text: '开场慢半拍', resolved: false, createdAt: '2026-11-28T00:00:00.000Z' },
      { id: 'a2', rxx: 'R01', kind: 'del', quote: '', text: '', resolved: true, createdAt: '2026-11-28T00:00:00.000Z' },
    ],
    stages: { script: 'done', cards: 'active' },
    artifacts: [
      { id: 'v1', kind: 'text', title: '宣传语', rel: '02_AI产出/t1/v1.md', turn: 't1', origin: { nodeId: 'ai1', session: 's1' }, createdAt: '2026-11-29T00:00:00.000Z' },
      { id: 'v2', kind: 'text', title: '说人话版', rel: '02_AI产出/t2/v2.md', turn: 't2', derivedFrom: 'v1', origin: { nodeId: 'ai1', session: 's1' }, createdAt: '2026-11-29T01:00:00.000Z' },
    ],
    promptTemplate: '给 R{no} 做画面设计…现有批注：{annotations}',
  }
  await mkdir(dirname(episodeFileOf(dir)), { recursive: true })
  await writeFile(episodeFileOf(dir), JSON.stringify(episode, null, 2), 'utf8')
  await writeFile(canvasFileOf(dir), JSON.stringify({
    nodes: {
      n1: { kind: 'sticky', text: '记一笔', x: 0, y: 0 },
      ai1: { kind: 'ai', instruction: '出宣传语', x: 100, y: 200 },
      v1: { kind: 'artifact', art: 'text', title: '宣传语', rel: '02_AI产出/t1/v1.md', x: 520, y: 200 },
      v2: { kind: 'artifact', art: 'text', title: '说人话版', rel: '02_AI产出/t2/v2.md', x: 520, y: 360 },
    },
    edges: [
      { from: 'n1', to: 'ai1', seq: 0, note: '只要前五秒' },
      { from: 'ai1', to: 'v1', seq: 1 },
    ],
    positions: {}, camera: { x: 0, y: 0, zoom: 1 },
  }), 'utf8')
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dir } }] })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  const call = async url => {
    const res = fakeRes()
    await api({ method: 'GET', url }, res)
    return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
  }
  return { dir, call }
}

test('canvas-graph 端点：全图摘要（节点/边/谱系/批注统计/轮次）', async t => {
  const { call } = await setup(t)
  const { status, body } = await call('/deepboard-dev/api/canvas-graph')
  assert.equal(status, 200)
  assert.equal(body.scope, 'full', '节点未超预算回全图')
  assert.equal(body.title, '测试一期')
  assert.equal(body.stage, 'cards')
  assert.equal(body.totalNodes, 4)
  assert.equal(body.totalEdges, 2)
  // 节点行：id/kind/中文标签/标题/坐标
  assert.deepEqual(
    body.nodes.find(row => row.id === 'v1'),
    { id: 'v1', kind: 'artifact', label: '产物', title: '宣传语', x: 520, y: 200 },
  )
  assert.deepEqual(
    body.nodes.find(row => row.id === 'ai1'),
    { id: 'ai1', kind: 'ai', label: 'AI', title: '出宣传语', x: 100, y: 200 },
  )
  // B2：便签/文本节点行带 text 全文（大文本不进处理包裹，AI 经本查询按需拉全文）
  assert.deepEqual(
    body.nodes.find(row => row.id === 'n1'),
    { id: 'n1', kind: 'sticky', label: '便签', title: '记一笔', text: '记一笔', x: 0, y: 0 },
  )
  // 边行：from/to/note（无边注省略 note）
  assert.deepEqual(body.edges, [
    { from: 'n1', to: 'ai1', note: '只要前五秒' },
    { from: 'ai1', to: 'v1' },
  ])
  // 产物谱系：v2 派生自 v1
  assert.deepEqual(body.artifacts, [
    { id: 'v1', title: '宣传语', rel: '02_AI产出/t1/v1.md', turn: 't1' },
    { id: 'v2', title: '说人话版', rel: '02_AI产出/t2/v2.md', turn: 't2', derivedFrom: 'v1' },
  ])
  // 批注统计：setup 旧扁平批注 a1（未决）归一为 artifactId=''（本期逐字稿），a2 已解决不进统计
  assert.deepEqual(body.annotations, { total: 2, pending: 1, pendingByArtifact: [{ artifactId: '', pending: 1 }] })
  assert.deepEqual(body.turns, [{ turn: 't1', artifacts: 1 }, { turn: 't2', artifacts: 1 }])
  assert.equal(body.hint, undefined, '非预算态无提示行')
})

test('canvas-graph 端点：focus 一跳邻域（中心+直连节点，边收缩到邻域内）', async t => {
  const { call } = await setup(t)
  const { status, body } = await call('/deepboard-dev/api/canvas-graph?focus=ai1')
  assert.equal(status, 200)
  assert.equal(body.scope, 'focus')
  assert.equal(body.focus, 'ai1')
  // ai1 的邻域=n1（入边）+v1（出边）；v2 无边相连不进邻域
  assert.deepEqual(body.nodes.map(row => row.id).sort(), ['ai1', 'n1', 'v1'])
  assert.deepEqual(body.edges, [{ from: 'n1', to: 'ai1', note: '只要前五秒' }, { from: 'ai1', to: 'v1' }])
  // 计数始终是全图口径（邻域截掉多少一目了然）
  assert.equal(body.totalNodes, 4)
  assert.equal(body.totalEdges, 2)
  // 谱系/批注/轮次不受预算影响（AI 深查上游链就是冲它们来的）
  assert.equal(body.artifacts.length, 2)
  assert.equal(body.turns.length, 2)
})

test('canvas-graph 端点：节点超 50 无 focus → 只回计数+提示（token 预算）', async t => {
  const { dir, call } = await setup(t)
  const raw = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  for (let i = 0; i < 55; i += 1) raw.nodes[`s${i}`] = { kind: 'sticky', text: `便签${i}`, x: i * 10, y: 0 }
  await writeFile(canvasFileOf(dir), JSON.stringify(raw), 'utf8')
  const { status, body } = await call('/deepboard-dev/api/canvas-graph')
  assert.equal(status, 200)
  assert.equal(body.scope, 'budget')
  assert.equal(body.totalNodes, 59, '计数是全图口径（55+原 4 个节点）')
  assert.deepEqual(body.nodes, [], '预算态不回节点清单')
  assert.deepEqual(body.edges, [], '预算态不回边清单')
  assert.match(body.hint, /focus/)
  assert.equal(body.artifacts.length, 2, '谱系仍完整回（AI 深查上游链靠它）')
  assert.equal(body.annotations.pending, 1)
})

test('canvas-graph 端点：focus 不存在 → 404 中文报错；cwd 显式传参生效', async t => {
  const { dir, call } = await setup(t)
  const missing = await call('/deepboard-dev/api/canvas-graph?focus=ghost')
  assert.equal(missing.status, 404)
  assert.match(missing.body.error, /画布节点不存在/)
  const explicit = await call(`/deepboard-dev/api/canvas-graph?cwd=${encodeURIComponent(dir)}`)
  assert.equal(explicit.status, 200)
  assert.equal(explicit.body.scope, 'full')
  assert.equal(explicit.body.title, '测试一期')
})
