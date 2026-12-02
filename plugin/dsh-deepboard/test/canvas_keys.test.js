import test from 'node:test'
import assert from 'node:assert/strict'
import { CANVAS_INTERACTION, SHORTCUT_ROWS, MOUSE } from '../client/src/canvas_keys.js'

// N3 鼠标键盘重映射（S12-R0-4 拍板 A 方案）：键位常量是 ReactFlow 配置与快捷键浮层的单一来源，
// 这里锁死最终键位分配，防后续改动悄悄漂移。

test('canvas_keys：空格临时平移 + 仅中键平移 + 滚轮缩放 + Delete/Backspace 删除', () => {
  assert.equal(CANVAS_INTERACTION.panActivationKeyCode, 'Space', '空格按住=临时平移（xyflow 走 event.code 匹配）')
  assert.deepEqual(CANVAS_INTERACTION.panOnDragButtons, [MOUSE.middle], '平移按钮=仅中键（卡片上方按住也生效）')
  assert.equal(CANVAS_INTERACTION.panOnDragButtons.includes(MOUSE.left), false, '左键不进平移数组：左键拖留给框选（selectionOnDrag）')
  assert.equal(CANVAS_INTERACTION.panOnDragButtons.includes(MOUSE.right), false, '右键不进平移数组：数组含 2 会被 xyflow Pane 吞掉空白处右键菜单')
  assert.equal(CANVAS_INTERACTION.zoomOnScroll, true, '滚轮=缩放（显式声明锁死语义）')
  assert.deepEqual([...CANVAS_INTERACTION.deleteKeyCodes].sort(), ['Backspace', 'Delete'], '删除选中=Delete/Backspace 双键')
  assert.equal(CANVAS_INTERACTION.reconnectRadius, 24, 'P29 重连抓取半径=24（缺省 10 在 52% 缩放下屏显 ~5px 抓不住）')
})

test('canvas_keys：键位表覆盖四种目标交互且每行文案非空', () => {
  const text = SHORTCUT_ROWS.map(row => `${row.keys}|${row.action}`).join('\n')
  assert.ok(text.includes('框选'), '键位表应含框选')
  assert.ok(text.includes('平移'), '键位表应含平移（空格/中键两路）')
  assert.ok(text.includes('缩放'), '键位表应含缩放')
  assert.ok(text.includes('删除'), '键位表应含删除')
  assert.ok(text.includes('?'), '键位表应含 ? 开合说明')
  for (const row of SHORTCUT_ROWS) {
    assert.ok(typeof row.keys === 'string' && row.keys.trim() !== '', `keys 非空：${JSON.stringify(row)}`)
    assert.ok(typeof row.action === 'string' && row.action.trim() !== '', `action 非空：${JSON.stringify(row)}`)
  }
})
