import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background, BackgroundVariant, ConnectionMode, Controls, ReactFlow, ReactFlowProvider,
  addEdge, useReactFlow,
} from '@xyflow/react'
import { CanvasContext } from './context.js'
import { deriveFlow, flowToCanvas } from './graph.js'
import { AiNode, DeliverableNode, ShotNode, UnknownNode } from './nodes.jsx'
import { putCanvas } from './api.js'

const NODE_TYPES = { shot: ShotNode, ai: AiNode, deliverable: DeliverableNode, unknown: UnknownNode }
let edgeSeq = 0

function CanvasStageInner({ episode, canvasDoc, draggingRef }) {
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

  const persist = useCallback(() => {
    putCanvas(flowToCanvas(nodesRef.current, edgesRef.current, cameraRef.current, rawNodesRef.current))
      .then(() => setSaveError(null))
      .catch(error => setSaveError(error instanceof Error ? error.message : String(error)))
  }, [])

  // v13 回调传入 Changeset 批次，applyTo 返回下一帧数组。
  const onNodesChange = useCallback(changeset => applyNodes(changeset.applyTo(nodesRef.current)), [applyNodes])
  const onEdgesChange = useCallback(changeset => applyEdges(changeset.applyTo(edgesRef.current)), [applyEdges])

  const onConnect = useCallback(params => {
    const next = addEdge({ ...params, id: `e:${params.source}->${params.target}:${edgeSeq++}` }, edgesRef.current)
    applyEdges(next)
    persist()
  }, [applyEdges, persist])

  // M3 只放行连线删除；节点删除挡回，防误删镜头组。
  const onBeforeDelete = useCallback(async ({ edges: selected }) => ({ nodes: [], edges: selected }), [])
  const onEdgesDelete = useCallback(() => { setTimeout(persist, 0) }, [persist])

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

  const addAiNode = useCallback(() => {
    const rect = wrapperRef.current?.getBoundingClientRect()
    const center = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    let max = 0
    for (const node of nodesRef.current) {
      const match = /^ai(\d+)$/.exec(node.id)
      if (match !== null) max = Math.max(max, Number(match[1]))
    }
    applyNodes([...nodesRef.current, {
      id: `ai${max + 1}`,
      type: 'ai',
      position: rf.screenToFlowPosition(center),
      data: { instruction: '' },
    }])
    persist()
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

  const contextValue = useMemo(() => ({
    rowsByNo: Object.fromEntries(rows.map(row => [row.no, row])),
    cards: episode?.cards ?? {},
    onInstruction,
    onInstructionFlush,
  }), [rows, episode?.cards, onInstruction, onInstructionFlush])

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
        <span className="canvas-hint">拖拽端口连线 · 选中连线按 Delete 删除 · 滚轮缩放 · Esc 返回对话</span>
      </div>
      {showGuide ? (
        <div className="canvas-guide">
          <button type="button" onClick={generateShots}>从逐字稿生成 Rxx 镜头卡</button>
          <p>{rows.length} 个镜头 · 横向自动排布 · 生成后写入 canvas.json</p>
        </div>
      ) : null}
      {saveError !== null ? <div className="canvas-save-error">画布保存失败：{saveError}</div> : null}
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
