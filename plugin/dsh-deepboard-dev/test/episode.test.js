import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ConflictError, EpisodeStore, InputError, NotFoundError,
  episodeFileOf, normalizeAnnotation, saveJson, validateCanvas, validateEpisode,
} from '../lib/episode.js'

function validEpisode(overrides = {}) {
  return {
    version: 1,
    rev: 1,
    title: '一期标题',
    script: { mdPath: '逐字稿.md', sha256: 'a'.repeat(64), rows: [{ no: 'R01', section: '冷开场', voice: '大家好', visual: '字幕卡' }] },
    cards: {},
    annotations: [],
    stages: { script: 'active', outline: 'locked' },
    promptTemplate: '给 R{no} 做画面设计…现有批注：{annotations}',
    ...overrides,
  }
}

// S11/M1：批注采 W3C Web Annotation 形状（target.selector.start=句号；body.type=删/换/评/亮）
const ANNOTATION = {
  id: 'a1',
  target: { artifactId: '', selector: { start: 1, exact: '', prefix: '', suffix: '' } },
  body: { type: '评', value: '开场慢半拍', created: '2026-11-28T00:00:00.000Z', creator: 'human' },
  resolved: false,
}

test('validateEpisode：合法样例零错误', () => {
  assert.deepEqual(validateEpisode(validEpisode()), [])
  const skipped = validEpisode({ stages: { script: 'skipped', voiceover: 'skipped', cards: 'active' } })
  assert.deepEqual(validateEpisode(skipped), [], 'skipped 应为合法阶段态')
  assert.ok(validateEpisode(validEpisode({ stages: { script: 'off' } })).join('\n').includes('locked/active/done/skipped'))
  // 第四列分镜可选：合法文本通过
  const withStoryboard = validEpisode({
    script: { mdPath: '逐字稿.md', sha256: 'a'.repeat(64), rows: [{ no: 'R01', section: '冷开场', voice: '大家好', visual: '字幕卡', storyboard: '推近logo' }] },
  })
  assert.deepEqual(validateEpisode(withStoryboard), [])
})

test('validateEpisode：非对象与缺字段/类型错给出中文错误清单', () => {
  assert.deepEqual(validateEpisode(null), ['episode 必须是对象'])
  const errors = validateEpisode({
    version: 2,
    title: '',
    script: { mdPath: 3, sha256: 3, rows: 'x' },
    cards: [],
    annotations: [{ id: 'a1', body: { type: 'nope' }, resolved: 'yes' }],
    stages: { script: 'open' },
    promptTemplate: '',
  })
  const text = errors.join('\n')
  for (const piece of ['version', 'rev', 'title', 'script.mdPath', 'script.sha256', 'script.rows', 'cards', 'annotations[0].target', 'annotations[0].body.type', 'annotations[0].resolved', 'stages.script', 'promptTemplate']) {
    assert.ok(text.includes(piece), `错误清单应包含 ${piece}`)
  }
  for (const line of errors) assert.match(line, /[\u4e00-\u9fff]/, `错误行应为中文：${line}`)
})

test('validateEpisode：W3C 批注字段逐项校验', () => {
  const errors = validateEpisode(validEpisode({
    annotations: [{
      id: '',
      target: { artifactId: 3, selector: { start: 0, exact: 1, prefix: 2, suffix: 3 } },
      body: { type: 'wat', value: 4, created: '', creator: '' },
      resolved: 'yes',
    }],
  }))
  const text = errors.join('\n')
  for (const piece of [
    'annotations[0].id',
    'annotations[0].target.artifactId',
    'annotations[0].target.selector.start',
    'annotations[0].target.selector.exact',
    'annotations[0].target.selector.prefix',
    'annotations[0].target.selector.suffix',
    'annotations[0].body.type',
    'annotations[0].body.value',
    'annotations[0].body.created',
    'annotations[0].body.creator',
    'annotations[0].resolved',
  ]) {
    assert.ok(text.includes(piece), `错误清单应包含 ${piece}`)
  }
})

test('normalizeAnnotation：旧扁平批读时升级为 W3C 形状，W3C 条目原样透传', () => {
  const legacy = normalizeAnnotation({ id: 'a1', rxx: 'R03', kind: 'replace', quote: '接下来', text: '顺一下节奏', resolved: true, createdAt: '2026-11-28T00:00:00.000Z' })
  assert.equal(legacy.id, 'a1')
  assert.equal(legacy.target.artifactId, '')
  assert.equal(legacy.target.selector.start, 3)
  assert.equal(legacy.target.selector.exact, '接下来')
  assert.equal(legacy.target.selector.prefix, '')
  assert.equal(legacy.target.selector.suffix, '')
  assert.equal(legacy.body.type, '换')
  assert.equal(legacy.body.value, '顺一下节奏')
  assert.equal(legacy.body.creator, 'legacy')
  assert.equal(legacy.resolved, true)
  const w3c = {
    id: 'a2',
    target: { artifactId: '', selector: { start: 1, exact: '', prefix: '', suffix: '' } },
    body: { type: '删', value: '', created: 'x', creator: 'human' },
    resolved: false,
  }
  assert.deepEqual(normalizeAnnotation(w3c), w3c, '已是 W3C 的条目原样返回')
  // 无法识别的形状不动，交给 validateEpisode 报错
  assert.deepEqual(normalizeAnnotation({ id: 'a3' }), { id: 'a3' })
  assert.deepEqual(normalizeAnnotation('x'), 'x')
})

test('validateEpisode：非法卡片与画布字段', () => {
  const errors = validateEpisode(validEpisode({
    cards: { R01: { rev: 0, design: 1, source: 'robot', updatedAt: '' } },
  }))
  const text = errors.join('\n')
  assert.ok(text.includes('cards.R01.rev'))
  assert.ok(text.includes('cards.R01.design'))
  assert.ok(text.includes('cards.R01.source'))
  assert.ok(text.includes('cards.R01.updatedAt'))
  assert.deepEqual(validateCanvas({ nodes: {}, edges: [], positions: {}, camera: { x: 0, y: 0, zoom: 1 } }), [])
  const canvasErrors = validateCanvas({ nodes: { n1: {} }, edges: [{ to: 'n2' }], positions: { n1: { x: 'a', y: 2 } }, camera: { x: 0, y: 0, zoom: 0 } })
  const canvasText = canvasErrors.join('\n')
  assert.ok(canvasText.includes('nodes.n1.kind'))
  assert.ok(canvasText.includes('edges[0].from'))
  assert.ok(canvasText.includes('positions.n1.x'))
  assert.ok(canvasText.includes('camera.zoom'))
})

async function tempWorkspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-episode-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('乐观 rev：rev=2 写 expectedRev=1 拒绝，=2 通过且 rev=3', async t => {
  const dir = await tempWorkspace(t)
  await saveJson(episodeFileOf(dir), validEpisode({ rev: 2 }))
  const store = new EpisodeStore(dir)
  await assert.rejects(
    store.write(1, ep => { ep.annotations = [ANNOTATION] }),
    error => error instanceof ConflictError && error.currentRev === 2 && error.expectedRev === 1 && /版本冲突/.test(error.message),
  )
  assert.equal(JSON.parse(await readFile(episodeFileOf(dir), 'utf8')).rev, 2)
  const episode = await store.write(2, ep => { ep.annotations = [ANNOTATION] })
  assert.equal(episode.rev, 3)
  assert.equal(episode.annotations.length, 1)
  assert.equal(JSON.parse(await readFile(episodeFileOf(dir), 'utf8')).rev, 3)
})

test('校验失败拒写：rev 不推进、文件保持原样', async t => {
  const dir = await tempWorkspace(t)
  await saveJson(episodeFileOf(dir), validEpisode({ rev: 3 }))
  const store = new EpisodeStore(dir)
  await assert.rejects(
    store.write(3, ep => { ep.annotations = [{ id: 'a2', body: { type: 'wat' }, resolved: false }] }),
    error => error instanceof InputError && error.message.includes('annotations[0].body.type') && error.message.includes('\n'),
  )
  assert.equal(JSON.parse(await readFile(episodeFileOf(dir), 'utf8')).rev, 3)
  await assert.rejects(store.write(3, ep => { ep.annotations = '坏数据' }), error => error instanceof InputError && /annotations 必须是数组/.test(error.message))
})

test('loadEpisode：盘上旧扁平批注读取即原位迁移为 W3C', async t => {
  const dir = await tempWorkspace(t)
  await saveJson(episodeFileOf(dir), validEpisode({
    annotations: [{ id: 'a1', rxx: 'R01', kind: 'del', quote: '', text: '删掉', resolved: false, createdAt: '2026-11-28T00:00:00.000Z' }],
  }))
  const store = new EpisodeStore(dir)
  const episode = await store.read()
  assert.equal(episode.annotations[0].target.selector.start, 1)
  assert.equal(episode.annotations[0].body.type, '删')
  assert.equal(episode.annotations[0].body.value, '删掉')
  // 迁移后的形状能原样写回（validate 通过）
  const saved = await store.write(episode.rev, ep => { ep.title = '迁移后再写' })
  assert.equal(saved.annotations[0].body.type, '删')
})

test('串行队列：并发写按提交顺序落盘', async t => {
  const dir = await tempWorkspace(t)
  await saveJson(episodeFileOf(dir), validEpisode())
  const store = new EpisodeStore(dir)
  const first = store.write(1, ep => { ep.title = '第一次' })
  const second = store.write(2, ep => { ep.title = '第二次' })
  await Promise.all([first, second])
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.rev, 3)
  assert.equal(onDisk.title, '第二次')
})

test('未初始化读取抛 NotFoundError；损坏 JSON 给中文错误', async t => {
  const dir = await tempWorkspace(t)
  const store = new EpisodeStore(dir)
  await assert.rejects(store.read(), error => error instanceof NotFoundError && /未初始化/.test(error.message))
  await mkdir(join(dir, '.studio'), { recursive: true })
  await writeFile(episodeFileOf(dir), '{oops', 'utf8')
  await assert.rejects(store.read(), error => error instanceof InputError && /不是有效 JSON/.test(error.message))
})
