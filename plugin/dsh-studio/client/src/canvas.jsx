import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background, BackgroundVariant, ConnectionMode, Controls, ReactFlow, ReactFlowProvider,
  BaseEdge, EdgeLabelRenderer, SelectionMode, addEdge, getBezierPath, getNodesBounds, useReactFlow,
} from '@xyflow/react'
import { CanvasContext } from './context.js'
import { deriveFlow, flowToCanvas, lineageEdgeKeysToDrop, mergeCanvas, selectDeletable } from './graph.js'
import { AiNode, AssetNode, ArtifactNode, DeliverableNode, GroupNode, ShotNode, StickyNode, TextNode, UnknownNode } from './nodes.jsx'
import { ConversationBindPanel } from './bind-conversation.jsx'
import { PromptPreviewPanel } from './prompt-preview.jsx'
import { NodeContextMenu } from './node-menu.jsx'
import { fetchCanvas, fetchEpisode, fetchSkills, pickAsset, pickFile, postConversation, postImportAsset, postImportScript, postLastSource, putAnnotations, putCanvas, touchConversation } from './api.js'
import { buildAiNodePrompt, buildCardPrompt, collectAiMaterials, currentSession, pendingAnnotationsOf, sendPrompt, sessionTarget } from './bridge.js'

const NODE_TYPES = {
  shot: ShotNode, ai: AiNode, deliverable: DeliverableNode, unknown: UnknownNode,
  sticky: StickyNode, text: TextNode, asset: AssetNode, artifact: ArtifactNode, group: GroupNode,
}
let edgeSeq = 0

// 画布边形态：BaseEdge 承接默认样式，选中时中点浮出 × 删除按钮（走 deleteEdgeById 墓碑）。
function StudioEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, style }) {
  const canvas = useContext(CanvasContext)
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  const midX = (sourceX + targetX) / 2
  const midY = (sourceY + targetY) / 2
  return (
    <>
      <BaseEdge id={id} path={path} style={style} />
      {selected ? (
        <EdgeLabelRenderer>
          <button
            type="button"
            className="edge-x nodrag"
            style={{ transform: `translate(-50%, -50%) translate(${midX}px, ${midY}px)` }}
            title="删除连线"
            onClick={() => canvas?.deleteEdgeById?.(id)}
          >×</button>
        </EdgeLabelRenderer>
      ) : null}
    </>
  )
}
const STUDIO_EDGE_TYPES = { studio: StudioEdge }

function nextSimpleId(nodes, prefix) {
  let max = 0
  for (const node of nodes) {
    const match = new RegExp(`^${prefix}(\\d+)$`).exec(node.id)
    if (match !== null) max = Math.max(max, Number(match[1]))
  }
  return `${prefix}${max + 1}`
}

function CanvasStageInner({ episode, canvasDoc, draggingRef, ctx, cwd, onEpisodeSync, onImported, switchToDialog, active }) {
  const rf = useReactFlow()
  const wrapperRef = useRef(null)
  const initial = useMemo(() => deriveFlow(canvasDoc), [canvasDoc])
  const [toast, setToast] = useState(null)
  const bindingAiIdRef = useRef(null)
  const toastTimer = useRef(null)
  const notify = useCallback(message => {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2000)
  }, [])
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const [nodes, setNodes] = useState(initial.nodes)
  const [edges, setEdges] = useState(initial.edges)
  const [saveError, setSaveError] = useState(null)
  // 追加5 框选：现有 2s 轮询 tick 透传给 AI 卡迷你流（卡上不另开 2s 定时器，桥拉取自 8s 节流）
  const [pollTick, setPollTick] = useState(0)
  const [nodeMenu, setNodeMenu] = useState(null) // C5.3 右键菜单状态 {x, y, nodeId}
  const nodesRef = useRef(nodes)
  const edgesRef = useRef(edges)
  // C2 本轮对话：画布发起 prompt 的时刻（sessionId -> epoch ms），抽屉按它切「本轮」
  const lastCanvasPromptAtRef = useRef(new Map())
  const cameraRef = useRef(initial.camera)
  const rawNodesRef = useRef(initial.rawNodes)
  const guideDismissedRef = useRef(initial.guideDismissed === true)
  const [guideDismissed, setGuideDismissed] = useState(initial.guideDismissed === true)
  const timersRef = useRef(new Map())
  const generatedRef = useRef(false)

  const applyNodes = useCallback(next => {
    const value = typeof next === 'function' ? next(nodesRef.current) : next
    nodesRef.current = value
    setNodes(value)
  }, [])
  const applyEdges = useCallback(next => {
    const value = typeof next === 'function' ? next(edgesRef.current) : next
    edgesRef.current = value
    setEdges(value)
  }, [])

  // C9 一条线原则客户端兜底：host 写派生产物时已删 AI→旧版产物输出边，但 mergeCanvas 边集是并集
  // 语义、本地旧边会复活——按 episode.artifacts 的 derivedFrom 同步摘除（只动 from=AI to=上游产物
  // 方向，用户手连的输入边不碰）。
  const episodeRef = useRef(episode)
  const sweepLineageEdges = useCallback(() => {
    const drop = lineageEdgeKeysToDrop(episodeRef.current?.artifacts, nodesRef.current, edgesRef.current)
    if (drop.size === 0) return
    applyEdges(edgesRef.current.filter(edge => drop.has(`${edge.source}->${edge.target}`) === false))
  }, [applyEdges])
  useEffect(() => {
    episodeRef.current = episode
    sweepLineageEdges()
  }, [episode, sweepLineageEdges])

  // persist 前先取 host 最新 canvas 合并（本地优先），杜绝工具写入被内存旧态覆盖。
  const persist = useCallback(async () => {
    const localDoc = flowToCanvas(nodesRef.current, edgesRef.current, cameraRef.current, rawNodesRef.current)
    if (guideDismissedRef.current === true) localDoc.guideDismissed = true
    let doc = localDoc
    try {
      const remote = await fetchCanvas(cwd ?? undefined)
      doc = mergeCanvas(localDoc, remote)
      if (guideDismissedRef.current === true) doc.guideDismissed = true
    } catch { /* 取不到就按旧口径全量覆盖 */ }
    putCanvas(stripDeleted(doc), cwd)
      .then(() => setSaveError(null))
      .catch(error => setSaveError(error instanceof Error ? error.message : String(error)))
  }, [cwd])

  // 2s canvas 轮询：host 增量合并到屏（工具产物落屏）；拖拽/输入中跳过；选区保留。
  useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(async () => {
      setPollTick(tick => tick + 1) // 迷你流 reply 行的节流时钟（抽屉关着时）
      const element = document.activeElement
      if (element instanceof HTMLElement && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA')) return
      if (draggingRef.current) return
      try {
        const remote = await fetchCanvas(cwd ?? undefined)
        const localDoc = flowToCanvas(nodesRef.current, edgesRef.current, cameraRef.current, rawNodesRef.current)
        if (guideDismissedRef.current === true) localDoc.guideDismissed = true
        const derived = deriveFlow(stripDeleted(mergeCanvas(localDoc, remote)))
        const selectedIds = new Set(nodesRef.current.filter(node => node.selected === true).map(node => node.id))
        applyNodes(derived.nodes.map(node => (selectedIds.has(node.id) ? { ...node, selected: true } : node)))
        // 边选中态同样保留：不保留的话 2s 轮询抹掉选中，边永远删不掉
        const selectedEdgeIds = new Set(edgesRef.current.filter(edge => edge.selected === true).map(edge => edge.id))
        applyEdges(derived.edges.map(edge => (selectedEdgeIds.has(edge.id) ? { ...edge, selected: true } : edge)))
        sweepLineageEdges()
        rawNodesRef.current = derived.rawNodes
        guideDismissedRef.current = derived.guideDismissed
        setGuideDismissed(derived.guideDismissed)
      } catch { /* 网络抖动忽略 */ }
    }, 2000)
    return () => clearInterval(timer)
  }, [active, applyEdges, applyNodes, cwd, sweepLineageEdges])

  // v13 回调传入 Changeset 批次，applyTo 返回下一帧数组。
  const onNodesChange = useCallback(changeset => applyNodes(changeset.applyTo(nodesRef.current)), [applyNodes])
  const onEdgesChange = useCallback(changeset => applyEdges(changeset.applyTo(edgesRef.current)), [applyEdges])
  // C5.3 节点右键菜单：portal 自绘（删除/复制/绑定会话/在会话中打开；shot 卡给禁用项）
  const onNodeContextMenu = useCallback((event, node) => {
    event.preventDefault()
    setNodeMenu({ x: event.clientX, y: event.clientY, nodeId: node.id })
  }, [])
  const closeNodeMenu = useCallback(() => setNodeMenu(null), [])

  const onConnect = useCallback(params => {
    deletedEdgesRef.current.delete(`${params.source}->${params.target}`) // 手动连线=显式意图：边墓碑放行（同 key 重连不被旧墓碑吞）
    const next = addEdge({ ...params, type: 'studio', id: `e:${params.source}->${params.target}:${edgeSeq++}` }, edgesRef.current)
    applyEdges(next)
    persist()
  }, [applyEdges, persist])

  // 便利贴/文本/素材/AI 可删（AI 删除不动 conversations，会话可能被共享），镜头组/成品段挡回。
  const onBeforeDelete = useCallback(async ({ nodes, edges }) => ({
    nodes: selectDeletable(nodes),
    edges,
  }), [])
  // 删除墓碑：mergeCanvas 是并集语义，被删节点/边会从 host 旧态「复活」；
  // persist 与轮询统一剔除墓碑内容（5 分钟过期，放行 AI 工具显式重建同 id 节点）。
  const deletedNodesRef = useRef(new Map())
  const deletedEdgesRef = useRef(new Set())
  const stripDeleted = useCallback(doc => {
    const now = Date.now()
    for (const [id, ts] of deletedNodesRef.current) if (now - ts > 300000) deletedNodesRef.current.delete(id)
    if (deletedNodesRef.current.size === 0 && deletedEdgesRef.current.size === 0) return doc
    const nodes = {}
    for (const [id, node] of Object.entries(doc?.nodes ?? {})) if (deletedNodesRef.current.has(id) === false) nodes[id] = node
    const edges = (doc?.edges ?? []).filter(edge => {
      if (deletedEdgesRef.current.has(`${edge.from}->${edge.to}`)) return false
      return deletedNodesRef.current.has(edge.from) === false && deletedNodesRef.current.has(edge.to) === false
    })
    const positions = {}
    for (const [id, pos] of Object.entries(doc?.positions ?? {})) if (deletedNodesRef.current.has(id) === false) positions[id] = pos
    return { ...doc, nodes, edges, positions }
  }, [])
  // 节点复制（C5.3 右键菜单）：同类型新节点落右下 40px 偏移，text/path/instruction 继承。
  const addNodeCopy = useCallback(id => {
    const node = nodesRef.current.find(item => item.id === id)
    if (node === undefined || node.type === 'shot') { notify('镜头卡由脚本管理，不复制'); return }
    const nid = `${node.type}-${Math.random().toString(36).slice(2, 8)}`
    deletedNodesRef.current.delete(nid)
    applyNodes([...nodesRef.current, {
      ...node,
      id: nid,
      position: { x: node.position.x + 40, y: node.position.y + 40 },
      selected: false,
    }])
    persist()
  }, [applyNodes, deletedNodesRef, notify, persist])

  const onEdgesDelete = useCallback(edges => {
    for (const edge of Array.isArray(edges) ? edges : []) deletedEdgesRef.current.add(`${edge.source}->${edge.target}`)
    setTimeout(persist, 0)
  }, [persist])
  const onNodesDelete = useCallback(nodes => {
    for (const node of Array.isArray(nodes) ? nodes : []) deletedNodesRef.current.set(node.id, Date.now())
    setTimeout(persist, 0)
  }, [persist])
  // hover 工具条删节点：与 onNodesDelete 同走节点墓碑；相连边随节点移除（节点墓碑已覆盖 stripDeleted 的边过滤，无需边墓碑）。
  const deleteNodeById = useCallback(id => {
    const node = nodesRef.current.find(item => item.id === id)
    if (node === undefined) return
    if (node.type === 'shot') { notify('镜头卡由脚本管理，不在此删除'); return }
    deletedNodesRef.current.set(id, Date.now())
    applyNodes(nodesRef.current.filter(item => item.id !== id))
    applyEdges(edgesRef.current.filter(edge => edge.source !== id && edge.target !== id))
    persist()
  }, [applyEdges, applyNodes, notify, persist])
  // 边中点 × 删除：与 onEdgesDelete 同走边墓碑（按 from->to 记，id 带不带 seq 都能覆盖）。
  const deleteEdgeById = useCallback(edgeId => {
    const edge = edgesRef.current.find(item => item.id === edgeId)
    if (edge === undefined) return
    deletedEdgesRef.current.add(`${edge.source}->${edge.target}`)
    applyEdges(edgesRef.current.filter(item => item.id !== edgeId))
    persist()
  }, [applyEdges, persist])

  // C4 输出 chips 点击定位：画布中心平移到目标节点并选中（复用 selected 描边样式）；容器成员坐标换算回绝对位。
  const locateNode = useCallback(targetId => {
    const node = nodesRef.current.find(item => item.id === targetId)
    if (node === undefined) return
    const parent = typeof node.parentId === 'string' ? nodesRef.current.find(item => item.id === node.parentId) : undefined
    const width = node.measured?.width ?? node.width ?? 320
    const height = node.measured?.height ?? node.height ?? 120
    rf.setCenter(node.position.x + (parent?.position.x ?? 0) + width / 2, node.position.y + (parent?.position.y ?? 0) + height / 2, {
      zoom: rf.getZoom(),
      duration: 400,
    })
    applyNodes(nodesRef.current.map(item => ({ ...item, selected: item.id === targetId })))
  }, [applyNodes, rf])

  const onNodeDragStart = useCallback(() => { draggingRef.current = true }, [draggingRef])
  const onNodeDragStop = useCallback(() => { draggingRef.current = false; persist() }, [draggingRef, persist])

  const onMoveEnd = useCallback((_event, viewport) => {
    cameraRef.current = { x: viewport.x, y: viewport.y, zoom: viewport.zoom }
    persist()
  }, [persist])

  const onInstruction = useCallback((id, value) => {
    applyNodes(current => current.map(node => node.id === id
      ? { ...node, data: { ...node.data, instruction: value } }
      : node))
    const timers = timersRef.current
    clearTimeout(timers.get(id))
    timers.set(id, setTimeout(() => { timers.delete(id); persist() }, 300))
  }, [applyNodes, persist])

  const onInstructionFlush = useCallback(id => {
    const timers = timersRef.current
    const timer = timers.get(id)
    if (timer === undefined) return
    clearTimeout(timer)
    timers.delete(id)
    persist()
  }, [persist])

  // C1.4 边注（per-wire 本路要求）：编辑结果存 RF edge.data.note，随 persist/轮询链路照边走。
  const onWireNote = useCallback((edgeId, value) => {
    applyEdges(current => current.map(edge => (edge.id === edgeId ? { ...edge, data: { ...edge.data, note: value } } : edge)))
    const timers = timersRef.current
    clearTimeout(timers.get(edgeId))
    timers.set(edgeId, setTimeout(() => { timers.delete(edgeId); persist() }, 300))
  }, [applyEdges, persist])

  useEffect(() => () => {
    const timers = timersRef.current
    if (timers.size > 0) {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      persist()
    }
  }, [persist])

  // 项目切换：canvasDoc 换源后整体重置节点/相机/引导态。
  useEffect(() => {
    applyNodes(initial.nodes)
    applyEdges(initial.edges)
    cameraRef.current = initial.camera
    rawNodesRef.current = initial.rawNodes
    guideDismissedRef.current = initial.guideDismissed === true
    setGuideDismissed(initial.guideDismissed === true)
    rf.setViewport({ x: initial.camera.x, y: initial.camera.y, zoom: initial.camera.zoom })
  }, [applyNodes, applyEdges, initial, rf])

  const addAiNode = useCallback(() => {
    const rect = wrapperRef.current?.getBoundingClientRect()
    const center = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    const id = nextSimpleId(nodesRef.current, 'ai')
    deletedNodesRef.current.delete(id) // 显式重建：墓碑放行（否则同 id 会被当已删剔除）
    applyNodes([...nodesRef.current, {
      id,
      type: 'ai',
      position: rf.screenToFlowPosition(center),
      data: { instruction: '' },
    }])
    persist()
    setBindingAiId(id)
  }, [applyNodes, persist, rf])

    const [bindingAiId, setBindingAiId] = useState(null)
  const [promptPreview, setPromptPreview] = useState(null)
  const [skills, setSkills] = useState([])
  useEffect(() => {
    fetchSkills().then(body => setSkills(Array.isArray(body.skills) ? body.skills : [])).catch(() => {})
  }, [])
  const openBindPanel = useCallback(id => { bindingAiIdRef.current = id; setBindingAiId(id) }, [])
  const openSessionInWorkspace = useCallback(sessionId => {
    if (ctx?.uiWorkspace?.openSession === undefined) { notify('当前 DSH 版本不支持在会话中打开'); return }
    try {
      ctx.uiWorkspace.openSession(sessionId)
      switchToDialog?.()
    } catch { notify('在会话中打开失败') }
  }, [ctx, notify, switchToDialog])

  const listSessionsForPanel = useCallback(() => {
    const snapshot = ctx?.sessions?.list?.getSnapshot?.()
    const archived = new Set(ctx?.workspaces?.list?.getSnapshot?.()?.archivedSessionIds ?? [])
    return (snapshot?.ids ?? [])
      .map(sessionId => snapshot.byId[sessionId])
      .filter(row => row !== undefined && row.blank !== true && row.origin !== 'subagent' && !archived.has(row.id))
  }, [ctx])

  const initialSkillOf = useCallback(nodeId => {
    const node = nodesRef.current.find(item => item.id === nodeId)
    const conv = typeof node?.data?.conversation === 'string'
      ? (episode?.conversations ?? []).find(item => item.id === node.data.conversation)
      : null
    return typeof conv?.skill === 'string' ? conv.skill : ''
  }, [episode])

  // C5.3 右键「在会话中打开」：按节点绑定会话解析 sessionId（未绑定时给 episode 会话），再走既有打开。
  const openAiNodeSession = useCallback(nodeId => {
    const node = nodesRef.current.find(item => item.id === nodeId)
    const convId = typeof node?.data?.conversation === 'string' && node.data.conversation !== ''
      ? node.data.conversation
      : ''
    const conversation = convId !== '' ? (episodeRef.current?.conversations ?? []).find(item => item.id === convId) : null
    const sessionId = conversation?.sessionId ?? episodeRef.current?.session?.id ?? null
    if (sessionId === null) { notify('该 AI 卡未绑定会话'); return }
    openSessionInWorkspace(sessionId)
  }, [notify, openSessionInWorkspace])

  // Agent 预设（含权限/模型组合）：host 无会话级 RPC，唯一通道是 create 带 agentPreset。
  const [agentPresets, setAgentPresets] = useState([])
  useEffect(() => {
    if (!active) return
    let alive = true
    ctx['remote.agentPresets']?.list?.()?.then(result => {
      if (alive && result?.ok === true && Array.isArray(result.value?.presets)) setAgentPresets(result.value.presets)
    }).catch(() => {})
    return () => { alive = false }
  }, [active, ctx])

  const pickConversation = useCallback(async (mode, session, skill, presetId) => {
    const nodeId = bindingAiIdRef.current
    const node = nodesRef.current.find(item => item.id === nodeId)
    if (node === undefined) return { ok: false, error: 'AI 元素不存在' }
    if (mode === 'skip') return { ok: true }
    if (mode === 'current') {
      const current = currentSession(ctx)
      if (current === null) return { ok: false, error: '没有正在打开的会话' }
      session = { id: current.id, displayTitle: current.title }
    }
    let sessionId = session?.id
    let title = session?.displayTitle ?? session?.title ?? ''
    if (mode === 'create') {
      const preset = typeof presetId === 'string' && presetId.trim() !== '' ? { agentPreset: presetId.trim() } : {}
      try {
        sessionId = await ctx.sessions.create(cwd ? { cwd, ...preset } : { ...preset })
      } catch {
        return { ok: false, error: '新建会话失败：请确认宿主支持且已选工作目录' }
      }
      title = `Studio · ${episode?.title ?? '一期'}`
    }
    const existingConvId = typeof node.data?.conversation === 'string' && node.data.conversation !== '' ? node.data.conversation : null
    const convId = existingConvId ?? `conv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    try {
      const body = await postConversation({
        cwd: cwd ?? undefined,
        conversation: {
          id: convId,
          sessionId,
          title,
          role: '画面设计',
          skill: typeof skill === 'string' ? skill : '',
        },
      })
      if (episode !== null) {
        onEpisodeSync({ ...episode, conversations: body.conversations ?? [], rev: body.episodeRev })
      }
      applyNodes(current => current.map(item => (item.id === nodeId
        ? { ...item, data: { ...item.data, conversation: convId } }
        : item)))
      persist()
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error?.message ?? '会话绑定保存失败' }
    }
  }, [applyNodes, ctx, cwd, episode, onEpisodeSync, persist])

  const closeBindPanel = useCallback(() => { bindingAiIdRef.current = null; setBindingAiId(null) }, [])

  const addSimpleNode = useCallback(type => {
    const rect = wrapperRef.current?.getBoundingClientRect()
    const center = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    const id = nextSimpleId(nodesRef.current, type)
    deletedNodesRef.current.delete(id) // 显式重建：墓碑放行
    applyNodes([...nodesRef.current, {
      id,
      type,
      position: rf.screenToFlowPosition(center),
      data: { text: '' },
    }])
    persist()
  }, [applyNodes, persist, rf])

  const onNodeText = useCallback((id, value) => {
    applyNodes(current => current.map(node => node.id === id
      ? { ...node, data: { ...node.data, text: value } }
      : node))
    const timers = timersRef.current
    clearTimeout(timers.get(id))
    timers.set(id, setTimeout(() => { timers.delete(id); persist() }, 300))
  }, [applyNodes, persist])

  // A2 素材卡备注：与 onNodeText 同款防抖持久化，写 node.data.note（graph note 往返落 canvas.json）。
  const onAssetNote = useCallback((id, value) => {
    applyNodes(current => current.map(node => node.id === id
      ? { ...node, data: { ...node.data, note: value } }
      : node))
    const timers = timersRef.current
    clearTimeout(timers.get(id))
    timers.set(id, setTimeout(() => { timers.delete(id); persist() }, 300))
  }, [applyNodes, persist])

  // C5.3 右键复制：同类型新节点落旁（+48 偏移），容器内成员同容器；sticky/text 继承 text，
  // asset 继承 path+note，AI 卡只继承 instruction（会话绑定不随复制，共享会话区分在后置池）。
  const duplicateNode = useCallback(node => {
    if (node === undefined || node === null) return
    if (node.type === 'shot') { notify('镜头卡由脚本管理'); return }
    if (['sticky', 'text', 'asset', 'ai'].includes(node.type) === false) { notify('该类型节点不支持复制'); return }
    const id = nextSimpleId(nodesRef.current, node.type)
    deletedNodesRef.current.delete(id) // 显式重建：墓碑放行（复制走既有放行逻辑）
    const data = node.type === 'ai'
      ? { instruction: typeof node.data?.instruction === 'string' ? node.data.instruction : '' }
      : node.type === 'asset'
        ? {
          path: typeof node.data?.path === 'string' ? node.data.path : '',
          ...(typeof node.data?.note === 'string' && node.data.note !== '' ? { note: node.data.note } : {}),
        }
        : { text: typeof node.data?.text === 'string' ? node.data.text : '' }
    applyNodes([...nodesRef.current, {
      id,
      type: node.type,
      position: { x: node.position.x + 48, y: node.position.y + 48 },
      ...(typeof node.parentId === 'string' ? { parentId: node.parentId, extent: 'parent' } : {}),
      data,
    }])
    persist()
  }, [applyNodes, notify, persist])

  // 打包为容器：选中 ≥1 节点建 group（pad 28），成员换算相对坐标挂 parentId。
  const packContainer = useCallback(() => {
    const selected = nodesRef.current.filter(node => node.selected === true)
    if (selected.length === 0) return
    const bounds = getNodesBounds(selected)
    const pad = 28
    const groupId = nextSimpleId(nodesRef.current, 'group')
    const origin = { x: bounds.x - pad, y: bounds.y - pad }
    const updates = new Map(selected.map(node => [node.id, {
      ...node,
      parentId: groupId,
      extent: 'parent',
      position: { x: node.position.x - origin.x, y: node.position.y - origin.y },
      selected: false,
    }]))
    applyNodes([
      ...nodesRef.current.map(node => updates.get(node.id) ?? { ...node, selected: false }),
      {
        id: groupId,
        type: 'group',
        position: origin,
        data: { title: `容器 ${groupId.replace(/^group/, '')}`, members: selected.map(node => node.id) },
        style: { width: bounds.width + pad * 2, height: bounds.height + pad * 2 },
      },
    ])
    persist()
  }, [applyNodes, persist])

  // 解散容器：选中组展开，成员换算回绝对坐标。
  const dissolveContainer = useCallback(() => {
    const groups = nodesRef.current.filter(node => node.type === 'group' && node.selected === true)
    if (groups.length === 0) return
    const origins = new Map(groups.map(group => [group.id, group.position]))
    const groupIds = new Set(groups.map(group => group.id))
    applyNodes(current => current
      .filter(node => !groupIds.has(node.id))
      .map(node => {
        const origin = origins.get(node.parentId)
        if (origin === undefined) return node
        return {
          ...node,
          parentId: undefined,
          extent: undefined,
          position: { x: node.position.x + origin.x, y: node.position.y + origin.y },
          selected: false,
        }
      }))
    persist()
  }, [applyNodes, persist])

  const addAssetNode = useCallback(async () => {
    try {
      const picked = await pickAsset()
      if (picked?.ok === false && picked?.error !== undefined) { notify(picked.error); return }
      if (picked?.ok !== true || typeof picked.path !== 'string' || picked.path === '') return
      // A1 归档导入：复制进项目 01_素材/外部导入/，节点存项目内绝对路径（relPathUnder 即通，
      // 预览/AI 读取全链可达）；导入失败回退现状（存原绝对路径+提示）。
      let assetPath = picked.path
      try {
        const imported = await postImportAsset({ cwd: cwd ?? undefined, path: picked.path })
        if (imported?.ok === true && typeof imported.abs === 'string' && imported.abs !== '') {
          assetPath = imported.abs
          notify('素材已归档进项目')
        }
      } catch {
        notify('外部素材，预览不可用')
      }
      const rect = wrapperRef.current?.getBoundingClientRect()
      const center = rect
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
        : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
      applyNodes([...nodesRef.current, {
        id: nextSimpleId(nodesRef.current, 'asset'),
        type: 'asset',
        position: rf.screenToFlowPosition(center),
        data: { path: assetPath },
      }])
      persist()
    } catch (error) {
      notify(error?.message ?? '素材选择失败')
    }
  }, [applyNodes, cwd, notify, persist, rf])

  // 双击画布空白加便利贴（xyflow v13 无 onPaneDoubleClick，用 pane 目标过滤 dblclick）。
  useEffect(() => {
    const wrapper = wrapperRef.current
    if (wrapper === null) return undefined
    const onDblClick = event => {
      if (!(event.target instanceof Element) || !event.target.classList.contains('react-flow__pane')) return
      applyNodes([...nodesRef.current, {
        id: nextSimpleId(nodesRef.current, 'sticky'),
        type: 'sticky',
        position: rf.screenToFlowPosition({ x: event.clientX, y: event.clientY }),
        data: { text: '' },
      }])
      persist()
    }
    wrapper.addEventListener('dblclick', onDblClick)
    return () => wrapper.removeEventListener('dblclick', onDblClick)
  }, [applyNodes, persist, rf])

  const rows = episode?.script?.rows ?? []
  const generateShots = useCallback(() => {
    generatedRef.current = true
    applyNodes(rows.map((row, index) => ({
      id: row.no,
      type: 'shot',
      position: { x: index * 380, y: 120 },
      data: { rxx: row.no },
    })))
    persist()
  }, [applyNodes, persist, rows])

  const showGuide = !generatedRef.current && rows.length > 0 && nodes.length === 0


  const commitAnnotations = useCallback(async mutate => {
    if (episode === null) { notify('episode 还没加载好，稍后再试'); return }
    try {
      const next = await putAnnotations(episode.rev, mutate([...(episode.annotations ?? [])]), cwd)
      onEpisodeSync(next)
    } catch (error) {
      if (error?.conflict === true) {
        try { onEpisodeSync(await fetchEpisode(cwd ?? undefined)) } catch { /* 轮询会兜底重取 */ }
        notify('刚才有人改了，请重试')
      } else {
        notify(`批注保存失败：${error?.message ?? error}`)
      }
    }
  }, [cwd, episode, notify, onEpisodeSync])

  const submitAnnotation = useCallback(annotation => {
    commitAnnotations(list => [...list, annotation])
  }, [commitAnnotations])

  const resolveAnnotation = useCallback(id => {
    commitAnnotations(list => list.map(item => (item.id === id ? { ...item, resolved: true } : item)))
  }, [commitAnnotations])

  // C2 本轮口径：画布发起的 prompt 在发送瞬间记录时刻（按实际目标会话记，含回退目标），
  // 抽屉按 time >= 该时刻切「本轮」；页面刷新后无记录，回退最后一个 turn。
  const lastCanvasPromptAt = useCallback(sessionId => lastCanvasPromptAtRef.current.get(sessionId) ?? null, [])
  const sendViaBridge = useCallback((text, boundSessionId) => {
    const target = sessionTarget(ctx, boundSessionId)
    if (target !== null) lastCanvasPromptAtRef.current.set(target.id, Date.now())
    return sendPrompt(ctx, text, {
      boundSessionId,
      onFallback: () => notify('发送到当前会话（原绑定已失效，建议重新绑定）'),
    }).catch(error => { notify(error?.message ?? '发送失败'); throw error })
  }, [ctx, lastCanvasPromptAt, notify])

  // 发送前弹预览浮层：可编辑，发送按编辑后的文本；取消/失败让按钮态复位。
  // overview（C1 输入全貌）非空时浮层走双栏可视化：左=指令/技能/连线清单，右=每路连线一张卡；发送仍走 buildAiNodePrompt 产物。
  const openPromptPreview = useCallback(({ text, send, overview = null }) => new Promise((resolve, reject) => {
    setPromptPreview({
      text,
      overview,
      onSend: async finalText => {
        try {
          await send(finalText)
          resolve(true)
          setPromptPreview(null)
        } catch (error) {
          reject(error)
          throw error
        }
      },
      onCancel: () => { reject(new Error('已取消')); setPromptPreview(null) },
    })
  }), [])

  const dismissCanvasGuide = useCallback(() => {
    guideDismissedRef.current = true
    setGuideDismissed(true)
    persist()
  }, [persist])
  const importScript = useCallback(async () => {
    try {
      const picked = await pickFile()
      if (picked?.ok === false && picked?.error !== undefined) { notify(picked.error); return }
      if (picked?.ok !== true || typeof picked.path !== 'string' || picked.path === '') return
      const body = await postImportScript({ cwd: cwd ?? undefined, mdPath: picked.path })
      onEpisodeSync(body.episode)
      onImported?.(body.episode)
      notify(`已导入 ${(body.episode?.script?.rows ?? []).length} 个镜头`)
    } catch (error) {
      notify(error?.message ?? '导入失败')
    }
  }, [cwd, notify, onEpisodeSync, onImported])

  const sendCardToAi = useCallback(rxx => {
    if (episode === null) return Promise.reject(new Error('episode 还没加载好'))
    const row = rows.find(item => item.no === rxx)
    const promptText = buildCardPrompt({
      episode,
      row,
      card: episode.cards?.[rxx] ?? null,
      annotations: pendingAnnotationsOf(episode, rxx),
      projectCwd: cwd,
    })
    return openPromptPreview({ text: promptText, send: finalText => sendViaBridge(finalText, episode?.session?.id) })
  }, [cwd, episode, openPromptPreview, rows, sendViaBridge])

  const processAiNode = useCallback(async id => {
    if (episode === null) throw new Error('episode 还没加载好')
    const node = nodesRef.current.find(item => item.id === id)
    const instruction = (node?.data?.instruction ?? '').trim()
    const incoming = edgesRef.current.filter(edge => edge.target === id)
    if (node === undefined || (instruction === '' && incoming.length === 0)) {
      const reason = '先写一句要求，或从上游连入至少一条素材'
      notify(`还不能处理：${reason}`)
      throw new Error(reason)
    }
    // 文本素材全文内联要走 /studio/api/file（3s 超时回退路径行），收集为 async。
    const { perInput, promptMaterials, skipped } = await collectAiMaterials({ id, nodes: nodesRef.current, edges: edgesRef.current, episode, cwd })
    if (promptMaterials.length === 0 && instruction === '') {
      notify('还不能处理：上游没有可用素材，请补一句要求')
      throw new Error('上游没有可用素材')
    }
    const conversation = typeof node.data?.conversation === 'string'
      ? (episode.conversations ?? []).find(item => item.id === node.data.conversation) ?? null
      : null
    const boundSessionId = conversation?.sessionId ?? episode?.session?.id
    const skillHint = conversation?.skill ? skills.find(item => item.id === conversation.skill)?.hint ?? '' : null
    const skillArg = conversation?.skill ? { id: conversation.skill, hint: skillHint } : null
    const stageMode = episode?.stages?.cards === 'active' || episode?.stages?.script === 'active' ? 'script' : 'research'
    // C1.4 结构化组装：每路输入块带「本路要求」（实时读边上的 note，重组时取最新编辑）。
    const noteOfEdge = edgeId => {
      const edge = edgesRef.current.find(item => item.id === edgeId)
      return typeof edge?.data?.note === 'string' ? edge.data.note : ''
    }
    const toWires = () => perInput.map(entry => ({
      kind: entry.kind,
      title: entry.title,
      body: entry.body,
      note: noteOfEdge(entry.edgeId),
    }))
    const artifactList = Array.isArray(episode.artifacts) ? episode.artifacts : []
    const promptText = buildAiNodePrompt({
      instruction,
      materials: promptMaterials,
      wires: toWires(),
      skipped,
      projectCwd: cwd,
      skill: skillArg,
      stageMode,
      sourceNodeId: id,
      artifacts: artifactList,
    })
    // 输入全貌浮层里改指令：仍经 buildAiNodePrompt 重组（素材不变），发送内容始终是组装产物。
    const rebuild = nextInstruction => buildAiNodePrompt({
      instruction: nextInstruction,
      materials: promptMaterials,
      wires: toWires(),
      skipped,
      projectCwd: cwd,
      skill: skillArg,
      stageMode,
      sourceNodeId: id,
      artifacts: artifactList,
    })
    // 发起处理前登记来源元素（fire-and-forget）：host 记 sessionId->nodeId，AI 产物回写时自动连线兜底。
    postLastSource({ cwd, sessionId: boundSessionId, nodeId: id })
    return openPromptPreview({
      text: promptText,
      overview: {
        instruction,
        skillLabel: conversation?.skill ?? '',
        // perInput 附带当前边注初值：浮层「本路要求」编辑框以此为初始显示
        perInput: perInput.map(entry => ({ ...entry, note: noteOfEdge(entry.edgeId) })),
        rebuild,
      },
      send: async finalText => {
        await sendViaBridge(finalText, boundSessionId)
        if (conversation !== null) touchConversation({ cwd: cwd ?? undefined, id: conversation.id }).catch(() => {})
      },
    })
  }, [cwd, episode, notify, openPromptPreview, sendViaBridge, skills])

  const aiInputs = useMemo(() => {
    const counts = {}
    for (const edge of edges) counts[edge.target] = (counts[edge.target] ?? 0) + 1
    return counts
  }, [edges])

  // C4 hub 输出翼：每个 AI 卡连出的 artifact/group 目标（去重，带展示标题），卡头计数与输出 chips 共用。
  const aiOutputs = useMemo(() => {
    const outs = {}
    const byId = new Map(nodes.map(node => [node.id, node]))
    for (const edge of edges) {
      const target = byId.get(edge.target)
      if (target?.type !== 'artifact' && target?.type !== 'group') continue
      const list = outs[edge.source] ?? (outs[edge.source] = [])
      if (list.some(item => item.id === target.id)) continue
      const fallback = target.type === 'group' ? '容器' : '产物'
      const title = typeof target.data?.title === 'string' && target.data.title !== '' ? target.data.title : fallback
      list.push({ id: target.id, title })
    }
    return outs
  }, [edges, nodes])

  const annoCounts = useMemo(() => {
    const counts = {}
    for (const item of episode?.annotations ?? []) {
      if (item.resolved === true) continue
      const perRxx = counts[item.rxx] ?? (counts[item.rxx] = {})
      perRxx[item.kind] = (perRxx[item.kind] ?? 0) + 1
    }
    return counts
  }, [episode?.annotations])

  const selectedCount = useMemo(() => nodes.reduce((sum, node) => sum + (node.selected === true ? 1 : 0), 0), [nodes])
  const hasSelectedGroup = useMemo(() => nodes.some(node => node.selected === true && node.type === 'group'), [nodes])

  const contextValue = useMemo(() => ({
    rowsByNo: Object.fromEntries(rows.map(row => [row.no, row])),
    cards: episode?.cards ?? {},
    annotations: episode?.annotations ?? [],
    conversations: episode?.conversations ?? [],
    // C9 谱系：产物卡徽章按 derivedFrom 计链长的数据源
    artifacts: Array.isArray(episode?.artifacts) ? episode.artifacts : [],
    cwd,
    onInstruction,
    onInstructionFlush,
    onNodeText,
    onAssetNote,
    onWireNote,
    ctx,
    openBindPanel,
    openSessionInWorkspace,
    pollTick,
    lastCanvasPromptAt,
    annoCounts,
    aiInputs,
    aiOutputs,
    submitAnnotation,
    resolveAnnotation,
    sendCardToAi,
    processAiNode,
    deleteNodeById,
    deleteEdgeById,
    addNodeCopy,
    locateNode,
    notify,
  }), [rows, episode?.cards, episode?.annotations, episode?.artifacts, onInstruction, onInstructionFlush, onNodeText, onAssetNote, onWireNote, ctx, annoCounts, aiInputs, aiOutputs, submitAnnotation, resolveAnnotation, sendCardToAi, processAiNode, deleteNodeById, deleteEdgeById, locateNode, notify, openBindPanel, openSessionInWorkspace, pollTick, lastCanvasPromptAt])

  return (
    <div className="canvas-wrap" ref={wrapperRef}>
      <CanvasContext.Provider value={contextValue}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={STUDIO_EDGE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onBeforeDelete={onBeforeDelete}
          onEdgesDelete={onEdgesDelete}
          onNodesDelete={onNodesDelete}
          onNodeDragStart={onNodeDragStart}
          onNodeDragStop={onNodeDragStop}
          onNodeContextMenu={onNodeContextMenu}
          onMoveEnd={onMoveEnd}
          defaultViewport={initial.camera}
          // 追加5 框选：左键拖=框选（部分包含即选中），中键/右键拖平移让位
          selectionOnDrag
          panOnDrag={[1, 2]}
          selectionMode={SelectionMode.Partial}
          connectionMode={ConnectionMode.Loose}
          defaultEdgeOptions={{ style: { stroke: '#5b8dff', strokeWidth: 2 } }}
          deleteKeyCode={['Backspace', 'Delete']}
          minZoom={0.15}
          maxZoom={2.5}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.6} color="#26272c" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </CanvasContext.Provider>
      <div className="canvas-toolbar">
        <button type="button" onClick={addAiNode}>+ AI 处理器</button>
        <button type="button" onClick={() => addSimpleNode('sticky')}>+ 便利贴</button>
        <button type="button" onClick={() => addSimpleNode('text')}>+ 文本</button>
        <button type="button" onClick={addAssetNode}>+ 素材</button>
        {/* 导入逐字稿：任意阶段可用(底稿/换稿都合理);脚本卡定稿态由工具侧拦截 */}
        <button type="button" onClick={importScript}>导入逐字稿</button>
        <button type="button" disabled={selectedCount === 0} onClick={packContainer}>打包为容器</button>
        {hasSelectedGroup ? <button type="button" onClick={dissolveContainer}>解散容器</button> : null}
        <span className="canvas-hint" title="+ AI 处理器 / + 便利贴 / + 文本 · 双击空白加便利贴 · 拖框选元素 · 中键拖平移 · 拖端口连线 · 滚轮缩放 · Esc 返回对话">+ AI 处理器 / + 便利贴 / + 文本 · 双击空白加便利贴 · 拖框选元素 · 中键拖平移 · 拖端口连线 · 滚轮缩放 · Esc 返回对话</span>
      </div>
      {bindingAiId !== null ? (
        <ConversationBindPanel
          currentSessionInfo={currentSession(ctx)}
          sessions={listSessionsForPanel()}
          skills={skills}
          presets={agentPresets}
          initialSkill={initialSkillOf(bindingAiId)}
          projectCwd={cwd}
          onPick={pickConversation}
          onClose={closeBindPanel}
        />
      ) : null}
      {promptPreview !== null ? (
        <PromptPreviewPanel initialText={promptPreview.text} overview={promptPreview.overview} onSend={promptPreview.onSend} onCancel={promptPreview.onCancel} />
      ) : null}
      {nodeMenu !== null ? (
        <NodeContextMenu
          x={nodeMenu.x}
          y={nodeMenu.y}
          node={nodes.find(item => item.id === nodeMenu.nodeId) ?? null}
          onClose={closeNodeMenu}
          onDelete={deleteNodeById}
          onDuplicate={duplicateNode}
          onBind={openBindPanel}
          onOpenSession={openAiNodeSession}
        />
      ) : null}
      {!guideDismissed && (episode?.stages?.research === 'active' || episode?.stages?.outline === 'active') ? (
        <div className="canvas-guide script-guide">
          <p className="script-guide-title">先自由使用画布</p>
          <p className="script-guide-desc">调研/大纲阶段：便利贴/文本随便铺；已有成稿可导入逐字稿直接进脚本阶段</p>
          <div className="script-guide-actions">
            <button type="button" onClick={importScript}>导入逐字稿</button>
            <button type="button" className="ghost" onClick={dismissCanvasGuide}>知道了</button>
          </div>
        </div>
      ) : null}
      {!guideDismissed && episode?.stages?.script === 'active' && rows.length === 0 ? (
        <div className="canvas-guide script-guide">
          <p className="script-guide-title">此期还没有逐字稿</p>
          <div className="script-guide-actions">
            <button type="button" onClick={importScript}>导入逐字稿</button>
            <button type="button" className="ghost" onClick={dismissCanvasGuide}>先用画布</button>
          </div>
        </div>
      ) : null}
      {showGuide ? (
        <div className="canvas-guide">
          <button type="button" onClick={generateShots}>从逐字稿生成 Rxx 镜头卡</button>
          <p>{rows.length} 个镜头 · 横向自动排布 · 生成后写入 canvas.json</p>
        </div>
      ) : null}
      {saveError !== null ? <div className="canvas-save-error">画布保存失败：{saveError}</div> : null}
      {toast !== null ? <div className="canvas-toast">{toast}</div> : null}
    </div>
  )
}

export function CanvasStage(props) {
  return (
    <ReactFlowProvider>
      <CanvasStageInner {...props} />
    </ReactFlowProvider>
  )
}
