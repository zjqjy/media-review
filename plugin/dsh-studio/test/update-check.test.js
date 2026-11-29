// S15-B isNewerVersion 纯函数单测：三段数字比较/段数校验/相等不算新。
import test from 'node:test'
import assert from 'node:assert/strict'
import { isNewerVersion } from '../client/src/update-check.js'

test('update-check：x.y.z 数字比较', () => {
  assert.equal(isNewerVersion('0.2.2', '0.2.1'), true)
  assert.equal(isNewerVersion('0.3.0', '0.2.9'), true)
  assert.equal(isNewerVersion('1.0.0', '0.9.9'), true)
  assert.equal(isNewerVersion('0.2.1', '0.2.1'), false, '相等不算新')
  assert.equal(isNewerVersion('0.2.0', '0.2.1'), false)
})

test('update-check：段数不对/垃圾输入不误报', () => {
  assert.equal(isNewerVersion('latest', '0.2.1'), false)
  assert.equal(isNewerVersion('', '0.2.1'), false)
  assert.equal(isNewerVersion(undefined, '0.2.1'), false)
})
