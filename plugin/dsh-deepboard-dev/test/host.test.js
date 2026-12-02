import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { apply, inject, name } from '../index.js'
import { fakeCtx, fakeRes } from './helpers.js'

const { version } = createRequire(import.meta.url)('../package.json')

test('host 冒烟：/deepboard-dev/api/info 已注册且 handler 返回 ok:true', () => {
  const { registered, ctx } = fakeCtx()
  apply(ctx)
  const info = registered.find(definition => definition.kind === 'exact' && definition.path === '/deepboard-dev/api/info')
  assert.ok(info, '/deepboard-dev/api/info 应以 exact 方式注册')
  const res = fakeRes()
  info.handler({ method: 'GET', url: '/deepboard-dev/api/info' }, res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  const body = JSON.parse(res.body)
  assert.equal(body.ok, true)
  assert.equal(body.name, 'dsh-deepboard-dev')
  assert.equal(body.version, version, 'info.version 应与 package.json 同步（定版不再硬编码断言）')
})

test('host 冒烟：/deepboard-dev/api 以 prefix 方式注册', () => {
  const { registered, ctx } = fakeCtx()
  apply(ctx)
  assert.ok(registered.some(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api'))
})

test('host 冒烟：prefix handler 同样应答 info', async () => {
  const { registered, ctx } = fakeCtx()
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  const res = fakeRes()
  await api({ method: 'GET', url: '/deepboard-dev/api/info' }, res)
  assert.equal(res.statusCode, 200)
  assert.equal(JSON.parse(res.body).ok, true)
})

test('导出契约：name/inject', () => {
  assert.equal(name, 'dsh-deepboard-dev')
  assert.deepEqual(inject, ['webServer', 'sessions'])
})
