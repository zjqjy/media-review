import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { canvasFileOf, episodeFileOf } from '../lib/episode.js'
import { runPowerShellDialog, setPickRunners } from '../lib/pick_directory.js'
import { runPowerShellAssetDialog, runPowerShellFileDialog, setPickAssetRunners, setPickFileRunners } from '../lib/pick_file.js'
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

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-post-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, '逐字稿.md'), MD, 'utf8')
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

test('POST bootstrap：无 md 空稿分支（research 阶段起点）', async t => {
  const { dir, api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir })
  assert.equal(status, 200)
  assert.deepEqual(body.episode.script, { mdPath: '', sha256: '', rows: [] })
  assert.ok(body.episode.title.length > 0, '无 md 时标题缺省取目录名')
  assert.equal(body.episode.stages.research, 'active')
  assert.equal(body.episode.stages.outline, 'locked')
  assert.equal(body.episode.stages.script, 'locked')
  assert.equal(body.episode.stages.cards, 'locked')
  const opened = await call(api, 'GET', `/deepboard-dev/api/episode?cwd=${encodeURIComponent(dir)}`)
  assert.equal(opened.status, 200)
  assert.equal(opened.body.title, body.episode.title)
})

test('POST pick-directory：PowerShell 分支注入假件返回路径', async t => {
  setPickRunners({ powershell: async () => ({ ok: true, path: 'F:\\videos\\第5期' }) })
  t.after(() => setPickRunners({ powershell: runPowerShellDialog }))
  const { api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/pick-directory')
  assert.equal(status, 200)
  assert.deepEqual(body, { ok: true, path: 'F:\\videos\\第5期' })
})

test('POST pick-file：PowerShell 分支注入假件返回路径', async t => {
  setPickFileRunners({ powershell: async () => ({ ok: true, path: 'F:\\稿\\逐字稿.md' }) })
  t.after(() => setPickFileRunners({ powershell: runPowerShellFileDialog }))
  const { api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/pick-file')
  assert.equal(status, 200)
  assert.deepEqual(body, { ok: true, path: 'F:\\稿\\逐字稿.md' })
})

test('POST pick-asset：注入假件返回媒体路径', async t => {
  setPickAssetRunners({ powershell: async () => ({ ok: true, path: 'F:\\素材库\\开场.mp4' }) })
  t.after(() => setPickAssetRunners({ powershell: runPowerShellAssetDialog }))
  const { api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/pick-asset')
  assert.equal(status, 200)
  assert.deepEqual(body, { ok: true, path: 'F:\\素材库\\开场.mp4' })
})

test('POST bootstrap：项目内相对路径 md 初始化成功', async t => {
  const { dir, api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir, mdPath: '逐字稿.md' })
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.episode.title, '逐字稿')
  assert.equal(body.episode.script.mdPath, '逐字稿.md')
  assert.deepEqual(body.episode.script.rows.map(row => row.no), ['R01'])
  assert.deepEqual(body.canvas, { nodes: {}, edges: [], positions: {}, camera: { x: 0, y: 0, zoom: 1 } })
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.rev, 1)
  const canvasOnDisk = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.deepEqual(canvasOnDisk.camera, { x: 0, y: 0, zoom: 1 })
})

test('POST bootstrap：cwd 外绝对路径逐字稿（知识库）记绝对路径', async t => {
  const { dir, api } = await setup(t)
  const vault = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-vault-'))
  t.after(() => rm(vault, { recursive: true, force: true }))
  const vaultMd = join(vault, '第5期逐字稿.md')
  await writeFile(vaultMd, MD, 'utf8')
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir, mdPath: vaultMd })
  assert.equal(status, 200)
  assert.equal(body.episode.title, '第5期逐字稿')
  assert.equal(body.episode.script.mdPath, vaultMd)
})

test('POST bootstrap：自定义标题生效', async t => {
  const { dir, api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir, mdPath: '逐字稿.md', title: '第五期 · 拆解' })
  assert.equal(status, 200)
  assert.equal(body.episode.title, '第五期 · 拆解')
})

test('POST bootstrap：缺 cwd → 400 中文；md 缺省即空稿', async t => {
  const { dir, api } = await setup(t)
  const missingCwd = await call(api, 'POST', '/deepboard-dev/api/bootstrap', {})
  assert.equal(missingCwd.status, 400)
  assert.match(missingCwd.body.error, /缺少项目目录/)
  const noMd = await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir })
  assert.equal(noMd.status, 200)
  assert.deepEqual(noMd.body.episode.script, { mdPath: '', sha256: '', rows: [] })
})

test('POST bootstrap：目录不存在 → 404 中文', async t => {
  const { api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: '/nonexistent/no-such-dir', mdPath: '逐字稿.md' })
  assert.equal(status, 404)
  assert.match(body.error, /项目目录不存在/)
})

test('POST bootstrap：md 不存在 → 404 中文', async t => {
  const { dir, api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir, mdPath: 'nope.md' })
  assert.equal(status, 404)
  assert.match(body.error, /逐字稿不存在/)
})

test('POST bootstrap：已初始化 → 409', async t => {
  const { dir, api } = await setup(t)
  const first = await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir, mdPath: '逐字稿.md' })
  assert.equal(first.status, 200)
  const again = await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir, mdPath: '逐字稿.md' })
  assert.equal(again.status, 409)
  assert.match(again.body.error, /已初始化/)
})

test('GET bootstrap：agent curl 兼容回归', async t => {
  const { dir, api } = await setup(t)
  const usage = await call(api, 'GET', '/deepboard-dev/api/episode')
  assert.equal(usage.status, 404)
  assert.match(usage.body.usage, /bootstrap\?md=/)
  const ok = await call(api, 'GET', `/deepboard-dev/api/bootstrap?md=${encodeURIComponent('逐字稿.md')}`)
  assert.equal(ok.status, 200)
  assert.equal(ok.body.ok, true)
  const missing = await call(api, 'GET', '/deepboard-dev/api/bootstrap')
  assert.equal(missing.status, 400)
  assert.match(missing.body.error, /缺少 md 参数/)
  const outside = await call(api, 'GET', `/deepboard-dev/api/bootstrap?md=${encodeURIComponent('../outside.md')}`)
  assert.equal(outside.status, 400)
  assert.match(outside.body.error, /相对路径/)
})
