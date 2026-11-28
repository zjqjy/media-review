import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { canvasFileOf, episodeFileOf } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

const MD = [
  '## 冷开场',
  '',
  '| 时间轴 | 口播 | 画面 |',
  '| --- | --- | --- |',
  '| 00:00-00:05 | 你好 | 字幕卡 |',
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

async function setup(t, { withSession = true } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-studio-api-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, '逐字稿.md'), MD, 'utf8')
  const sessions = withSession ? [{ id: 's1', header: { cwd: dir } }] : []
  const { registered, ctx } = fakeCtx({ sessions })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/studio/api').handler
  return { dir, api }
}

async function call(api, method, url, body) {
  const res = fakeRes()
  await api(fakeReq(method, url, body), res)
  return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
}

test('episode 未初始化 → 404 + bootstrap 用法说明', async t => {
  const { api } = await setup(t)
  const { status, body } = await call(api, 'GET', '/studio/api/episode')
  assert.equal(status, 404)
  assert.equal(body.error, '未初始化：先在会话里让我跑 studio 初始化')
  assert.match(body.usage, /bootstrap\?md=/)
})

test('bootstrap → episode → annotations 乐观 rev → canvas 全链路', async t => {
  const { api, dir } = await setup(t)
  const bootstrapUrl = `/studio/api/bootstrap?md=${encodeURIComponent('逐字稿.md')}`
  const boot = await call(api, 'GET', bootstrapUrl)
  assert.equal(boot.status, 200)
  assert.equal(boot.body.ok, true)
  assert.equal(boot.body.episode.rev, 1)
  assert.deepEqual(boot.body.episode.script.rows.map(row => row.no), ['R01'])

  const again = await call(api, 'GET', bootstrapUrl)
  assert.equal(again.status, 409)
  assert.match(again.body.error, /已初始化/)

  const missingParam = await call(api, 'GET', '/studio/api/bootstrap')
  assert.equal(missingParam.status, 400)
  assert.match(missingParam.body.error, /缺少 md 参数/)

  const episode = await call(api, 'GET', '/studio/api/episode')
  assert.equal(episode.status, 200)
  assert.equal(episode.body.rev, 1)

  const annotation = { id: 'a1', rxx: 'R01', kind: 'comment', quote: '你好', text: '开场慢半拍', resolved: false, createdAt: '2026-11-28T00:00:00.000Z' }
  const written = await call(api, 'PUT', '/studio/api/annotations', { rev: 1, annotations: [annotation] })
  assert.equal(written.status, 200)
  assert.equal(written.body.rev, 2)
  assert.deepEqual(written.body.annotations, [annotation])

  const stale = await call(api, 'PUT', '/studio/api/annotations', { rev: 1, annotations: [] })
  assert.equal(stale.status, 409)
  assert.match(stale.body.error, /版本冲突/)

  const invalid = await call(api, 'PUT', '/studio/api/annotations', { rev: 2, annotations: [{ id: 'a2', kind: 'wat' }] })
  assert.equal(invalid.status, 400)
  assert.match(invalid.body.error, /annotations\[0\]\.kind/)

  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.rev, 2)
  assert.equal(onDisk.annotations.length, 1)

  const canvasPut = await call(api, 'PUT', '/studio/api/canvas', { camera: { x: 40, y: -10, zoom: 1.5 }, positions: { 'R01#voice': { x: 1, y: 2 } } })
  assert.equal(canvasPut.status, 200)
  assert.deepEqual(canvasPut.body, { ok: true })
  const canvasOnDisk = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.deepEqual(canvasOnDisk.camera, { x: 40, y: -10, zoom: 1.5 })
  assert.deepEqual(canvasOnDisk.nodes, {})
  assert.deepEqual(canvasOnDisk.positions['R01#voice'], { x: 1, y: 2 })

  const badCanvas = await call(api, 'PUT', '/studio/api/canvas', { camera: { x: 0, y: 0, zoom: '大' } })
  assert.equal(badCanvas.status, 400)
  assert.match(badCanvas.body.error, /camera\.zoom/)

  const unknown = await call(api, 'GET', '/studio/api/unknown')
  assert.equal(unknown.status, 404)
  assert.match(unknown.body.error, /接口不存在/)
})

test('取不到 cwd → 503 中文错误', async t => {
  const saved = process.env.DSH_STUDIO_CWD
  delete process.env.DSH_STUDIO_CWD
  try {
    const { api } = await setup(t, { withSession: false })
    const { status, body } = await call(api, 'GET', '/studio/api/episode')
    assert.equal(status, 503)
    assert.match(body.error, /cwd/)
  } finally {
    if (saved === undefined) delete process.env.DSH_STUDIO_CWD
    else process.env.DSH_STUDIO_CWD = saved
  }
})

test('DSH_STUDIO_CWD 兜底生效', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-studio-env-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const saved = process.env.DSH_STUDIO_CWD
  process.env.DSH_STUDIO_CWD = dir
  try {
    const { api } = await setup(t, { withSession: false })
    const { status, body } = await call(api, 'GET', '/studio/api/episode')
    assert.equal(status, 404)
    assert.match(body.error, /未初始化/)
  } finally {
    if (saved === undefined) delete process.env.DSH_STUDIO_CWD
    else process.env.DSH_STUDIO_CWD = saved
  }
})
