// P41 单测：computeDrawerPosition 锚定纯函数——右侧放得下贴右、放不下翻左、越界夹紧进视口。
import test from 'node:test'
import assert from 'node:assert/strict'
import { computeDrawerPosition } from '../client/src/anchor.js'

const VIEW = { width: 1920, height: 1080 }
const BOX = { width: 460, height: 320 }

test('抽屉锚定：右侧空间够 → 弹在按钮右侧 12px、顶对齐按钮 -8px', () => {
  const pos = computeDrawerPosition({ x: 800, y: 200 }, BOX, VIEW)
  assert.equal(pos.left, 812)
  assert.equal(pos.top, 192)
})

test('抽屉锚定：右侧放不下 → 翻到按钮左侧', () => {
  // x=1500：右缘 1512+460=1972 > 1908 → 翻左 1500-12-460=1028
  const pos = computeDrawerPosition({ x: 1500, y: 200 }, BOX, VIEW)
  assert.equal(pos.left, 1028)
  assert.equal(pos.top, 192)
})

test('抽屉锚定：超视口底部 → 整体上移收进屏内', () => {
  // y=900：top 892+320=1212 > 1068 → top=1068-320=748
  const pos = computeDrawerPosition({ x: 800, y: 900 }, BOX, VIEW)
  assert.equal(pos.top, 748)
  assert.equal(pos.left, 812)
})

test('抽屉锚定：极端小窗两侧都放不下 → 夹回 8px 不出屏', () => {
  const pos = computeDrawerPosition({ x: 100, y: 500 }, { width: 460, height: 600 }, { width: 500, height: 400 })
  assert.equal(pos.left, 8)
  assert.equal(pos.top, 8)
})

test('抽屉锚定：按钮在左上角 → 不翻左（翻左会越界）、不越顶', () => {
  // x=30：右侧放得下（42+460=502 < 1908）→ left=42；y=8：top=0 → 夹回 8
  const pos = computeDrawerPosition({ x: 30, y: 8 }, BOX, VIEW)
  assert.equal(pos.left, 42)
  assert.equal(pos.top, 8)
})
