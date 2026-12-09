// S17-A 轮询时钟单测：pub/sub 基本面（订阅即收拍/退订即停）+ 异常隔离（一个订阅者抛错
// 不影响其它订阅者）+ 非函数订阅忽略 + 空订阅 emit 不炸。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPollClock } from '../client/src/poll-clock.js'

test('poll clock：订阅者收到每一拍，退订后不再收', () => {
  const clock = createPollClock()
  const got = []
  const off = clock.subscribe(() => got.push('a'))
  clock.emit()
  clock.emit()
  assert.deepEqual(got, ['a', 'a'])
  off()
  clock.emit()
  assert.deepEqual(got, ['a', 'a'], '退订后不再收拍')
})

test('poll clock：多订阅者全部收拍；一个抛错不影响其它订阅者也不炸 emit', () => {
  const clock = createPollClock()
  const got = []
  clock.subscribe(() => { throw new Error('坏订阅者') })
  clock.subscribe(() => got.push('b'))
  assert.doesNotThrow(() => clock.emit())
  assert.deepEqual(got, ['b'], '坏订阅者之后的订阅者照常收拍')
  clock.emit()
  assert.deepEqual(got, ['b', 'b'])
})

test('poll clock：非函数订阅被忽略（返回可调用的空退订）；空订阅 emit 不炸', () => {
  const clock = createPollClock()
  assert.equal(clock.size, 0)
  const off = clock.subscribe('不是函数')
  assert.equal(clock.size, 0, '非函数不入订阅表')
  assert.doesNotThrow(() => { off(); clock.emit() })
})

test('poll clock：退订函数可重复调用（幂等）', () => {
  const clock = createPollClock()
  const got = []
  const off = clock.subscribe(() => got.push(1))
  off()
  assert.doesNotThrow(() => off())
  clock.emit()
  assert.deepEqual(got, [])
})
