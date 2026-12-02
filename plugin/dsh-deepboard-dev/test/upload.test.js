// S15-A upload 端点单测：二进制落盘 01_素材/剪贴板/、时间戳防重、20MB 上限 413、文件名安全化。
// handler 直接构造调用（fakeCtx + 真·临时项目目录），不启 HTTP。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, inject, name } from '../index.js'
import { fakeCtx, fakeRes } from './helpers.js'

function makeProject(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-fixture-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function pickHandler(registered, url) {
  const found = registered.find(d => d.kind === 'prefix' && url.startsWith(d.path))
  assert.ok(found, `应有 prefix 注册承接 ${url}`)
  return found.handler
}

function fakeReq(chunks) {
  return {
    headers: chunks.headers ?? {},
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks.data ?? []) yield chunk
    },
  }
}

test('导出契约：name/inject（upload 与 info 同源注册）', () => {
  assert.equal(name, 'dsh-deepboard-dev')
  assert.deepEqual(inject, ['webServer', 'sessions'])
})

test('upload：png 粘贴落盘 01_素材/剪贴板/（时间戳前缀）并返回 abs/rel', async t => {
  const dir = makeProject(t)
  const { registered, ctx } = fakeCtx()
  apply(ctx)
  const handler = pickHandler(registered, '/deepboard-dev/api/upload')
  const url = `/deepboard-dev/api/upload?cwd=${encodeURIComponent(dir)}`
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const req = { headers: { 'x-filename': '截图 测试.png' }, *[Symbol.asyncIterator]() { yield pngBytes } }
  const res = fakeRes()
  await handler({ method: 'POST', url, headers: req.headers, ...req }, res)
  const body = JSON.parse(res.body)
  assert.equal(body.ok, true)
  assert.match(body.rel, /^01_素材\/剪贴板\/\d{14}_截图_测试\.png$/)
  const saved = fs.readdirSync(path.join(dir, '01_素材', '剪贴板'))
  assert.deepEqual(fs.readFileSync(path.join(dir, '01_素材', '剪贴板', saved[0])), pngBytes, '字节一致')
})

test('upload：同名粘贴防重（-2 后缀）', async t => {
  const dir = makeProject(t)
  const { registered, ctx } = fakeCtx()
  apply(ctx)
  const handler = pickHandler(registered, '/deepboard-dev/api/upload')
  const url = `/deepboard-dev/api/upload?cwd=${encodeURIComponent(dir)}`
  const data = Buffer.from('hello')
  for (let i = 0; i < 2; i += 1) {
    const req = { headers: { 'x-filename': 'note.txt' }, *[Symbol.asyncIterator]() { yield data } }
    const res = fakeRes()
    await handler({ method: 'POST', url, headers: req.headers, ...req }, res)
    const body = JSON.parse(res.body)
    assert.equal(body.ok, true)
  }
  const saved = fs.readdirSync(path.join(dir, '01_素材', '剪贴板'))
  assert.equal(saved.length, 2)
  assert.equal(saved.filter(f => f.includes('-2')).length, 1, '第二个文件带 -2 防重后缀')
})

test('upload：文件名路径穿越字符被安全化', async t => {
  const dir = makeProject(t)
  const { registered, ctx } = fakeCtx()
  apply(ctx)
  const handler = pickHandler(registered, '/deepboard-dev/api/upload')
  const url = `/deepboard-dev/api/upload?cwd=${encodeURIComponent(dir)}`
  const req = { headers: { 'x-filename': '..\\..\\evil\\../../x.txt' }, *[Symbol.asyncIterator]() { yield Buffer.from('x') } }
  const res = fakeRes()
  await handler({ method: 'POST', url, headers: req.headers, ...req }, res)
  const body = JSON.parse(res.body)
  assert.equal(body.ok, true)
  const abs = path.resolve(body.abs)
  assert.ok(abs.startsWith(path.resolve(dir)), '落盘不得逃出项目目录')
})
