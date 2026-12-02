// 产物落位引擎（红线：AI 不算几何，坐标一律由 host 读 canvas 节点计算）。
export const NODE_WIDTHS = {
  shot: 320, ai: 360, sticky: 220, text: 260, asset: 240, deliverable: 260, unknown: 200, artifact: 260, group: 320,
  // S16-B EM 只读适配卡：项目卡=聚合仪表盘（340），步骤卡=下钻详情（260）
  em_project: 340, em_step: 260,
  // S15 网页链接卡补录（B10：此前缺 link，落位碰撞按 320 兜底不精确）
  link: 300,
}
export const COLUMN_GAP = 60
export const ROW_GAP = 40
export const EST_HEIGHT = 110
export const COLLIDE_STEP = 28
export const ARTIFACT_WIDTH = NODE_WIDTHS.artifact

// ── B10 软飞护栏：坐标合理性钳制 ──
// 正常画布（≤100 张卡横排/纵排）远达不到这个量级；超限/非有限值只可能是坏数据
//（undefined 参与运算的 NaN、上下文中断的巨大值等）——统一钳回合理域，阻断「甩到极远」。
export const COORD_LIMIT = 100000
export function saneCoordOf(value) {
  const n = Number(value)
  // NaN（undefined/缺失参与运算）归零；±Infinity（溢出运算）钳到边界
  if (Number.isNaN(n)) return 0
  if (n === Number.POSITIVE_INFINITY) return COORD_LIMIT
  if (n === Number.NEGATIVE_INFINITY) return -COORD_LIMIT
  if (n > COORD_LIMIT) return COORD_LIMIT
  if (n < -COORD_LIMIT) return -COORD_LIMIT
  return n
}

const widthOf = node => NODE_WIDTHS[node?.kind] ?? 320

// 节点绝对坐标：canvas JSON 的容器子节点坐标是相对父组的（parentId 逐级上溯），P19 教训——
// 落位引擎拿相对坐标当画布坐标用，容器内产物的下游/回滚卡会「软飞」到原点附近。
// B10：逐级累加后过 saneCoordOf 钳制（坏坐标/超限坐标不再进落位运算）。
function absPositionOf(nodes, node) {
  let x = Number(node?.x) || 0
  let y = Number(node?.y) || 0
  let parentId = typeof node?.parentId === 'string' ? node.parentId : ''
  let guard = 0
  while (parentId !== '' && guard < 20) {
    const parent = nodes[parentId]
    if (parent === undefined || parent === null) break
    x += Number(parent?.x) || 0
    y += Number(parent?.y) || 0
    parentId = typeof parent?.parentId === 'string' ? parent.parentId : ''
    guard += 1
  }
  return { x: saneCoordOf(x), y: saneCoordOf(y) }
}

function overlaps(rect, x, y, w) {
  return x < rect.x + rect.w && x + w > rect.x
    && y < rect.y + EST_HEIGHT && y + EST_HEIGHT > rect.y
}

// 发起元素右侧同行起列；同轮纵向成列（GAP 40）；与既有节点碰撞则 28px 下移；无 sourceNodeId 落画布最右新列。
// P19：坐标口径=画布绝对坐标（容器子节点先上溯换算），新产物落根层——递进链在容器外向右长。
export function planArtifactNodes({ nodes = {}, count = 0, sourceNodeId = '' }) {
  const rects = Object.entries(nodes).map(([id, node]) => {
    const abs = absPositionOf(nodes, node)
    return { id, x: abs.x, y: abs.y, w: widthOf(node) }
  })
  const src = sourceNodeId !== '' ? nodes[sourceNodeId] : undefined
  let baseX
  let baseY
  if (src !== undefined) {
    const srcAbs = absPositionOf(nodes, src)
    baseX = srcAbs.x + widthOf(src) + COLUMN_GAP
    baseY = srcAbs.y
  } else {
    baseX = rects.length === 0 ? 0 : Math.max(...rects.map(rect => rect.x + rect.w)) + COLUMN_GAP
    baseY = rects.length === 0 ? 0 : Math.min(...rects.map(rect => rect.y))
  }
  const prefix = src !== undefined ? `${sourceNodeId}:ar:` : 'canvas:ar:'
  let startSeq = 1
  for (const id of Object.keys(nodes)) {
    if (!id.startsWith(prefix)) continue
    const tail = Number(id.slice(prefix.length))
    if (Number.isSafeInteger(tail) && tail >= startSeq) startSeq = tail + 1
  }
  const slots = []
  for (let index = 0; index < count; index += 1) {
    const y = baseY + index * (EST_HEIGHT + ROW_GAP)
    let finalY = y
    let guard = 0
    while (guard < 200 && rects.some(rect => overlaps(rect, baseX, finalY, ARTIFACT_WIDTH))) {
      finalY += COLLIDE_STEP
      guard += 1
    }
    rects.push({ x: baseX, y: finalY, w: ARTIFACT_WIDTH })
    // B10 护栏：落位出口统一钳制（baseX 已来自钳制过的 rects，这里兜住碰撞步进的累加）
    slots.push({ x: saneCoordOf(baseX), y: saneCoordOf(finalY) })
  }
  return { prefix, startSeq, slots }
}

// C9 谱系落位：派生产物落上游产物正下方纵排（节点高 + 间距 24，同 x）；同轮多个顺延成列；
// 与既有节点碰撞则 28px 下移（正下方为基位，防撞只兜底）。仍在外层容器逻辑之外，不强制进 group。
// P19：上游卡在容器内时先换算绝对坐标，派生卡落根层正下方（容器外），不再软飞。
export const DERIVED_GAP = 24
export function planDerivedArtifactSlots({ nodes = {}, upstreamNode = null, count = 0 }) {
  const rects = Object.entries(nodes).map(([id, node]) => {
    const abs = absPositionOf(nodes, node)
    return { id, x: abs.x, y: abs.y, w: widthOf(node) }
  })
  const upstreamAbs = upstreamNode === null ? { x: 0, y: 0 } : absPositionOf(nodes, upstreamNode)
  const baseX = upstreamNode === null ? 0 : upstreamAbs.x
  let cursorY = upstreamNode === null ? 0 : upstreamAbs.y + EST_HEIGHT + DERIVED_GAP
  const slots = []
  for (let index = 0; index < count; index += 1) {
    let finalY = cursorY
    let guard = 0
    while (guard < 200 && rects.some(rect => overlaps(rect, baseX, finalY, ARTIFACT_WIDTH))) {
      finalY += COLLIDE_STEP
      guard += 1
    }
    rects.push({ x: baseX, y: finalY, w: ARTIFACT_WIDTH })
    // B10 护栏：落位出口统一钳制
    slots.push({ x: saneCoordOf(baseX), y: saneCoordOf(finalY) })
    cursorY = finalY + EST_HEIGHT + DERIVED_GAP
  }
  return slots
}

// 镜头卡落位：有发起元素→右侧成列；无→最右新列横排 R 序；逐个占位防碰撞。返回 rowNo → {x,y}。
// P19：坐标口径=画布绝对坐标（容器子节点上溯换算），同 planArtifactNodes。
export function planShotNodes({ nodes = {}, rowNos = [], sourceNodeId = '' }) {
  const rects = Object.entries(nodes).map(([id, node]) => {
    const abs = absPositionOf(nodes, node)
    return { id, x: abs.x, y: abs.y, w: widthOf(node) }
  })
  const shotWidth = NODE_WIDTHS.shot
  const src = sourceNodeId !== '' ? nodes[sourceNodeId] : undefined
  let baseX
  let baseY
  let horizontal
  if (src !== undefined) {
    const srcAbs = absPositionOf(nodes, src)
    baseX = srcAbs.x + widthOf(src) + COLUMN_GAP
    baseY = srcAbs.y
    horizontal = false
  } else {
    baseX = rects.length === 0 ? 0 : Math.max(...rects.map(rect => rect.x + rect.w)) + COLUMN_GAP
    baseY = rects.length === 0 ? 0 : Math.min(...rects.map(rect => rect.y))
    horizontal = true
  }
  const plan = {}
  rowNos.forEach((no, index) => {
    const x = horizontal ? baseX + index * (shotWidth + ROW_GAP) : baseX
    let y = horizontal ? baseY : baseY + index * (EST_HEIGHT + ROW_GAP)
    let guard = 0
    while (guard < 200 && rects.some(rect => overlaps(rect, x, y, shotWidth))) {
      y += COLLIDE_STEP
      guard += 1
    }
    rects.push({ x, y, w: shotWidth })
    // B10 护栏：落位出口统一钳制
    plan[no] = { x: saneCoordOf(x), y: saneCoordOf(y) }
  })
  return plan
}
