// 产物落位引擎（红线：AI 不算几何，坐标一律由 host 读 canvas 节点计算）。
export const NODE_WIDTHS = {
  shot: 320, ai: 360, sticky: 220, text: 260, asset: 240, deliverable: 260, unknown: 200, artifact: 260, group: 320,
}
export const COLUMN_GAP = 60
export const ROW_GAP = 40
export const EST_HEIGHT = 110
export const COLLIDE_STEP = 28
export const ARTIFACT_WIDTH = NODE_WIDTHS.artifact

const widthOf = node => NODE_WIDTHS[node?.kind] ?? 320

function overlaps(rect, x, y, w) {
  return x < rect.x + rect.w && x + w > rect.x
    && y < rect.y + EST_HEIGHT && y + EST_HEIGHT > rect.y
}

// 发起元素右侧同行起列；同轮纵向成列（GAP 40）；与既有节点碰撞则 28px 下移；无 sourceNodeId 落画布最右新列。
export function planArtifactNodes({ nodes = {}, count = 0, sourceNodeId = '' }) {
  const rects = Object.entries(nodes).map(([id, node]) => ({
    id, x: Number(node?.x) || 0, y: Number(node?.y) || 0, w: widthOf(node),
  }))
  const src = sourceNodeId !== '' ? nodes[sourceNodeId] : undefined
  let baseX
  let baseY
  if (src !== undefined) {
    baseX = (Number(src.x) || 0) + widthOf(src) + COLUMN_GAP
    baseY = Number(src.y) || 0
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
    slots.push({ x: baseX, y: finalY })
  }
  return { prefix, startSeq, slots }
}

// 镜头卡落位：有发起元素→右侧成列；无→最右新列横排 R 序；逐个占位防碰撞。返回 rowNo → {x,y}。
export function planShotNodes({ nodes = {}, rowNos = [], sourceNodeId = '' }) {
  const rects = Object.entries(nodes).map(([id, node]) => ({
    id, x: Number(node?.x) || 0, y: Number(node?.y) || 0, w: widthOf(node),
  }))
  const shotWidth = NODE_WIDTHS.shot
  const src = sourceNodeId !== '' ? nodes[sourceNodeId] : undefined
  let baseX
  let baseY
  let horizontal
  if (src !== undefined) {
    baseX = (Number(src.x) || 0) + widthOf(src) + COLUMN_GAP
    baseY = Number(src.y) || 0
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
    plan[no] = { x, y }
  })
  return plan
}
