import test from 'node:test'
import assert from 'node:assert/strict'
import {
  COLUMN_GAP, COLLIDE_STEP, COORD_LIMIT, DERIVED_GAP, EST_HEIGHT, ROW_GAP, NODE_WIDTHS, planArtifactNodes, planDerivedArtifactSlots,
  planShotNodes, saneCoordOf,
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

test('planDerivedArtifactSlots：上游产物正下方（同 x，y=上游+节点高+间距 24）', () => {
  const slots = planDerivedArtifactSlots({
    nodes: { v1: { kind: 'artifact', x: 520, y: 200 } },
    upstreamNode: { kind: 'artifact', x: 520, y: 200 },
    count: 1,
  })
  assert.deepEqual(slots, [{ x: 520, y: 200 + EST_HEIGHT + DERIVED_GAP }])
})

test('planDerivedArtifactSlots：同轮多个顺延纵排成列', () => {
  const slots = planDerivedArtifactSlots({
    nodes: { v1: { kind: 'artifact', x: 0, y: 0 } },
    upstreamNode: { kind: 'artifact', x: 0, y: 0 },
    count: 2,
  })
  assert.equal(slots.length, 2)
  assert.equal(slots[0].x, slots[1].x, '同列')
  assert.equal(slots[1].y, slots[0].y + EST_HEIGHT + DERIVED_GAP)
})

test('planDerivedArtifactSlots：正下方被占时 28px 步进下移兜底', () => {
  const bumped = planDerivedArtifactSlots({
    nodes: {
      v1: { kind: 'artifact', x: 0, y: 0 },
      v2: { kind: 'artifact', x: 0, y: EST_HEIGHT + DERIVED_GAP },
    },
    upstreamNode: { kind: 'artifact', x: 0, y: 0 },
    count: 1,
  })
  assert.ok(bumped[0].y > EST_HEIGHT + DERIVED_GAP, '应被推离正下方')
  assert.equal((bumped[0].y - (EST_HEIGHT + DERIVED_GAP)) % COLLIDE_STEP, 0, '自基位起步长为 28 的倍数')
})

// ── P19：容器子节点坐标是相对父组的，落位必须换算画布绝对坐标（否则软飞到原点附近） ──

test('P19 planArtifactNodes：容器内产物 → 下游落根层绝对坐标（父位置参与累加）', () => {
  const { slots } = planArtifactNodes({
    nodes: {
      g1: { kind: 'group', x: 900, y: 500, parentId: '' },
      v1: { kind: 'artifact', x: 20, y: 60, parentId: 'g1' },
    },
    count: 1,
    sourceNodeId: 'v1',
  })
  // source 绝对位 = 900+20, 500+60；右侧一列 = abs.x + artifact 宽 + COLUMN_GAP
  assert.equal(slots[0].x, 900 + 20 + 260 + COLUMN_GAP)
  assert.equal(slots[0].y, 500 + 60)
})

test('P19 planArtifactNodes：无容器（根层）行为不变', () => {
  const { slots } = planArtifactNodes({
    nodes: { ai1: { kind: 'ai', x: 100, y: 100 } },
    count: 1,
    sourceNodeId: 'ai1',
  })
  assert.equal(slots[0].x, 100 + 360 + COLUMN_GAP)
  assert.equal(slots[0].y, 100)
})

test('P19 planDerivedArtifactSlots：容器内上游 → 回滚卡落其绝对位正下方', () => {
  const slots = planDerivedArtifactSlots({
    nodes: {
      g1: { kind: 'group', x: 900, y: 500 },
      v1: { kind: 'artifact', x: 20, y: 60, parentId: 'g1' },
    },
    upstreamNode: { kind: 'artifact', x: 20, y: 60, parentId: 'g1' },
    count: 1,
  })
  assert.deepEqual(slots, [{ x: 900 + 20, y: 500 + 60 + EST_HEIGHT + DERIVED_GAP }])
})

test('P19 planDerivedArtifactSlots：容器内碰撞矩形按绝对位参与防撞', () => {
  // blocker（容器内，绝对位 520,334）正压在派生基位（520, 200+134=334）上 → 必须触发 28 步进下移
  const slots = planDerivedArtifactSlots({
    nodes: {
      g1: { kind: 'group', x: 0, y: 0 },
      blocker: { kind: 'artifact', x: 520, y: 334, parentId: 'g1' },
      v1: { kind: 'artifact', x: 520, y: 200 },
    },
    upstreamNode: { kind: 'artifact', x: 520, y: 200 },
    count: 1,
  })
  assert.ok(slots[0].y > 200 + EST_HEIGHT + DERIVED_GAP, '与容器内 blocker 绝对位重叠应下移')
})

// ── B10 软飞护栏：坏坐标（NaN/undefined）与超限坐标 ──

test('B10 saneCoordOf：NaN/undefined/Infinity 归零；超限钳回 ±COORD_LIMIT；正常值原样', () => {
  assert.equal(saneCoordOf(Number.NaN), 0)
  assert.equal(saneCoordOf(undefined), 0)
  assert.equal(saneCoordOf(null), 0)
  assert.equal(saneCoordOf(Number.POSITIVE_INFINITY), COORD_LIMIT)
  assert.equal(saneCoordOf(9e9), COORD_LIMIT)
  assert.equal(saneCoordOf(-9e9), -COORD_LIMIT)
  assert.equal(saneCoordOf(1234), 1234)
  assert.equal(saneCoordOf(-1234.5), -1234.5)
})

test('B10 planArtifactNodes：坏坐标节点不产出 NaN/巨大槽位；超限上游被钳制', () => {
  // undefined x/y 的脏节点参与落位运算（此前 NaN 会顺着 max/加法把槽位带飞）
  const { slots } = planArtifactNodes({
    nodes: { dirty: { kind: 'artifact' }, ai1: { kind: 'ai', x: 100, y: 200 } },
    count: 1,
    sourceNodeId: 'ai1',
  })
  assert.equal(Number.isFinite(slots[0].x), true, '槽位 x 为有限数')
  assert.equal(Number.isFinite(slots[0].y), true, '槽位 y 为有限数')
  // 超限脏节点：最右新列被钳回 COORD_LIMIT 域内，不再甩出极远
  const clamped = planArtifactNodes({
    nodes: { far: { kind: 'artifact', x: 9e9, y: -9e9 } },
    count: 1,
    sourceNodeId: '',
  })
  assert.ok(Math.abs(clamped.slots[0].x) <= COORD_LIMIT + 1000, `x 钳回（实际 ${clamped.slots[0].x}）`)
  assert.ok(Math.abs(clamped.slots[0].y) <= COORD_LIMIT + 1000, `y 钳回（实际 ${clamped.slots[0].y}）`)
})

test('B10 planShotNodes / planDerivedArtifactSlots：坏坐标输入同样出有限槽位', () => {
  const plan = planShotNodes({
    nodes: { dirty: { kind: 'ai' }, anchor: { kind: 'artifact', x: 10, y: 20 } },
    rowNos: ['R01', 'R02'],
    sourceNodeId: 'anchor',
  })
  for (const no of ['R01', 'R02']) {
    assert.equal(Number.isFinite(plan[no].x), true, `${no} x 有限`)
    assert.equal(Number.isFinite(plan[no].y), true, `${no} y 有限`)
  }
  const derived = planDerivedArtifactSlots({
    nodes: { dirty: { kind: 'artifact' }, v1: { kind: 'artifact', x: 0, y: 0 } },
    upstreamNode: { kind: 'artifact', x: 0, y: 0 },
    count: 1,
  })
  assert.equal(Number.isFinite(derived[0].x), true)
  assert.equal(Number.isFinite(derived[0].y), true)
})
