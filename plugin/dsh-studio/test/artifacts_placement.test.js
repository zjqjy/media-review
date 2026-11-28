import test from 'node:test'
import assert from 'node:assert/strict'
import {
  COLUMN_GAP, COLLIDE_STEP, EST_HEIGHT, ROW_GAP, NODE_WIDTHS, planArtifactNodes,
} from '../lib/artifacts.js'

const AI_W = NODE_WIDTHS.ai

test('planArtifactNodes：发起元素右侧同行', () => {
  const { prefix, startSeq, slots } = planArtifactNodes({
    nodes: { ai1: { kind: 'ai', x: 100, y: 200 } },
    count: 1,
    sourceNodeId: 'ai1',
  })
  assert.equal(prefix, 'ai1:ar:')
  assert.equal(startSeq, 1)
  assert.deepEqual(slots, [{ x: 100 + AI_W + COLUMN_GAP, y: 200 }])
})

test('planArtifactNodes：同轮多产物纵向成列（GAP 40）', () => {
  const { slots } = planArtifactNodes({
    nodes: { ai1: { kind: 'ai', x: 0, y: 0 } },
    count: 3,
    sourceNodeId: 'ai1',
  })
  assert.equal(slots.length, 3)
  assert.equal(slots[1].y, slots[0].y + EST_HEIGHT + ROW_GAP)
  assert.equal(slots[2].y, slots[0].y + 2 * (EST_HEIGHT + ROW_GAP))
  for (const slot of slots) assert.equal(slot.x, slots[0].x, '同轮同列')
})

test('planArtifactNodes：与既有节点碰撞 28px 下移', () => {
  const x = AI_W + COLUMN_GAP
  const { slots } = planArtifactNodes({
    nodes: { ai1: { kind: 'ai', x: 0, y: 0 }, s1: { kind: 'sticky', x, y: 0 } },
    count: 1,
    sourceNodeId: 'ai1',
  })
  assert.equal(slots[0].x, x)
  assert.ok(slots[0].y > 0, '应被推离')
  assert.equal(slots[0].y % COLLIDE_STEP, 0, '下移步长为 28 的倍数')
})

test('planArtifactNodes：无 sourceNodeId 落画布最右新列', () => {
  const { prefix, slots } = planArtifactNodes({
    nodes: { a: { kind: 'shot', x: 0, y: 50 }, b: { kind: 'asset', x: 500, y: 120 } },
    count: 1,
    sourceNodeId: '',
  })
  assert.equal(prefix, 'canvas:ar:')
  assert.equal(slots[0].x, 500 + NODE_WIDTHS.asset + COLUMN_GAP)
  assert.equal(slots[0].y, 50, '基线取最小 y')
  const empty = planArtifactNodes({ nodes: {}, count: 1, sourceNodeId: '' })
  assert.deepEqual(empty.slots, [{ x: 0, y: 0 }])
})

test('planArtifactNodes：节点 id 序号稳定递增', () => {
  const { prefix, startSeq } = planArtifactNodes({
    nodes: { ai1: { kind: 'ai', x: 0, y: 0 }, 'ai1:ar:3': { kind: 'artifact', x: 500, y: 0 } },
    count: 1,
    sourceNodeId: 'ai1',
  })
  assert.equal(prefix, 'ai1:ar:')
  assert.equal(startSeq, 4)
})
