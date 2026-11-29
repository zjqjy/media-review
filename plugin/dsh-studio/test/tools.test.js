import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { apply } from '../index.js'
import { episodeFileOf, canvasFileOf } from '../lib/episode.js'
import { DERIVED_GAP, EST_HEIGHT } from '../lib/artifacts.js'
import { fakeCtx } from './helpers.js'

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-studio-tools-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const episode = {
    version: 1,
    rev: 3,
    title: '测试一期',
    script: {
      mdPath: '逐字稿.md',
      sha256: 'a'.repeat(64),
      rows: [
        { no: 'R01', section: '冷开场', voice: '你好呀', visual: '' },
        { no: 'R02', section: '正片', voice: '接下来我们聊聊', visual: '' },
      ],
    },
    cards: { R01: { rev: 1, design: '旧设计', source: 'human', updatedAt: '2026-11-28T00:00:00.000Z' } },
    annotations: [
      { id: 'a1', rxx: 'R01', kind: 'comment', quote: '你好', text: '开场慢半拍', resolved: false, createdAt: '2026-11-28T00:00:00.000Z' },
      { id: 'a2', rxx: 'R02', kind: 'replace', quote: '接下来', text: '顺一下节奏', resolved: true, createdAt: '2026-11-28T00:00:00.000Z' },
    ],
    stages: { script: 'done', cards: 'active' },
    promptTemplate: '给 R{no} 做画面设计…现有批注：{annotations}',
  }
  await mkdir(dirname(episodeFileOf(dir)), { recursive: true })
  await writeFile(episodeFileOf(dir), JSON.stringify(episode, null, 2), 'utf8')
  await writeFile(canvasFileOf(dir), JSON.stringify({
    nodes: { ai1: { kind: 'ai', instruction: '', x: 100, y: 200 } },
    edges: [], positions: {}, camera: { x: 0, y: 0, zoom: 1 },
  }), 'utf8')
  const captured = {}
  const tools = { register: definition => { captured[definition.name] = definition } }
  const { ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dir } }] })
  ctx.inject = (_deps, cb) => cb({ get: key => (key === 'tools' ? tools : undefined), effect: fn => fn() })
  apply(ctx)
  return { dir, captured }
}

const signal = () => new AbortController().signal

test('工具注册：经 ctx.inject 的 tools 服务捕获两个 studio_* 定义', async t => {
  const { captured } = await setup(t)
  assert.ok(captured['studio_get_episode'], '应注册 studio_get_episode')
  assert.ok(captured['studio_write_card'], '应注册 studio_write_card')
  assert.match(captured['studio_get_episode'].description, /画面设计|工作台/)
  assert.deepEqual(captured['studio_write_card'].parameters.required, ['no', 'design'])
})

test('工具注册：studio_get_canvas 同款双保险（何时该用写在描述里）', async t => {
  const { captured } = await setup(t)
  const definition = captured['studio_get_canvas']
  assert.ok(definition, '应注册 studio_get_canvas')
  assert.match(definition.description, /画布全貌|上游链|之前轮次/, '描述写清何时该用')
  assert.match(definition.description, /不要凭记忆猜/)
  assert.match(definition.description, /focus/, '描述写明超 50 节点预算的 focus 用法')
  assert.deepEqual(definition.parameters.required, [], 'cwd/focus 均可缺省')
  assert.match(definition.parameters.properties.focus.description, /邻域/)
})

test('工具注册降级：无 ctx.inject 时走 ctx.tools 直注', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-studio-tools-fb-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const captured = {}
  const { ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dir } }] })
  ctx.tools = { register: definition => { captured[definition.name] = definition } }
  apply(ctx)
  assert.ok(captured['studio_get_episode'] && captured['studio_write_card'], '降级路径应注册两个工具')
  assert.ok(captured['studio_get_canvas'], '降级路径同样注册查询工具')
})

test('studio_get_canvas：工具执行与端点同源（全图关键行+渲染提示行）', async t => {
  const { dir, captured } = await setup(t)
  const canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  canvas.nodes.n1 = { kind: 'sticky', text: '记一笔', x: 0, y: 0 }
  canvas.edges = [{ from: 'n1', to: 'ai1', seq: 0, note: '只要前五秒' }]
  await writeFile(canvasFileOf(dir), JSON.stringify(canvas), 'utf8')
  const value = await captured['studio_get_canvas'].execute({}, { signal: signal() })
  assert.equal(value.scope, 'full')
  assert.equal(value.totalNodes, 2)
  assert.deepEqual(value.edges, [{ from: 'n1', to: 'ai1', note: '只要前五秒' }])
  const [block] = captured['studio_get_canvas'].output.render({}, value)
  assert.equal(block.type, 'text')
  assert.match(block.text, /^\{.*\}$/m, '渲染文本首行是紧凑 JSON')
  assert.ok(!block.text.includes('\n提示：'), '非预算态无提示行')
  // cwd 显式指向另一项目仍走 cwdFor 口径
  const other = await mkdtemp(join(tmpdir(), 'dsh-studio-canvas-cwd-'))
  t.after(() => rm(other, { recursive: true, force: true }))
  const episodeB = {
    version: 1, rev: 1, title: 'B 项目',
    script: { mdPath: '', sha256: '', rows: [] },
    cards: {}, annotations: [], artifacts: [], stages: {}, promptTemplate: 't',
  }
  await mkdir(dirname(episodeFileOf(other)), { recursive: true })
  await writeFile(episodeFileOf(other), JSON.stringify(episodeB), 'utf8')
  const gotB = await captured['studio_get_canvas'].execute({ cwd: other }, { signal: signal() })
  assert.equal(gotB.title, 'B 项目')
  assert.equal(gotB.totalNodes, 0, '空画布回 0 节点（不报错）')
})

test('studio_get_episode：返回结构与渲染文本含关键字段', async t => {
  const { captured } = await setup(t)
  const value = await captured['studio_get_episode'].execute({}, { signal: signal() })
  assert.deepEqual(Object.keys(value).sort(), ['artifacts', 'cards', 'pendingAnnotations', 'rows', 'stage', 'title'])
  assert.deepEqual(value.artifacts, [], '无产物时 artifacts 为空数组')
  assert.equal(value.title, '测试一期')
  assert.equal(value.stage, 'cards')
  assert.deepEqual(value.rows, [
    { no: 'R01', section: '冷开场', voice: '你好呀' },
    { no: 'R02', section: '正片', voice: '接下来我们聊聊' },
  ])
  assert.equal(value.cards.R01.rev, 1)
  assert.equal(value.pendingAnnotations.length, 1)
  assert.equal(value.pendingAnnotations[0].id, 'a1')
  const [block] = captured['studio_get_episode'].output.render({}, value)
  assert.equal(block.type, 'text')
  assert.ok(block.text.includes('"title":"测试一期"'), '渲染文本应是含 title 的紧凑 JSON')
  assert.ok(block.text.includes('"pendingAnnotations"'), '渲染文本应含未决批注')
  const [jsonLine, hintLine] = block.text.split('\n')
  assert.match(jsonLine, /^\{.*\}$/, '首行应为紧凑单行 JSON')
  assert.match(hintLine, /studio_import_script/, '末行应为无稿导入提示')
})

test('studio_write_card：已有卡回写 rev+1 且落盘 source=ai', async t => {
  const { dir, captured } = await setup(t)
  const value = await captured['studio_write_card'].execute({ no: 'R01', design: '新设计' }, { signal: signal() })
  assert.deepEqual(value, { ok: true, no: 'R01', cardRev: 2, episodeRev: 4 })
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.rev, 4)
  assert.equal(onDisk.cards.R01.rev, 2)
  assert.equal(onDisk.cards.R01.design, '新设计')
  assert.equal(onDisk.cards.R01.source, 'ai')
  assert.match(onDisk.cards.R01.updatedAt, /^\d{4}-\d{2}-\d{2}T/)
  const [block] = captured['studio_write_card'].output.render({}, value)
  assert.equal(block.type, 'text')
  assert.match(block.text, /R01 画面设计已回写（第 2 版）/)
})

test('studio_write_card：全新镜头从第 1 版起', async t => {
  const { captured } = await setup(t)
  const value = await captured['studio_write_card'].execute({ no: 'R02', design: '从零设计' }, { signal: signal() })
  assert.deepEqual(value, { ok: true, no: 'R02', cardRev: 1, episodeRev: 4 })
})

test('studio_write_card：编号不存在 → 中文报错', async t => {
  const { captured } = await setup(t)
  await assert.rejects(
    captured['studio_write_card'].execute({ no: 'R99', design: 'x' }, { signal: signal() }),
    error => /镜头编号不存在/.test(error.message),
  )
})

test('studio_write_card：非法参数 → 中文报错', async t => {
  const { captured } = await setup(t)
  await assert.rejects(captured['studio_write_card'].execute({}, { signal: signal() }), error => /no/.test(error.message))
  await assert.rejects(
    captured['studio_write_card'].execute({ no: 'R01' }, { signal: signal() }),
    error => /design/.test(error.message),
  )
  await assert.rejects(
    captured['studio_write_card'].execute({ no: 'R01', design: '   ' }, { signal: signal() }),
    error => /design/.test(error.message),
  )
})

test('studio_*：cwd 显式指向另一项目，缺省仍走会话工作区', async t => {
  const { dir, captured } = await setup(t)
  const dirB = await mkdtemp(join(tmpdir(), 'dsh-studio-tools-b-'))
  t.after(() => rm(dirB, { recursive: true, force: true }))
  const episodeB = {
    version: 1,
    rev: 5,
    title: 'B 项目',
    script: { mdPath: '', sha256: '', rows: [{ no: 'B01', section: '正片', voice: 'B 词', visual: '' }] },
    cards: {},
    annotations: [],
    stages: {},
    promptTemplate: 't',
  }
  await mkdir(dirname(episodeFileOf(dirB)), { recursive: true })
  await writeFile(episodeFileOf(dirB), JSON.stringify(episodeB, null, 2), 'utf8')

  const gotB = await captured['studio_get_episode'].execute({ cwd: dirB }, { signal: signal() })
  assert.equal(gotB.title, 'B 项目')
  assert.deepEqual(gotB.rows, [{ no: 'B01', section: '正片', voice: 'B 词' }])

  const written = await captured['studio_write_card'].execute({ cwd: dirB, no: 'B01', design: 'B 设计' }, { signal: signal() })
  assert.deepEqual(written, { ok: true, no: 'B01', cardRev: 1, episodeRev: 6 })
  const onDiskB = JSON.parse(await readFile(episodeFileOf(dirB), 'utf8'))
  assert.equal(onDiskB.rev, 6)
  assert.equal(onDiskB.cards.B01.design, 'B 设计')
  const onDiskA = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDiskA.rev, 3, '显式 cwd 时不该动会话工作区项目')

  await assert.rejects(
    captured['studio_get_episode'].execute({ cwd: join(dir, 'no-such-dir') }, { signal: signal() }),
    error => /项目目录不存在/.test(error.message),
  )
})

const AI_MD = [
  '## 冷开场',
  '',
  '| 时间轴 | 口播 | 画面 |',
  '| --- | --- | --- |',
  '| 00:00-00:05 | AI 生成的口播 | 字幕卡 |',
].join('\n')

test('studio_import_script：全链路（解析→rows→stages 翻转→rev+1→渲染）', async t => {
  const { dir, captured } = await setup(t)
  const value = await captured['studio_import_script'].execute(
    { cwd: dir, markdown: AI_MD, title: 'AI 生成稿' },
    { signal: signal() },
  )
  assert.equal(value.ok, true)
  assert.equal(value.count, 1)
  assert.equal(value.range, 'R01')
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.script.mdPath, '')
  assert.equal(onDisk.script.sha256, createHash('sha256').update(AI_MD, 'utf8').digest('hex'))
  assert.deepEqual(onDisk.script.rows.map(row => row.no), ['R01'])
  assert.equal(onDisk.stages.research, 'done')
  assert.equal(onDisk.stages.outline, 'done')
  assert.equal(onDisk.stages.script, 'done')
  assert.equal(onDisk.stages.voiceover, 'skipped', '直拆路径口播阶段应标跳过')
  assert.equal(onDisk.stages.cards, 'active')
  assert.equal(onDisk.title, 'AI 生成稿')
  const [block] = captured['studio_import_script'].output.render({}, value)
  assert.match(block.text, /已导入 1 个镜头（R01）/)
})

test('studio_import_script：无稿项目导入后 write_card 可写', async t => {
  const { captured } = await setup(t)
  const dirB = await mkdtemp(join(tmpdir(), 'dsh-studio-tools-empty-'))
  t.after(() => rm(dirB, { recursive: true, force: true }))
  const empty = {
    version: 1,
    rev: 1,
    title: '无稿项目',
    script: { mdPath: '', sha256: '', rows: [] },
    cards: {},
    annotations: [],
    conversations: [],
    stages: { research: 'active', outline: 'locked', script: 'locked', cards: 'locked' },
    promptTemplate: 't',
  }
  await mkdir(dirname(episodeFileOf(dirB)), { recursive: true })
  await writeFile(episodeFileOf(dirB), JSON.stringify(empty, null, 2), 'utf8')

  const imported = await captured['studio_import_script'].execute(
    { cwd: dirB, markdown: `${AI_MD}\n\n## 论点一\n\n| 时间轴 | 口播 | 画面 |\n| --- | --- | --- |\n| 00:05-00:20 | 第二段 | 图表 |` },
    { signal: signal() },
  )
  assert.equal(imported.ok, true)
  assert.equal(imported.count, 2)
  assert.equal(imported.range, 'R01…R02')

  const written = await captured['studio_write_card'].execute(
    { cwd: dirB, no: 'R02', design: '导入后即可写卡' },
    { signal: signal() },
  )
  assert.deepEqual(written, { ok: true, no: 'R02', cardRev: 1, episodeRev: 3 })
})

test('studio_import_script：缺 markdown / cards 已定稿 → 中文报错', async t => {
  const { dir, captured } = await setup(t)
  await assert.rejects(
    captured['studio_import_script'].execute({ cwd: dir }, { signal: signal() }),
    error => /markdown/.test(error.message),
  )
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  onDisk.stages.cards = 'done'
  await writeFile(episodeFileOf(dir), JSON.stringify(onDisk, null, 2), 'utf8')
  await assert.rejects(
    captured['studio_import_script'].execute({ cwd: dir, markdown: AI_MD }, { signal: signal() }),
    error => /已定稿/.test(error.message),
  )
})

test('studio_import_script：镜头卡节点落盘且幂等（换稿不重复/不动坐标）', async t => {
  const { dir, captured } = await setup(t)
  const md = [
    '## 冷开场',
    '',
    '| 时间轴 | 口播 | 画面 |',
    '| --- | --- | --- |',
    '| 00:00-00:05 | 第一句 | 字幕卡 |',
    '',
    '## 论点一',
    '',
    '| 00:05-00:20 | 第二句 | 图表 |',
  ].join('\n')
  const value = await captured['studio_import_script'].execute(
    { cwd: dir, markdown: md, sourceNodeId: 'ai1' },
    { signal: signal() },
  )
  assert.equal(value.ok, true)
  assert.equal(value.count, 2)
  const canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.equal(canvas.nodes.R01.kind, 'script_card')
  assert.equal(canvas.nodes.R02.kind, 'script_card')
  assert.ok(canvas.nodes.R01.x > 100 + 360, '发起元素右侧成列')
  assert.equal(canvas.nodes.R02.y - canvas.nodes.R01.y, 150)
  const firstX = canvas.nodes.R01.x

  const again = await captured['studio_import_script'].execute(
    { cwd: dir, markdown: md },
    { signal: signal() },
  )
  assert.equal(again.ok, true)
  const canvas2 = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.equal(canvas2.nodes.R01.x, firstX, '已有节点坐标不动')
  assert.equal(Object.keys(canvas2.nodes).filter(id => id.startsWith('R')).length, 2, '不重复建节点')
})

test('studio_write_card：画布缺镜头卡自动补建', async t => {
  const { dir, captured } = await setup(t)
  await captured['studio_import_script'].execute(
    { cwd: dir, markdown: '## 冷开场\n\n| 时间轴 | 口播 | 画面 |\n| --- | --- | --- |\n| 00:00-00:05 | 你好 | 卡 |\n\n## 论点一\n\n| 时间轴 | 口播 | 画面 |\n| --- | --- | --- |\n| 00:05-00:20 | 第二句 | 图表 |' },
    { signal: signal() },
  )
  const raw = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  delete raw.nodes.R01
  await writeFile(canvasFileOf(dir), JSON.stringify(raw, null, 2), 'utf8')
  const kept = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.ok(kept.nodes.R02, '前置：R02 节点在')
  const keptX = kept.nodes.R02.x

  await captured['studio_write_card'].execute({ cwd: dir, no: 'R01', design: '补卡设计' }, { signal: signal() })
  const canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.equal(canvas.nodes.R01.kind, 'script_card')
  assert.equal(canvas.nodes.R02.x, keptX, '已有节点不受扰动')
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.cards.R01.design, '补卡设计')
})

test('studio_write_artifact：首写落位连边；派生回写 derivedFrom+正下方落位+去旧输出边', async t => {
  const { dir, captured } = await setup(t)
  const first = await captured['studio_write_artifact'].execute(
    { cwd: dir, artifacts: [{ kind: 'text', id: 'v1', title: '宣传语', text: '第一版文案' }], sourceNodeId: 'ai1' },
    { signal: signal() },
  )
  assert.equal(first.ok, true)
  const nodeV1 = first.nodes[0].nodeId
  let canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.equal(canvas.nodes[nodeV1].kind, 'artifact')
  assert.ok(canvas.nodes[nodeV1].x > 100 + 360, '发起元素右侧成列')
  assert.ok(canvas.edges.some(edge => edge.from === 'ai1' && edge.to === nodeV1), 'AI→产物连线照旧生成')
  // 用户手连输入边：产物连回 AI 作输入（to=ai1 方向）——去旧边不许动它
  canvas.edges.push({ from: nodeV1, to: 'ai1', seq: canvas.edges.length })
  await writeFile(canvasFileOf(dir), JSON.stringify(canvas, null, 2), 'utf8')

  const second = await captured['studio_write_artifact'].execute(
    { cwd: dir, artifacts: [{ kind: 'text', id: 'v2', title: '宣传语 v2', text: '第二版文案' }], sourceNodeId: 'ai1', sourceArtifactId: 'v1' },
    { signal: signal() },
  )
  assert.equal(second.ok, true)
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.artifacts.length, 2)
  assert.equal(onDisk.artifacts[0].derivedFrom, undefined, '上游条目不带 derivedFrom')
  assert.equal(onDisk.artifacts[1].derivedFrom, 'v1', '派生条目记 derivedFrom')
  canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  const nodeV2 = second.nodes[0].nodeId
  assert.equal(canvas.nodes[nodeV2].x, canvas.nodes[nodeV1].x, '同 x 正下方')
  assert.equal(canvas.nodes[nodeV2].y, canvas.nodes[nodeV1].y + EST_HEIGHT + DERIVED_GAP, 'y=上游 y+节点高+间距 24')
  assert.equal(canvas.edges.some(edge => edge.from === 'ai1' && edge.to === nodeV1), false, 'AI→旧版输出边已摘除')
  assert.equal(canvas.edges.some(edge => edge.from === 'ai1' && edge.to === nodeV2), true, 'AI→新版连线生成')
  assert.equal(canvas.edges.some(edge => edge.from === nodeV1 && edge.to === 'ai1'), true, '用户手连的输入边（产物→AI）保留')
})

test('studio_write_artifact：sourceArtifactId 不存在 → 中文报错', async t => {
  const { dir, captured } = await setup(t)
  await assert.rejects(
    captured['studio_write_artifact'].execute(
      { cwd: dir, artifacts: [{ kind: 'text', id: 'v1', title: 'x', text: 'y' }], sourceArtifactId: 'nope' },
      { signal: signal() },
    ),
    error => /sourceArtifactId 不存在/.test(error.message),
  )
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(Array.isArray(onDisk.artifacts), false, '报错时不落产物条目')
})

test('studio_get_episode：artifacts 清单返回（派生带 derivedFrom，无派生省略）', async t => {
  const { dir, captured } = await setup(t)
  await captured['studio_write_artifact'].execute(
    { cwd: dir, artifacts: [{ kind: 'text', id: 'v1', title: '宣传语', text: '第一版' }] },
    { signal: signal() },
  )
  await captured['studio_write_artifact'].execute(
    { cwd: dir, artifacts: [{ kind: 'text', id: 'v2', title: '说人话版', text: '第二版' }], sourceArtifactId: 'v1' },
    { signal: signal() },
  )
  const value = await captured['studio_get_episode'].execute({}, { signal: signal() })
  assert.equal(value.artifacts.length, 2)
  assert.deepEqual(Object.keys(value.artifacts[0]).sort(), ['createdAt', 'id', 'kind', 'rel', 'title', 'turn'], '无派生省略 derivedFrom')
  assert.deepEqual(Object.keys(value.artifacts[1]).sort(), ['createdAt', 'derivedFrom', 'id', 'kind', 'rel', 'title', 'turn'])
  assert.equal(value.artifacts[0].id, 'v1')
  assert.equal(value.artifacts[0].kind, 'text')
  assert.match(value.artifacts[0].rel, /02_AI产出\//)
  assert.equal(value.artifacts[1].derivedFrom, 'v1')
})
