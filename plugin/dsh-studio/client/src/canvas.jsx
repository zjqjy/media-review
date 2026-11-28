import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background, BackgroundVariant, ConnectionMode, Controls, ReactFlow, ReactFlowProvider,
  addEdge, getNodesBounds, useReactFlow,
} from '@xyflow/react'
import { CanvasContext } from './context.js'
import { deriveFlow, flowToCanvas, mergeCanvas, selectDeletable } from './graph.js'
import { AiNode, AssetNode, ArtifactNode, DeliverableNode, GroupNode, ShotNode, StickyNode, TextNode, UnknownNode } from './nodes.jsx'
import { ConversationBindPanel } from './bind-conversation.jsx'
import { PromptPreviewPanel } from './prompt-preview.jsx'
import { fetchCanvas, fetchEpisode, fetchSkills, pickAsset, pickFile, postConversation, postImportScript, putAnnotations, putCanvas, touchConversation } from './api.js'
import { buildAiNodePrompt, buildCardPrompt, collectAiMaterials, currentSession, pendingAnnotationsOf, sendPrompt } from './bridge.js'

const NODE_TYPES = {
  shot: ShotNode, ai: AiNode, deliverable: DeliverableNode, unknown: UnknownNode,
  sticky: StickyNode, text: TextNode, asset: AssetNode, artifact: ArtifactNode, group: GroupNode,
}
let edgeSeq = 0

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
  const [nodes, setNodes] = useState(initial.nodes)
  const [edges, setEdges] = useState(initial.edges)
  const [saveError, setSaveError] = useState(null)
  const nodesRef = useRef(nodes)
  const edgesRef = useRef(edges)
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
    putCanvas(doc, cwd)
      .then(() => setSaveError(null))
      .catch(error => setSaveError(error instanceof Error ? error.message : String(error)))
  }, [cwd])

  // 2s canvas 轮询：host 增量合并到屏（工具产物落屏）；拖拽/输入中跳过；选区保留。
  useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(async () => {
      const element = document.activeElement
      if (element instanceof HTMLElement && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA')) return
      if (draggingRef.current) return
      try {
        const remote = await fetchCanvas(cwd ?? undefined)
        const localDoc = flowToCanvas(nodesRef.current, edgesRef.current, cameraRef.current, rawNodesRef.current)
        if (guideDismissedRef.current === true) localDoc.guideDismissed = true
        const derived = deriveFlow(mergeCanvas(localDoc, remote))
        const selectedIds = new Set(nodesRef.current.filter(node => node.selected === true).map(node => node.id))
        applyNodes(derived.nodes.map(node => (selectedIds.has(node.id) ? { ...node, selected: true } : node)))
        applyEdges(derived.edges)
        rawNodesRef.current = derived.rawNodes
        guideDismissedRef.current = derived.guideDismissed
        setGuideDismissed(derived.guideDismissed)
      } catch { /* 网络抖动忽略 */ }
    }, 2000)
    return () => clearInterval(timer)
  }, [active, applyEdges, applyNodes, cwd])

  // v13 回调传入 Changeset 批次，applyTo 返回下一帧数组。
  const onNodesChange = useCallback(changeset => applyNodes(changeset.applyTo(nodesRef.current)), [applyNodes])
  const onEdgesChange = useCallback(changeset => applyEdges(changeset.applyTo(edgesRef.current)), [applyEdges])

  const onConnect = useCallback(params => {
    const next = addEdge({ ...params, id: `e:${params.source}->${params.target}:${edgeSeq++}` }, edgesRef.current)
    applyEdges(next)
    persist()
  }, [applyEdges, persist])

  // 便利贴/文本/素材/AI 可删（AI 删除不动 conversations，会话可能被共享），镜头组/成品段挡回。
  const onBeforeDelete = useCallback(async ({ nodes, edges }) => ({
    nodes: selectDeletable(nodes),
    edges,
  }), [])
  const onEdgesDelete = useCallback(() => { setTimeout(persist, 0) }, [persist])
  const onNodesDelete = useCallback(() => { setTimeout(persist, 0) }, [persist])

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
    applyNodes([...nodesRef.current, {
      id,
      type: 'ai',
      position: rf.screenToFlowPosition(center),
      data: { instruction: '' },
    }])
    persist()
    setBindingAiId(id)
  }, [applyNodes, persist, rf])

  const [toast, setToast] = useState(null)
  const [bindingAiId, setBindingAiId] = useState(null)
  const [promptPreview, setPromptPreview] = useState(null)
  const bindingAiIdRef = useRef(null)
  const toastTimer = useRef(null)
  const notify = useCallback(message => {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2000)
  }, [])
  useEffect(() => () => clearTimeout(toastTimer.current), [])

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
      .filter(row => row !== undefined && row.blank !== true && !archived.has(row.id))
  }, [ctx])

  const initialSkillOf = useCallback(nodeId => {
    const node = nodesRef.current.find(item => item.id === nodeId)
    const conv = typeof node?.data?.conversation === 'string'
      ? (episode?.conversations ?? []).find(item => item.id === node.data.conversation)
      : null
    return typeof conv?.skill === 'string' ? conv.skill : ''
  }, [episode])

  const pickConversation = useCallback(async (mode, session, skill) => {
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
      try {
        sessionId = await ctx.sessions.create(cwd ? { cwd } : {})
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
    applyNodes([...nodesRef.current, {
      id: nextSimpleId(nodesRef.current, type),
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
      const rect = wrapperRef.current?.getBoundingClientRect()
      const center = rect
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
        : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
      applyNodes([...nodesRef.current, {
        id: nextSimpleId(nodesRef.current, 'asset'),
        type: 'asset',
        position: rf.screenToFlowPosition(center),
        data: { path: picked.path },
      }])
      persist()
    } catch (error) {
      notify(error?.message ?? '素材选择失败')
    }
  }, [applyNodes, notify, persist, rf])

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

  const sendViaBridge = useCallback((text, boundSessionId) => sendPrompt(ctx, text, {
    boundSessionId,
    onFallback: () => notify('发送到当前会话（原绑定已失效，建议重新绑定）'),
  }).catch(error => { notify(error?.message ?? '发送失败'); throw error }), [ctx, notify])

  // 发送前弹预览浮层：可编辑，发送按编辑后的文本；取消/失败让按钮态复位。
  const openPromptPreview = useCallback(({ text, send }) => new Promise((resolve, reject) => {
    setPromptPreview({
      text,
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

  const processAiNode = useCallback(id => {
    if (episode === null) return Promise.reject(new Error('episode 还没加载好'))
    const node = nodesRef.current.find(item => item.id === id)
    const instruction = (node?.data?.instruction ?? '').trim()
    const incoming = edgesRef.current.filter(edge => edge.target === id)
    if (node === undefined || instruction === '' || incoming.length === 0) {
      const reason = instruction === '' ? '先写一句要求' : '先从上游连入至少一条素材'
      notify(`还不能处理：${reason}`)
      return Promise.reject(new Error(reason))
    }
    const { materials, skipped } = collectAiMaterials({ id, nodes: nodesRef.current, edges: edgesRef.current, episode })
    if (materials.length === 0) {
      notify('还不能处理：上游没有可用素材')
      return Promise.reject(new Error('上游没有可用素材'))
    }
    const conversation = typeof node.data?.conversation === 'string'
      ? (episode.conversations ?? []).find(item => item.id === node.data.conversation) ?? null
      : null
    const boundSessionId = conversation?.sessionId ?? episode?.session?.id
    const skillHint = conversation?.skill ? skills.find(item => item.id === conversation.skill)?.hint ?? '' : null
    const promptText = buildAiNodePrompt({
      instruction,
      materials,
      skipped,
      projectCwd: cwd,
      skill: conversation?.skill ? { id: conversation.skill, hint: skillHint } : null,
    })
    return openPromptPreview({
      text: promptText,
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
    cwd,
    onInstruction,
    onInstructionFlush,
    onNodeText,
    ctx,
    openBindPanel,
    openSessionInWorkspace,
    annoCounts,
    aiInputs,
    submitAnnotation,
    resolveAnnotation,
    sendCardToAi,
    processAiNode,
    notify,
  }), [rows, episode?.cards, episode?.annotations, onInstruction, onInstructionFlush, onNodeText, ctx, annoCounts, aiInputs, submitAnnotation, resolveAnnotation, sendCardToAi, processAiNode, notify, openBindPanel, openSessionInWorkspace])

  return (
    <div className="canvas-wrap" ref={wrapperRef}>
      <CanvasContext.Provider value={contextValue}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onBeforeDelete={onBeforeDelete}
          onEdgesDelete={onEdgesDelete}
          onNodesDelete={onNodesDelete}
          onNodeDragStart={onNodeDragStart}
          onNodeDragStop={onNodeDragStop}
          onMoveEnd={onMoveEnd}
          defaultViewport={initial.camera}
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
        {episode?.stages?.script === 'active' ? <button type="button" onClick={importScript}>导入逐字稿</button> : null}
        <button type="button" disabled={selectedCount === 0} onClick={packContainer}>打包为容器</button>
        {hasSelectedGroup ? <button type="button" onClick={dissolveContainer}>解散容器</button> : null}
        <span className="canvas-hint">+ AI 处理器 / + 便利贴 / + 文本 · 双击空白加便利贴 · 拖端口连线 · 滚轮缩放 · Esc 返回对话</span>
      </div>
      {bindingAiId !== null ? (
        <ConversationBindPanel
          currentSessionInfo={currentSession(ctx)}
          sessions={listSessionsForPanel()}
          skills={skills}
          initialSkill={initialSkillOf(bindingAiId)}
          onPick={pickConversation}
          onClose={closeBindPanel}
        />
      ) : null}
      {promptPreview !== null ? (
        <PromptPreviewPanel initialText={promptPreview.text} onSend={promptPreview.onSend} onCancel={promptPreview.onCancel} />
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
