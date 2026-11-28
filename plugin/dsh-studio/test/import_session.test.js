import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { episodeFileOf, validateEpisode } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

const MD1 = [
  '## 冷开场',
  '',
  '| 时间轴 | 口播 | 画面 |',
  '| --- | --- | --- |',
  '| 00:00-00:05 | 你好 | 字幕卡 |',
].join('\n')

const MD2 = [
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
  const dirA = await mkdtemp(join(tmpdir(), 'dsh-studio-imp-a-'))
  const dirB = await mkdtemp(join(tmpdir(), 'dsh-studio-imp-b-'))
  t.after(() => { rm(dirA, { recursive: true, force: true }); rm(dirB, { recursive: true, force: true }) })
  await writeFile(join(dirA, '稿A.md'), MD1, 'utf8')
  await writeFile(join(dirB, '稿B.md'), MD2, 'utf8')
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dirA } }] })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/studio/api').handler
  return { dirA, dirB, api }
}

async function call(api, method, url, body) {
  const res = fakeRes()
  await api(fakeReq(method, url, body), res)
  return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
}

test('validateEpisode：空 script（无稿项目）与 session 字段', () => {
  const base = {
    version: 1,
    rev: 1,
    title: '第5期',
    script: { mdPath: '', sha256: '', rows: [] },
    cards: {},
    annotations: [],
    stages: { script: 'active' },
    promptTemplate: '给 R{no} 做画面设计',
  }
  assert.deepEqual(validateEpisode(base), [])
  assert.deepEqual(validateEpisode({ ...base, session: null }), [])
  assert.deepEqual(validateEpisode({ ...base, session: { id: 'sess-1', title: '主会话' } }), [])
  const bad = validateEpisode({
    ...base,
    session: '会话',
    script: { mdPath: 3, sha256: null, rows: [] },
  }).join('\n')
  assert.ok(bad.includes('session 必须是对象'), bad)
  assert.ok(bad.includes('script.mdPath'), bad)
  assert.ok(bad.includes('script.sha256'), bad)
  assert.ok(validateEpisode({ ...base, session: { id: '  ' } }).join('\n').includes('session.id'))
  assert.ok(validateEpisode({ ...base, session: { id: 's1', title: 3 } }).join('\n').includes('session.title'))
})

test('GET episode?cwd= 显式优先于会话推断', async t => {
  const { dirA, dirB, api } = await setup(t)
  await call(api, 'POST', '/studio/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  await call(api, 'POST', '/studio/api/bootstrap', { cwd: dirB, mdPath: '稿B.md' })
  const implicit = await call(api, 'GET', '/studio/api/episode')
  assert.equal(implicit.status, 200)
  assert.equal(implicit.body.title, '稿A')
  const explicit = await call(api, 'GET', `/studio/api/episode?cwd=${encodeURIComponent(dirB)}`)
  assert.equal(explicit.status, 200)
  assert.equal(explicit.body.title, '稿B')
  const missing = await call(api, 'GET', `/studio/api/episode?cwd=${encodeURIComponent(join(dirB, 'nope'))}`)
  assert.equal(missing.status, 404)
  assert.match(missing.body.error, /项目目录不存在/)
})

test('POST import-script：空稿项目补稿并翻到脚本阶段', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/studio/api/bootstrap', { cwd: dirA })
  const { status, body } = await call(api, 'POST', '/studio/api/import-script', { cwd: dirA, mdPath: '稿A.md' })
  assert.equal(status, 200)
  assert.deepEqual(body.episode.script.rows.map(row => row.no), ['R01'])
  assert.equal(body.episode.script.mdPath, '稿A.md')
  assert.equal(body.episode.stages.research, 'done')
  assert.equal(body.episode.stages.outline, 'done')
  assert.equal(body.episode.stages.script, 'done')
  assert.equal(body.episode.stages.cards, 'active')
  assert.equal(body.episode.rev, 2)
})

test('POST import-script：换稿按 body.cwd 显式目录更新', async t => {
  const { dirA, dirB, api } = await setup(t)
  await call(api, 'POST', '/studio/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  await call(api, 'POST', '/studio/api/bootstrap', { cwd: dirB, mdPath: '稿B.md' })
  const { status, body } = await call(api, 'POST', '/studio/api/import-script', { cwd: dirB, mdPath: '稿B.md' })
  assert.equal(status, 200)
  assert.deepEqual(body.episode.script.rows.map(row => row.no), ['R01', 'R02'])
  assert.equal(body.episode.script.mdPath, '稿B.md')
  assert.equal(body.episode.stages.research, 'done')
  assert.equal(body.episode.stages.outline, 'done')
  assert.equal(body.episode.stages.script, 'done')
  assert.equal(body.episode.stages.cards, 'active')
  assert.equal(body.episode.rev, 2)
  const dirAEpisode = JSON.parse(await readFile(episodeFileOf(dirA), 'utf8'))
  assert.equal(dirAEpisode.rev, 1)
})

test('POST import-script：cards 已定稿 → 409 中文', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/studio/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  const onDisk = JSON.parse(await readFile(episodeFileOf(dirA), 'utf8'))
  onDisk.stages.cards = 'done'
  await writeFile(episodeFileOf(dirA), `${JSON.stringify(onDisk, null, 2)}\n`, 'utf8')
  const { status, body } = await call(api, 'POST', '/studio/api/import-script', { cwd: dirA, mdPath: '稿A.md' })
  assert.equal(status, 409)
  assert.match(body.error, /已定稿/)
})

test('POST import-script：md 不存在 → 中文报错；缺 cwd 走会话推断', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/studio/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  const noMd = await call(api, 'POST', '/studio/api/import-script', { cwd: dirA, mdPath: 'nope.md' })
  assert.equal(noMd.status, 404)
  assert.match(noMd.body.error, /逐字稿不存在/)
  const noCwd = await call(api, 'POST', '/studio/api/import-script', { mdPath: '稿A.md' })
  assert.equal(noCwd.status, 200)
  assert.deepEqual(noCwd.body.episode.script.rows.map(row => row.no), ['R01'])
  assert.equal(noCwd.body.episode.rev, 2)
})

test('canvas guideDismissed：落盘、保留与非法值', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/studio/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  const put = await call(api, 'PUT', '/studio/api/canvas', { camera: { x: 0, y: 0, zoom: 1 }, guideDismissed: true })
  assert.equal(put.status, 200)
  const got = await call(api, 'GET', `/studio/api/canvas?cwd=${encodeURIComponent(dirA)}`)
  assert.equal(got.body.guideDismissed, true)
  const putAgain = await call(api, 'PUT', '/studio/api/canvas', { camera: { x: 1, y: 1, zoom: 1 } })
  assert.equal(putAgain.status, 200)
  const gotAgain = await call(api, 'GET', `/studio/api/canvas?cwd=${encodeURIComponent(dirA)}`)
  assert.equal(gotAgain.body.guideDismissed, true)
  const off = await call(api, 'PUT', '/studio/api/canvas', { camera: { x: 0, y: 0, zoom: 1 }, guideDismissed: false })
  assert.equal(off.status, 200)
  const bad = await call(api, 'PUT', '/studio/api/canvas', { camera: { x: 0, y: 0, zoom: 1 }, guideDismissed: 'yes' })
  assert.equal(bad.status, 400)
  assert.match(bad.body.error, /guideDismissed/)
})

test('POST session：绑定 / 幂等 / 解绑', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/studio/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  const bind = await call(api, 'POST', '/studio/api/session', { cwd: dirA, session: { id: 'sess-1', title: '主会话' } })
  assert.equal(bind.status, 200)
  assert.deepEqual(bind.body.episode.session, { id: 'sess-1', title: '主会话' })
  assert.equal(bind.body.episode.rev, 2)
  const again = await call(api, 'POST', '/studio/api/session', { cwd: dirA, session: { id: 'sess-1', title: '主会话' } })
  assert.equal(again.status, 200)
  assert.equal(again.body.unchanged, true)
  assert.equal(again.body.episode.rev, 2)
  const unbind = await call(api, 'POST', '/studio/api/session', { cwd: dirA, session: null })
  assert.equal(unbind.status, 200)
  assert.equal(unbind.body.episode.session, null)
  assert.equal(unbind.body.episode.rev, 3)
})

test('POST session：缺 cwd 走会话推断；非法参数中文报错', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/studio/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  const fallback = await call(api, 'POST', '/studio/api/session', { session: { id: 'sess-2', title: '' } })
  assert.equal(fallback.status, 200)
  const onDisk = JSON.parse(await readFile(episodeFileOf(dirA), 'utf8'))
  assert.equal(onDisk.session.id, 'sess-2')
  const missing = await call(api, 'POST', '/studio/api/session', { cwd: dirA })
  assert.equal(missing.status, 400)
  assert.match(missing.body.error, /缺少 session/)
  const emptyId = await call(api, 'POST', '/studio/api/session', { cwd: dirA, session: { id: '  ', title: 'x' } })
  assert.equal(emptyId.status, 400)
  assert.match(emptyId.body.error, /session\.id/)
})
