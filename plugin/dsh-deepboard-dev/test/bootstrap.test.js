import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_PROMPT_TEMPLATE, PROJECT_TREE, STAGE_KEYS, bootstrapStudio, buildEpisode, defaultStages,
} from '../lib/bootstrap.js'
import { ConflictError, InputError, NotFoundError, canvasFileOf, episodeFileOf } from '../lib/episode.js'

const MD = [
  '# 一期',
  '',
  '## 冷开场',
  '',
  '| 时间轴 | 口播 | 画面 |',
  '| --- | --- | --- |',
  '| 00:00-00:05 | 你好 | 字幕卡 |',
  '',
  '## 论点一',
  '',
  '| 00:05-00:20 | 第一个论点 | 表格动画 |',
].join('\n')

async function tempWorkspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-bootstrap-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('defaultStages：script=done、cards=active，其余 locked', () => {
  const stages = defaultStages()
  assert.deepEqual(Object.keys(stages), STAGE_KEYS)
  for (const [key, state] of Object.entries(stages)) {
    assert.equal(state, key === 'script' ? 'done' : key === 'cards' ? 'active' : 'locked')
  }
  const episode = buildEpisode({ title: 't', mdPath: 'a.md', sha256: 'x', rows: [] })
  assert.equal(episode.rev, 1)
  assert.deepEqual(episode.cards, {})
  assert.deepEqual(episode.annotations, [])
  assert.equal(episode.promptTemplate, DEFAULT_PROMPT_TEMPLATE)
})

test('bootstrap：从逐字稿 md 生成 episode.json 与 canvas.json', async t => {
  const dir = await tempWorkspace(t)
  await mkdir(join(dir, 'docs'), { recursive: true })
  await writeFile(join(dir, 'docs', '逐字稿.md'), MD, 'utf8')
  const { episode, canvas, mdPath } = await bootstrapStudio(dir, join('docs', '逐字稿.md'))
  assert.equal(mdPath, 'docs/逐字稿.md')
  assert.equal(episode.version, 1)
  assert.equal(episode.rev, 1)
  assert.equal(episode.title, '逐字稿')
  assert.equal(episode.script.mdPath, 'docs/逐字稿.md')
  assert.equal(episode.script.sha256, createHash('sha256').update(MD, 'utf8').digest('hex'))
  assert.deepEqual(episode.script.rows.map(row => row.no), ['R01', 'R02'])
  assert.equal(episode.script.rows[1].section, '论点一')
  assert.deepEqual(episode.cards, {})
  assert.deepEqual(episode.annotations, [])
  assert.equal(episode.stages.script, 'done')
  assert.equal(episode.stages.cards, 'active')
  for (const [key, state] of Object.entries(episode.stages)) {
    if (key !== 'script' && key !== 'cards') assert.equal(state, 'locked')
  }
  assert.equal(episode.promptTemplate, DEFAULT_PROMPT_TEMPLATE)
  assert.deepEqual(canvas, { nodes: {}, edges: [], positions: {}, camera: { x: 0, y: 0, zoom: 1 } })
  const episodeOnDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(episodeOnDisk.title, '逐字稿')
  const canvasOnDisk = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.deepEqual(canvasOnDisk.camera, { x: 0, y: 0, zoom: 1 })
})

test('bootstrap：已初始化返回 409 语义；canvas 已存在则保留', async t => {
  const dir = await tempWorkspace(t)
  await writeFile(join(dir, '逐字稿.md'), MD, 'utf8')
  await bootstrapStudio(dir, '逐字稿.md')
  await writeFile(canvasFileOf(dir), JSON.stringify({ camera: { x: 9, y: 9, zoom: 2 } }), 'utf8')
  await assert.rejects(bootstrapStudio(dir, '逐字稿.md'), error => error instanceof ConflictError && /已初始化/.test(error.message))
  // 删除 episode 但保留 canvas：重建后布局不丢
  const { unlink } = await import('node:fs/promises')
  await unlink(episodeFileOf(dir))
  const again = await bootstrapStudio(dir, '逐字稿.md')
  assert.deepEqual(again.canvas.camera, { x: 9, y: 9, zoom: 2 })
})

test('bootstrap：md 缺失、越界与空参数', async t => {
  const dir = await tempWorkspace(t)
  await assert.rejects(bootstrapStudio(dir, 'nope.md'), error => error instanceof NotFoundError && /逐字稿不存在/.test(error.message))
  await assert.rejects(bootstrapStudio(dir, '../outside.md'), error => error instanceof InputError && /相对路径/.test(error.message))
  await assert.rejects(bootstrapStudio(dir, ''), error => error instanceof InputError && /缺少 md 参数/.test(error.message))
  await assert.rejects(bootstrapStudio(dir, null), InputError)
})

test('脚手架：新建项目建全树、已有不覆盖', async t => {
  const dir = await tempWorkspace(t)
  await mkdir(join(dir, '01_素材', '图片'), { recursive: true })
  await writeFile(join(dir, '01_素材', '图片', 'keep.txt'), '人放的', 'utf8')
  await writeFile(join(dir, '逐字稿.md'), MD, 'utf8')
  await bootstrapStudio(dir, '逐字稿.md')
  for (const rel of PROJECT_TREE) {
    const info = await stat(join(dir, rel))
    assert.ok(info.isDirectory(), `${rel} 应存在`)
  }
  assert.equal(await readFile(join(dir, '01_素材', '图片', 'keep.txt'), 'utf8'), '人放的')
})
