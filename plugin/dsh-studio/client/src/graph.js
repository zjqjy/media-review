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
      nodes.push({ id, type: 'asset', position, data: { path: typeof node.path === 'string' ? node.path : '' } })
    } else {
      rawNodes[id] = node
      nodes.push({ id, type: 'unknown', position, data: { kind: node.kind, label: id } })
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
    edges.push({ id: `e:${key}:${index}`, source, target })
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
      doc.nodes[node.id] = { kind: 'asset', path: typeof node.data?.path === 'string' ? node.data.path : '', ...position }
    } else {
      doc.nodes[node.id] = { ...(rawNodes?.[node.id] ?? { kind: node.data?.kind ?? 'unknown' }), ...position }
    }
  }
  for (const edge of edges) doc.edges.push({ from: edge.source, to: edge.target, seq: doc.edges.length })
  return doc
}
