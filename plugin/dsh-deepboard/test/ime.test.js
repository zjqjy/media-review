import test from 'node:test'
import assert from 'node:assert/strict'
import { syncGate } from '../client/src/ime-core.js'

// ── B19 IME 防打断：回灌闸纯函数 ──
// 口径：聚焦期间 DOM 是唯一真源，外部值（store/轮询回吐）一律不回灌；
// 未聚焦时外部值变化放行回灌（AI 改稿/撤销/他端修改场景）；组词中永不回灌（双保险）。

test('聚焦期间：外部值变化不回灌（防 IME 组词被打断）', () => {
  assert.equal(syncGate('你好', 'ni', true, false), false, '聚焦中外部值不得覆盖 DOM')
})

test('组词中（即使失焦态误报）：不回灌（双保险）', () => {
  assert.equal(syncGate('你好', 'nihao', false, true), false)
})

test('未聚焦 + 非组词：外部值变化放行回灌（AI 改稿/撤销回吐场景）', () => {
  assert.equal(syncGate('AI 改过的稿', '旧文本', false, false), true)
})

test('未聚焦但值相同：不回灌（避免无谓 DOM 写入抖动）', () => {
  assert.equal(syncGate('同值', '同值', false, false), false)
})
