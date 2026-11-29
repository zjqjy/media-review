// canvas.json ↔ React Flow 的双向映射：voice/script_card 按 rxx 合并渲染成组卡。
const GROUP_KINDS = new Set(['voice', 'script_card'])
// 可删除元素：随手记与 AI 处理器；镜头组/成品段保护。
const DELETABLE_TYPES = new Set(['sticky', 'text', 'asset', 'ai'])

export function selectDeletable(nodes) {
  return (nodes ?? []).filter(node => DELETABLE_TYPES.has(node.type))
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
    const parent = typeof canvas?.nodes?.[node.id]?.parentId === 'string' && canvas.nodes[node.id].parentId !== ''
      ? canvas.nodes[node.id].parentId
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
      doc.nodes[node.id] = {
        kind: 'ai',
        instruction: node.data?.instruction ?? '',
        conversation: typeof node.data?.conversation === 'string' ? node.data.conversation : '',
        ...position,
      }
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
    if (entry !== undefined && typeof node.parentId === 'string' && node.parentId !== '' && node.parentId in doc.nodes) {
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
