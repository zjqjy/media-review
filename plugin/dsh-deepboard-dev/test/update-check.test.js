// S15-B/P38 单测：isNewerVersion 纯函数 + checkForUpdate 走同源代理端点（成功/失败/缓存）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { checkForUpdate, isNewerVersion } from '../client/src/update-check.js'

test('update-check：x.y.z 数字比较', () => {
  assert.equal(isNewerVersion('0.2.2', '0.2.1'), true)
  assert.equal(isNewerVersion('0.3.0', '0.2.9'), true)
  assert.equal(isNewerVersion('0.2.1', '0.2.1'), false, '相等不算新')
  assert.equal(isNewerVersion('0.2.0', '0.2.1'), false)
})

test('update-check：段数不对/垃圾输入不误报', () => {
  assert.equal(isNewerVersion('latest', '0.2.1'), false)
  assert.equal(isNewerVersion('', '0.2.1'), false)
  assert.equal(isNewerVersion(undefined, '0.2.1'), false)
})

test('checkForUpdate：代理端点返回新版 → { update:true, latest }', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async url => ({
    ok: true,
    json: async () => (String(url).includes('/deepboard-dev/api/latest-version') ? { ok: true, latest: '9.9.9' } : {}),
  })
  const result = await checkForUpdate('0.3.2', { force: true })
  assert.deepEqual(result, { latest: '9.9.9', current: '0.3.2', update: true })
})

test('checkForUpdate：端点报错 → { failed:true }（不再静默装「已是最新」）', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: false, error: 'HTTP 503' }) })
  const result = await checkForUpdate('0.3.2', { force: true })
  assert.equal(result?.failed, true)
  assert.match(result?.error ?? '', /503/)
})

test('checkForUpdate：latest 与当前相等 → null（不提示）', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, latest: '0.3.2' }) })
  const result = await checkForUpdate('0.3.2', { force: true })
  assert.equal(result, null)
})
