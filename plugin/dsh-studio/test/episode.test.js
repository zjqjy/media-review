import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ConflictError, EpisodeStore, InputError, NotFoundError,
  episodeFileOf, saveJson, validateCanvas, validateEpisode,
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

const ANNOTATION = { id: 'a1', rxx: 'R01', kind: 'comment', quote: '', text: '开场慢半拍', resolved: false, createdAt: '2026-11-28T00:00:00.000Z' }

test('validateEpisode：合法样例零错误', () => {
  assert.deepEqual(validateEpisode(validEpisode()), [])
  const skipped = validEpisode({ stages: { script: 'skipped', voiceover: 'skipped', cards: 'active' } })
  assert.deepEqual(validateEpisode(skipped), [], 'skipped 应为合法阶段态')
  assert.ok(validateEpisode(validEpisode({ stages: { script: 'off' } })).join('\n').includes('locked/active/done/skipped'))
})

test('validateEpisode：非对象与缺字段/类型错给出中文错误清单', () => {
  assert.deepEqual(validateEpisode(null), ['episode 必须是对象'])
  const errors = validateEpisode({
    version: 2,
    title: '',
    script: { mdPath: 3, sha256: 3, rows: 'x' },
    cards: [],
    annotations: [{ id: 'a1', kind: 'maybe' }],
    stages: { script: 'open' },
    promptTemplate: '',
  })
  const text = errors.join('\n')
  for (const piece of ['version', 'rev', 'title', 'script.mdPath', 'script.sha256', 'script.rows', 'cards', 'annotations[0].kind', 'annotations[0].rxx', 'annotations[0].resolved', 'stages.script', 'promptTemplate']) {
    assert.ok(text.includes(piece), `错误清单应包含 ${piece}`)
  }
  for (const line of errors) assert.match(line, /[\u4e00-\u9fff]/, `错误行应为中文：${line}`)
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
  const dir = await mkdtemp(join(tmpdir(), 'dsh-studio-episode-'))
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
    store.write(3, ep => { ep.annotations = [{ id: 'a2', kind: 'wat' }] }),
    error => error instanceof InputError && error.message.includes('annotations[0].kind') && error.message.includes('\n'),
  )
  assert.equal(JSON.parse(await readFile(episodeFileOf(dir), 'utf8')).rev, 3)
  await assert.rejects(store.write(3, ep => { ep.annotations = '坏数据' }), error => error instanceof InputError && /annotations 必须是数组/.test(error.message))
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
