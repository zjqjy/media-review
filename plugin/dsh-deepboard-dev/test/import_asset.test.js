import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { fakeCtx, fakeRes } from './helpers.js'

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

async function call(api, method, url, body) {
  const res = fakeRes()
  await api(fakeReq(method, url, body), res)
  return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
}

// import-asset 只做文件复制，不需要 episode 初始化；cwd 显式传入走 assertProjectDir。
// S17-E' 起目录按项目性质分流（媒体→01_素材/，中性裸画布→文件/）——本文件测的是媒体项目
// 归档路径，fixture 落 .studio/episode.json 媒体指纹显式标成媒体项目（中性分流见 any_file_import.test.js）。
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-import-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, '.studio'), { recursive: true })
  await writeFile(join(dir, '.studio', 'episode.json'), '{"version":1}', 'utf8')
  const external = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-src-'))
  t.after(() => rm(external, { recursive: true, force: true }))
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dir } }] })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  return { api, dir, external }
}

test('import-asset：复制进 01_素材/外部导入/，返回项目内绝对+相对路径（中文文件名）', async t => {
  const { api, dir, external } = await setup(t)
  const src = join(external, '开场视频.mp4')
  await writeFile(src, 'video-bytes', 'utf8')
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/import-asset', { cwd: dir, path: src })
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.rel, '01_素材/外部导入/开场视频.mp4')
  const imported = join(dir, '01_素材', '外部导入', '开场视频.mp4')
  assert.equal(body.abs, imported)
  assert.equal(await readFile(imported, 'utf8'), 'video-bytes')
  // 原文件仍在（复制非移动）
  assert.equal(await readFile(src, 'utf8'), 'video-bytes')
})

test('import-asset：重名自动加序号 -2/-3', async t => {
  const { api, dir, external } = await setup(t)
  const src = join(external, '海报.png')
  await writeFile(src, 'v1', 'utf8')
  const first = await call(api, 'POST', '/deepboard-dev/api/import-asset', { cwd: dir, path: src })
  assert.equal(first.body.rel, '01_素材/外部导入/海报.png')
  const second = await call(api, 'POST', '/deepboard-dev/api/import-asset', { cwd: dir, path: src })
  assert.equal(second.body.rel, '01_素材/外部导入/海报-2.png')
  const third = await call(api, 'POST', '/deepboard-dev/api/import-asset', { cwd: dir, path: src })
  assert.equal(third.body.rel, '01_素材/外部导入/海报-3.png')
  await readFile(join(dir, '01_素材', '外部导入', '海报-2.png'), 'utf8')
})

test('import-asset：无扩展名/隐藏文件走全名序号', async t => {
  const { api, dir, external } = await setup(t)
  const src = join(external, '.gitignore')
  await writeFile(src, 'node_modules', 'utf8')
  const { body } = await call(api, 'POST', '/deepboard-dev/api/import-asset', { cwd: dir, path: src })
  assert.equal(body.rel, '01_素材/外部导入/.gitignore')
  const second = await call(api, 'POST', '/deepboard-dev/api/import-asset', { cwd: dir, path: src })
  assert.equal(second.body.rel, '01_素材/外部导入/.gitignore-2', '点开头文件不误切扩展名')
})

test('import-asset：源不存在 404 / 是目录 400 / 缺 path 400', async t => {
  const { api, dir, external } = await setup(t)
  const missing = await call(api, 'POST', '/deepboard-dev/api/import-asset', { cwd: dir, path: join(external, '不存在.mp4') })
  assert.equal(missing.status, 404)
  assert.match(missing.body.error, /不存在/)
  const aDir = await call(api, 'POST', '/deepboard-dev/api/import-asset', { cwd: dir, path: external })
  assert.equal(aDir.status, 400)
  assert.match(aDir.body.error, /不是文件/)
  const noPath = await call(api, 'POST', '/deepboard-dev/api/import-asset', { cwd: dir, path: '' })
  assert.equal(noPath.status, 400)
  assert.match(noPath.body.error, /path/)
})

test('import-asset：目标目录不存在时自动创建（含中文层级）', async t => {
  const { api, dir, external } = await setup(t)
  const src = join(external, '配音.wav')
  await writeFile(src, 'audio', 'utf8')
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/import-asset', { cwd: dir, path: src })
  assert.equal(status, 200)
  assert.equal(await readFile(join(dir, '01_素材', '外部导入', '配音.wav'), 'utf8'), 'audio')
  assert.equal(body.abs.startsWith(dir), true, 'abs 必须落在项目内')
})
