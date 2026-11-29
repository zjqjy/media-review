// canvas.json ↔ React Flow 的双向映射：voice/script_card 按 rxx 合并渲染成组卡。
// S11/M2 挂回落位复用 host 落位引擎的同一套口径常量（列距/估高/碰撞步长/节点宽）。
import { COLUMN_GAP, COLLIDE_STEP, EST_HEIGHT, NODE_WIDTHS } from '../../lib/artifacts.js'
const GROUP_KINDS = new Set(['voice', 'script_card'])
// 可删除元素：随手记与 AI 处理器；镜头组/成品段保护。
// S11/M3：锁定（data.locked）的卡同样挡回（锁定=不可拖不可删）。
const DELETABLE_TYPES = new Set(['sticky', 'text', 'asset', 'ai'])

export function selectDeletable(nodes) {
  return (nodes ?? []).filter(node => DELETABLE_TYPES.has(node.type) && node?.data?.locked !== true)
}

// ── S11/M3 通用卡面字段（锁定/颜色标签/折叠）+ AI 预设：canvas 节点级字段与 RF data 的双向映射 ──
// 非默认值才写（locked=false/tint=''/collapsed=false/agentPreset='' 不落盘，round-trip 不残留）。

// canvas 节点字段 → RF node.data 补丁（deriveFlow 用）
function cardFlagsOf(entry) {
  return {
    ...(entry?.locked === true ? { locked: true } : {}),
    ...(typeof entry?.tint === 'string' && entry.tint !== '' ? { tint: entry.tint } : {}),
    ...(entry?.collapsed === true ? { collapsed: true } : {}),
  }
}

function positionOf(node, id, positions) {
  if (Number.isFinite(node?.x) && Number.isFinite(node?.y)) return { x: node.x, y: node.y }
  const legacy = positions?.[id]
  if (Number.isFinite(legacy?.x) && Number.isFinite(legacy?.y)) return { x: legacy.x, y: legacy.y }
  return null
}

export function deriveFlow(canvas) {
  const positions = canvas?.positions ?? {}
  const entries = Object.entries(canvas?.nodes ?? {})
    .filter(([, node]) => node !== null && typeof node === 'object' && typeof node.kind === 'string')
  const remap = new Map()
  const groups = new Map()
  for (const [id, node] of entries) {
    if (!GROUP_KINDS.has(node.kind)) continue
    const rxx = typeof node.rxx === 'string' && node.rxx !== '' ? node.rxx : id.split('#')[0]
    const position = positionOf(node, id, positions)
    const group = groups.get(rxx)
    if (group === undefined) {
      groups.set(rxx, { position, merged: [id] })
    } else {
      group.merged.push(id)
      if (node.kind === 'script_card' && position !== null) group.position = position
      else if (group.position === null && position !== null) group.position = position
    }
    remap.set(id, rxx)
  }
  const nodes = [...groups.entries()].map(([rxx, group]) => ({
    id: rxx,
    type: 'shot',
    position: group.position ?? { x: 0, y: 0 },
    data: { rxx },
  }))
  const rawNodes = {}
  for (const [id, node] of entries) {
    if (remap.has(id)) continue
    const position = positionOf(node, id, positions) ?? { x: 0, y: 0 }
    if (node.kind === 'ai') {
      nodes.push({
        id,
        type: 'ai',
        position,
        data: {
          instruction: typeof node.instruction === 'string' ? node.instruction : '',
          conversation: typeof node.conversation === 'string' ? node.conversation : undefined,
          // S11/M2 挂回副本标记：复制自哪个 AI 结点（卡头「复制自」徽章展示用）
          clonedFrom: typeof node.clonedFrom === 'string' && node.clonedFrom !== '' ? node.clonedFrom : undefined,
          // S11/M3 切换预设：未绑定会话的 AI 卡可挂 agentPreset（新建会话时生效）
          ...(typeof node.agentPreset === 'string' && node.agentPreset !== '' ? { agentPreset: node.agentPreset } : {}),
        },
      })
    } else if (node.kind === 'deliverable') {
      nodes.push({ id, type: 'deliverable', position, data: { rxx: typeof node.rxx === 'string' ? node.rxx : '' } })
    } else if (node.kind === 'sticky' || node.kind === 'text') {
      nodes.push({ id, type: node.kind, position, data: { text: typeof node.text === 'string' ? node.text : '' } })
    } else if (node.kind === 'asset') {
      nodes.push({
        id,
        type: 'asset',
        position,
        data: {
          path: typeof node.path === 'string' ? node.path : '',
          // A2 素材备注：canvas 节点 note 字段随 round-trip 往返
          note: typeof node.note === 'string' ? node.note : '',
        },
      })
    } else if (node.kind === 'artifact') {
      nodes.push({
        id,
        type: 'artifact',
        position,
        data: {
          art: typeof node.art === 'string' ? node.art : 'file',
          title: typeof node.title === 'string' ? node.title : '产物',
          rel: typeof node.rel === 'string' ? node.rel : '',
          mime: typeof node.mime === 'string' ? node.mime : '',
        },
      })
    } else if (node.kind === 'group') {
      const sized = Number.isFinite(node.width) && Number.isFinite(node.height)
        && node.width > 0 && node.height > 0
        ? { style: { width: node.width, height: node.height } }
        : {}
      nodes.push({
        id,
        type: 'group',
        position,
        zIndex: -1,
        data: {
          title: typeof node.title === 'string' ? node.title : '容器',
          members: Array.isArray(node.members) ? node.members : [],
        },
        ...sized,
      })
    } else {
      rawNodes[id] = node
      nodes.push({ id, type: 'unknown', position, data: { kind: node.kind, label: id } })
    }
  }
  for (const node of nodes) {
    const entry = canvas?.nodes?.[node.id]
    // S11/M3 通用卡面字段：locked/tint/collapsed 上卡；锁定同时关拖动（锁定=不可拖不可删）
    const flags = cardFlagsOf(entry)
    if (Object.keys(flags).length > 0) node.data = { ...node.data, ...flags }
    if (flags.locked === true) node.draggable = false
    const parent = typeof entry?.parentId === 'string' && entry.parentId !== ''
      ? entry.parentId
      : undefined
    if (parent !== undefined) {
      node.parentId = parent
      node.extent = 'parent'
    }
  }
  const known = new Set(nodes.map(node => node.id))
  const seen = new Set()
  const edges = []
  const rawEdges = Array.isArray(canvas?.edges) ? canvas.edges : []
  for (const [index, edge] of rawEdges.entries()) {
    if (edge === null || typeof edge !== 'object') continue
    const source = remap.get(edge.from) ?? edge.from
    const target = remap.get(edge.to) ?? edge.to
    const key = `${source}->${target}`
    if (!known.has(source) || !known.has(target) || seen.has(key)) continue
    seen.add(key)
    // id 不带 index：index 会随合并重排，id 漂移会丢边选中态（边删不掉的根因之一）
    // C1.4 边注：canvas 边的 note 字段挂到 RF edge.data.note（每路本路要求）
    edges.push({
      id: `e:${key}`,
      source,
      target,
      type: 'studio',
      ...(typeof edge.note === 'string' && edge.note !== '' ? { data: { note: edge.note } } : {}),
    })
  }
  const raw = canvas?.camera
  const camera = raw !== null && typeof raw === 'object'
    && Number.isFinite(raw.x) && Number.isFinite(raw.y)
    && Number.isFinite(raw.zoom) && raw.zoom > 0
    ? { x: raw.x, y: raw.y, zoom: raw.zoom }
    : { x: 0, y: 0, zoom: 1 }
  return { nodes, edges, camera, rawNodes, guideDismissed: canvas?.guideDismissed === true }
}

export function flowToCanvas(nodes, edges, camera, rawNodes) {
  const doc = { nodes: {}, edges: [], camera: { x: camera.x, y: camera.y, zoom: camera.zoom } }
  for (const node of nodes) {
    const position = { x: node.position.x, y: node.position.y }
    if (node.type === 'shot') {
      doc.nodes[node.id] = { kind: 'script_card', rxx: node.id, ...position }
    } else if (node.type === 'ai') {
      const entry = {
        kind: 'ai',
        instruction: node.data?.instruction ?? '',
        conversation: typeof node.data?.conversation === 'string' ? node.data.conversation : '',
        ...position,
      }
      // S11/M2：挂回副本的来源 AI 标记随 round-trip 落盘（非空才写，落盘不残留）
      if (typeof node.data?.clonedFrom === 'string' && node.data.clonedFrom !== '') entry.clonedFrom = node.data.clonedFrom
      doc.nodes[node.id] = entry
    } else if (node.type === 'deliverable') {
      doc.nodes[node.id] = { kind: 'deliverable', rxx: node.data?.rxx ?? '', ...position }
    } else if (node.type === 'sticky' || node.type === 'text') {
      doc.nodes[node.id] = { kind: node.type, text: typeof node.data?.text === 'string' ? node.data.text : '', ...position }
    } else if (node.type === 'asset') {
      const entry = { kind: 'asset', path: typeof node.data?.path === 'string' ? node.data.path : '', ...position }
      // A2 素材备注：非空才写 note 字段（清空后落盘不残留）
      if (typeof node.data?.note === 'string' && node.data.note !== '') entry.note = node.data.note
      doc.nodes[node.id] = entry
    } else if (node.type === 'artifact') {
      const entry = {
        kind: 'artifact',
        art: typeof node.data?.art === 'string' ? node.data.art : 'file',
        title: typeof node.data?.title === 'string' ? node.data.title : '',
        rel: typeof node.data?.rel === 'string' ? node.data.rel : '',
        ...position,
      }
      if (typeof node.data?.mime === 'string' && node.data.mime !== '') entry.mime = node.data.mime
      doc.nodes[node.id] = entry
    } else if (node.type === 'group') {
      const entry = {
        kind: 'group',
        title: typeof node.data?.title === 'string' ? node.data.title : '容器',
        members: Array.isArray(node.data?.members) ? node.data.members : [],
        ...position,
      }
      if (Number.isFinite(node.style?.width) && node.style.width > 0) entry.width = node.style.width
      if (Number.isFinite(node.style?.height) && node.style.height > 0) entry.height = node.style.height
      doc.nodes[node.id] = entry
    } else {
      doc.nodes[node.id] = { ...(rawNodes?.[node.id] ?? { kind: node.data?.kind ?? 'unknown' }), ...position }
    }
  }
  for (const edge of edges) {
    const entry = { from: edge.source, to: edge.target, seq: doc.edges.length }
    // C1.4 边注：RF edge.data.note 序列化回 canvas 边的 note 字段（persist/轮询链路照边走）
    if (typeof edge.data?.note === 'string' && edge.data.note !== '') entry.note = edge.data.note
    doc.edges.push(entry)
  }
  for (const node of nodes) {
    const entry = doc.nodes[node.id]
    if (entry === undefined) continue
    // S11/M3：通用卡面字段与 AI 预设随 round-trip 落盘（非默认才写，落盘不残留）
    if (node.data?.locked === true) entry.locked = true
    if (typeof node.data?.tint === 'string' && node.data.tint !== '') entry.tint = node.data.tint
    if (node.data?.collapsed === true) entry.collapsed = true
    if (node.type === 'ai' && typeof node.data?.agentPreset === 'string' && node.data.agentPreset !== '') {
      entry.agentPreset = node.data.agentPreset
    }
    if (typeof node.parentId === 'string' && node.parentId !== '' && node.parentId in doc.nodes) {
      entry.parentId = node.parentId
    }
  }
  return doc
}

// host/本地 canvas 合并：同 id 本地优先（用户正在看的态），host 新增并入（工具产物不丢），本地独有保留（未持久化拖拽不被抹），边集并集去重。
export function mergeCanvas(local, remote) {
  const fallbackCamera = { x: 0, y: 0, zoom: 1 }
  const out = {
    nodes: { ...(remote?.nodes ?? {}) },
    edges: [],
    positions: { ...(remote?.positions ?? {}) },
    camera: local?.camera ?? remote?.camera ?? fallbackCamera,
  }
  for (const [id, node] of Object.entries(local?.nodes ?? {})) out.nodes[id] = node
  const seen = new Set()
  for (const edge of [...(local?.edges ?? []), ...(remote?.edges ?? [])]) {
    const key = `${edge.from}->${edge.to}`
    if (seen.has(key) || typeof key !== 'string') continue
    seen.add(key)
    out.edges.push(edge)
  }
  for (const [id, position] of Object.entries(local?.positions ?? {})) out.positions[id] = position
  out.guideDismissed = local?.guideDismissed === true || remote?.guideDismissed === true
  return out
}

// C9 一条线原则（客户端兜底）：host 写派生产物时已删 AI→旧版产物输出边，但 mergeCanvas 的边集是
// 并集语义，本地旧边会复活。此函数按 episode.artifacts 的 derivedFrom 算出应摘除的边 key
// （`${source}->${target}`）：只删 from=AI节点 to=上游产物 方向的输出边；用户手连的输入边
// （to=AI，如产物连回 AI 作输入）不受影响。发起元素优先 origin.nodeId，缺省（回退兜底路径）
// 取「连到新产物的 AI 节点」。
export function lineageEdgeKeysToDrop(artifacts, nodes, edges) {
  const drop = new Set()
  const rows = Array.isArray(artifacts) ? artifacts : []
  if (rows.length === 0) return drop
  const nodeByRel = new Map()
  const aiIds = new Set()
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (node === null || typeof node !== 'object') continue
    if (node.type === 'artifact' && typeof node.data?.rel === 'string' && node.data.rel !== '') {
      nodeByRel.set(node.data.rel, node.id)
    }
    if (node.type === 'ai' && typeof node.id === 'string') aiIds.add(node.id)
  }
  if (nodeByRel.size === 0) return drop
  for (const item of rows) {
    if (item === null || typeof item !== 'object') continue
    const derivedFrom = typeof item.derivedFrom === 'string' ? item.derivedFrom : ''
    const rel = typeof item.rel === 'string' ? item.rel : ''
    if (derivedFrom === '' || rel === '') continue
    const upstream = rows.find(row => row !== null && typeof row === 'object' && row.id === derivedFrom)
    const newId = nodeByRel.get(rel)
    const upId = nodeByRel.get(typeof upstream?.rel === 'string' ? upstream.rel : '')
    if (upstream === undefined || newId === undefined || upId === undefined) continue
    const origins = new Set()
    const explicitOrigin = typeof item.origin?.nodeId === 'string' ? item.origin.nodeId : ''
    if (explicitOrigin !== '' && aiIds.has(explicitOrigin)) origins.add(explicitOrigin)
    if (origins.size === 0) {
      for (const edge of Array.isArray(edges) ? edges : []) {
        if (edge === null || typeof edge !== 'object') continue
        if (edge.target === newId && aiIds.has(edge.source) === true) origins.add(edge.source)
      }
    }
    for (const origin of origins) drop.add(`${origin}->${upId}`)
  }
  return drop
}

// ── S11/M2 挂回（谱系线性递进链） ──

// 找产物/镜头卡的「原 AI」，三级回查：
// ① origin.nodeId——episode.artifacts 按 rel 回查产物登记的发起元素（write_artifact 落位链路）；
// ② 画布既有连线——最近一条 AI→本元素的输出边（用户手连/host 自动连线）；
// ③ lastSourceNodeId——host 内存里最近一次处理发起元素登记（GET /studio/api/last-source，重启即空）。
// 命中的 id 必须是画布上现存的 ai 节点（原 AI 已删=找不到，菜单置灰）；三级全空回 ''。
export function hangBackSourceOf(node, { artifacts = [], nodes = [], edges = [], lastSourceNodeId = '' } = {}) {
  const aiIds = new Set((Array.isArray(nodes) ? nodes : [])
    .filter(item => item?.type === 'ai' && typeof item.id === 'string')
    .map(item => item.id))
  const nodeId = typeof node?.id === 'string' ? node.id : ''
  const rel = typeof node?.data?.rel === 'string' ? node.data.rel : ''
  if (rel !== '') {
    const entry = (Array.isArray(artifacts) ? artifacts : [])
      .find(item => item !== null && typeof item === 'object' && item?.rel === rel)
    const origin = typeof entry?.origin?.nodeId === 'string' ? entry.origin.nodeId : ''
    if (origin !== '' && aiIds.has(origin)) return origin
  }
  const wired = (Array.isArray(edges) ? edges : [])
    .filter(edge => edge !== null && typeof edge === 'object' && edge?.target === nodeId && aiIds.has(edge.source))
  if (wired.length > 0) return wired[wired.length - 1].source
  if (typeof lastSourceNodeId === 'string' && lastSourceNodeId !== '' && aiIds.has(lastSourceNodeId)) return lastSourceNodeId
  return ''
}

// 节点绝对坐标：React Flow v13 里容器子节点的 position 是相对父组的，逐级上溯累加父位置。
// P19 教训：挂回/技能处理/便签转 AI 对容器内产物取相对坐标直接当画布坐标用 → 副本「软飞」到原点附近。
export function absPositionOf(node, nodesById) {
  let x = Number(node?.position?.x) || 0
  let y = Number(node?.position?.y) || 0
  let parentId = typeof node?.parentId === 'string' ? node.parentId : ''
  let guard = 0
  while (parentId !== '' && guard < 20) {
    const parent = nodesById.get(parentId)
    if (parent === undefined) break
    x += Number(parent?.position?.x) || 0
    y += Number(parent?.position?.y) || 0
    parentId = typeof parent?.parentId === 'string' ? parent.parentId : ''
    guard += 1
  }
  return { x, y }
}

// 副本 AI 落位：本产物右侧一列（输出列向右生长，AI1→v1→AI1′→v2 不打结），同行起；
// 与既有节点碰撞则 28px 步进下移（口径与 lib/artifacts.js 落位引擎一致）。
// 坐标口径=P19 修正：source 与全部碰撞矩形先换算画布绝对坐标（容器子节点相对坐标不算数），
// 副本永远落根层——容器只圈住既有产物，递进链在容器外继续向右长。
export function planNodeRightOf(nodes, sourceNode) {
  const nodesById = new Map((Array.isArray(nodes) ? nodes : []).map(item => [item?.id, item]))
  const rects = (Array.isArray(nodes) ? nodes : []).map(item => {
    const abs = absPositionOf(item, nodesById)
    return {
      x: abs.x,
      y: abs.y,
      w: NODE_WIDTHS[item?.type] ?? 320,
    }
  })
  const sourceAbs = absPositionOf(sourceNode, nodesById)
  const width = NODE_WIDTHS.ai
  const baseX = sourceAbs.x + (NODE_WIDTHS[sourceNode?.type] ?? 320) + COLUMN_GAP
  const baseY = sourceAbs.y
  const hits = (rect, y) => baseX < rect.x + rect.w && baseX + width > rect.x
    && y < rect.y + EST_HEIGHT && y + EST_HEIGHT > rect.y
  let finalY = baseY
  let guard = 0
  while (guard < 200 && rects.some(rect => hits(rect, finalY))) {
    finalY += COLLIDE_STEP
    guard += 1
  }
  return { x: baseX, y: finalY }
}
