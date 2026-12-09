// B7 单测：clampSwitchPos 切换胶囊视口夹紧纯函数——视口内原样/越界收回/负坐标收 0/极小视口贴 0,0/非法兜底。
import test from 'node:test'
import assert from 'node:assert/strict'
import { clampSwitchPos } from '../client/src/anchor.js'

const CAPSULE = { width: 120, height: 30 }
const VIEW = { width: 1920, height: 1080 }

test('胶囊夹紧：视口内位置原样保留（含取整）', () => {
  assert.deepEqual(clampSwitchPos({ x: 800, y: 200 }, CAPSULE, VIEW), { x: 800, y: 200 })
})

test('胶囊夹紧：右/下越界收回视口内且胶囊完整可见', () => {
  assert.deepEqual(clampSwitchPos({ x: 1900, y: 1070 }, CAPSULE, VIEW), { x: 1920 - 120, y: 1080 - 30 })
})

test('胶囊夹紧：负坐标收到 0（不出左/上边界）', () => {
  assert.deepEqual(clampSwitchPos({ x: -40, y: -5 }, CAPSULE, VIEW), { x: 0, y: 0 })
})

test('胶囊夹紧：极小视口（比胶囊还小）贴 0,0', () => {
  assert.deepEqual(clampSwitchPos({ x: 500, y: 500 }, CAPSULE, { width: 80, height: 20 }), { x: 0, y: 0 })
})

test('胶囊夹紧：小数取整与非法输入兜底 0', () => {
  assert.deepEqual(clampSwitchPos({ x: 10.6, y: 20.2 }, CAPSULE, VIEW), { x: 11, y: 20 })
  assert.deepEqual(clampSwitchPos({}, CAPSULE, VIEW), { x: 0, y: 0 })
  assert.deepEqual(clampSwitchPos(null, CAPSULE, VIEW), { x: 0, y: 0 })
})
