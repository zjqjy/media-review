import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background, BackgroundVariant, ConnectionMode, Controls, ReactFlow, ReactFlowProvider,
  BaseEdge, EdgeLabelRenderer, SelectionMode, addEdge, getBezierPath, getNodesBounds, useReactFlow,
} from '@xyflow/react'
import { CanvasContext } from './context.js'
import { createPollClock } from './poll-clock.js'
import {
  hangBackSourceOf, deriveFlow, flowToCanvas, lineageEdgeKeysToDrop, mergeCanvas, planNodeRightOf, DELETABLE_TYPES,
  dirtyAiIdsOf, canvasDiffOf, artifactAuthorIdsOf, annotationChangedNodeIds, edgeZoneOf,
} from './graph.js'
import { NODE_COMPONENTS } from './nodes.jsx'
import { PackBindingPanel, PackCardsPage } from './pack-binding.jsx'
import { ConversationBindPanel } from './bind-conversation.jsx'
import { CapabilityPalette } from './palette.jsx'
import { PromptPreviewPanel } from './prompt-preview.jsx'
import { StudioContextMenu } from './context-menu.jsx'
import { StudioDiffModal, StudioInsertShotDialog, StudioPickerModal, StudioRenameDialog } from './menu-dialogs.jsx'
import { buildMenu } from './menu-registry.js'
import { StageViewPanel } from './stage-view.jsx'
import { fetchAnnotations, fetchCanvas, fetchDiffArtifacts, fetchEmSummary, fetchKbRecent, fetchLastSource, fetchSkills, pickAnyFile, pickAsset, pickDirectory, pickFile, postAnnotation, postConversation, postImportAsset, postImportScript, postLastSource, postOpenPath, postOrganizeAsset, postPromoteArtifact, postRollbackArtifact, postScriptOp, postUpload, putAnnotations, putCanvas, touchConversation } from './api.js'
import { buildAiNodePrompt, buildCardPrompt, collectAiMaterials, currentSession, mergeWireNote, pendingAnnotationsOf, readConversation, sendPrompt, sessionTarget, thisRoundMessages, TYPE_TO_KIND } from './bridge.js'
import { CANVAS_INTERACTION, SHORTCUT_ROWS } from './canvas_keys.js'
// S17-D 绑定包剧本解析（playbook 注入数据源；纯层 client 可 import）
import { boundPlaybookOf } from '../../lib/pack_stages.js'
// S17-F 主题切换菜单（R0-9 手动档入口）
import { ThemeMenu } from './theme-menu.jsx'
import { CLIPBOARD_MIME, COPYABLE_TYPES, loadClipboard, payloadForProject, pastePlacement, readClipboardPayload, saveClipboard, serializeCopy } from './clipboard.js'
import { checkForUpdate } from './update-check.js'
import { activeStageKeyOf, stagePackOf } from '../../lib/stage_packs.js'
// S16-C kb 感知落卡：纯规划器（origin 命中 em_project 才落 + 幂等/噪音过滤）与节奏常量都在纯层，
// node --test 可测；canvas 只照单落卡。
import { KB_CHECK_INTERVAL_MS, KB_RESCAN_WINDOW_MS, planKbLandings } from '../../lib/kb_cards.js'

// S16-A 卡种组件表收进 nodes.jsx 的 NODE_COMPONENTS（与 node-registry.js 数据层配对的视图层）
const NODE_TYPES = NODE_COMPONENTS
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

// N3 快捷键说明浮层：键位表数据源=canvas_keys.js（与画布配置同源，不会各说各话）。
// 点外/Esc 关闭（Esc preventDefault 同 useDismiss 惯例，避免连击 app 层「Esc 返回对话」；
// 点工具条开合按钮本身不重复关闭——toggle 由按钮 onClick 负责）。
function CanvasShortcutsPanel({ onClose }) {
  const boxRef = useRef(null)
  useEffect(() => {
    const onDown = event => {
      if (boxRef.current !== null && boxRef.current.contains(event.target)) return
      if (event.target instanceof Element && event.target.closest('.canvas-keymap-toggle')) return
      onClose()
    }
    const onKey = event => {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); onClose() }
    }
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  return (
    <div className="canvas-shortcuts" ref={boxRef}>
      <div className="canvas-shortcuts-title">画布键位</div>
      {SHORTCUT_ROWS.map(row => (
        <div key={row.keys} className="canvas-shortcut-row">
          <kbd>{row.keys}</kbd>
          <span>{row.action}</span>
        </div>
      ))}
    </div>
  )
}

function CanvasStageInner({ episode, canvasDoc, draggingRef, ctx, cwd, onEpisodeSync, onImported, switchToDialog, active, binding = null, bindingBusy = false, onBindPack, onUnbindPack, packs = [], reloadPacks = null, elementKinds = null, stagePackEnabled = false, activeStageKey = '' }) {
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

  // ── S15-B 更新自检浮条：私有源 latest 对比本机版本，有新版浮条引导到插件面板（缓存 1h，可手动关） ──
  const [updateInfo, setUpdateInfo] = useState(null)
  const [updateDismissed, setUpdateDismissed] = useState(false)
  const [hostVersion, setHostVersion] = useState('')
  useEffect(() => {
    if (active === false) return undefined
    let alive = true
    fetch('/deepboard-dev/api/info')
      .then(res => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then(info => {
        if (alive === false) return
        if (typeof info?.version === 'string') setHostVersion(info.version)
        return checkForUpdate(typeof info?.version === 'string' ? info.version : '')
      })
      .then(result => { if (alive === true && result !== null) setUpdateInfo(result) })
      .catch(() => {})
    return () => { alive = false }
  }, [active])
  // P36 常驻入口：工具条「检查更新」——点一下立刻强查（绕过 1h 缓存），最新/新版/失败都有明确回话
  const checkUpdateNow = useCallback(async () => {
    notify('正在检查更新…')
    try {
      const info = await fetch('/deepboard-dev/api/info').then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      const result = await checkForUpdate(typeof info?.version === 'string' ? info.version : '', { force: true })
      if (result?.failed === true) {
        notify(`检查失败：${result.error ?? '私有源不可达'}`)
        return
      }
      if (result?.update === true) {
        setUpdateInfo(result)
        setUpdateDismissed(false)
        notify(`发现新版本 ${result.latest}——右上浮条点「去更新」`)
      } else {
        notify(`已是最新版本 v${info?.version ?? '?'}`)
      }
    } catch {
      notify('检查更新失败（私有源不可达？）')
    }
  }, [notify])

  // N3 快捷键说明浮层：? 键与工具条按钮开合（输入框/文本域/富文本聚焦时不抢键；
  // isComposing 兼容中文输入法，defaultPrevented 让位给浮层已有的 Esc 处理）
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  useEffect(() => {
    const onKey = event => {
      if (event.key !== '?' || event.isComposing || event.defaultPrevented) return
      const target = event.target
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      setShortcutsOpen(open => !open)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const [nodes, setNodes] = useState(initial.nodes)
  const [edges, setEdges] = useState(initial.edges)
  const [saveError, setSaveError] = useState(null)
  // 追加5 框选 → S17-A 改造：2s 轮询节拍从 React state（pollTick，每 2s 整树重渲染）改为
  // pub/sub 时钟（身份恒定的 ref，不触发渲染）——迷你流/EM·kb 卡/落卡泵按需订阅，大画布
  // 空闲轮询期零渲染开销（B21 主因之一）。时钟经 context 下发（pollClock 字段）。
  const pollClockRef = useRef(null)
  if (pollClockRef.current === null) pollClockRef.current = createPollClock()
  // S17-A 轮询变更检测：最近一次真正 apply 过的 host 画布原文 JSON（只在 apply 后推进，
  // 被输入/拖拽闸跳过的轮询不会误标「已应用」）。
  const lastRemoteCanvasJsonRef = useRef('')
  const nodesRef = useRef(nodes)
  const edgesRef = useRef(edges)
  // C2 本轮对话：画布发起 prompt 的时刻（sessionId -> epoch ms），抽屉按它切「本轮」
  const lastCanvasPromptAtRef = useRef(new Map())
  // B1 回复落画布：画布发起的处理结束后，最终回复自动落成文本产物卡（连发起卡）。
  // pendingReplyPushRef：目标会话 -> { nodeId, promptAt }（processAiNode 发送成功时登记，按实际目标会话含回退）；
  // replyPushBusyRef：同 tick 重入闸（读会话+POST 是异步，2s tick 可能叠加）。
  const pendingReplyPushRef = useRef(new Map())
  const replyPushBusyRef = useRef(false)
  const cameraRef = useRef(initial.camera)
  const rawNodesRef = useRef(initial.rawNodes)
  const guideDismissedRef = useRef(initial.guideDismissed === true)
  const [guideDismissed, setGuideDismissed] = useState(initial.guideDismissed === true)
  const timersRef = useRef(new Map())
  const generatedRef = useRef(false)
  // ── B18 画布复制粘贴：内存剪贴板 + localStorage 双写（刷新后仍可粘，B6 存储惯例）──
  // clipRef=内存载荷（mount 时从 localStorage 回灌）；clipHasContent 驱动右键「粘贴」置灰。
  // 载荷带项目戳（cwd），跨项目粘贴自动剔除引用文件的素材/产物卡（path/rel 断链），只留纯内容卡。
  const clipRef = useRef(loadClipboard())
  const [clipHasContent, setClipHasContent] = useState(clipRef.current !== null)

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

  // ── N1 ① 变更→脏标记：画布发生会改变「某 AI 卡图上下文」的操作（节点增删/连线增删/边注改/便签内容改/
  // 产物批注增改）→ 受影响 AI 卡（出入边关联）亮「● 图已变化」脏点；该卡发起处理/成功发送后熄灭。
  // lastSync 内存态（刷新后按无脏点起新会话，不持久化）。
  const [dirtyAi, setDirtyAi] = useState(() => new Set())
  const lastSyncRef = useRef(new Map())
  // 并入脏集合：传已算好的 AI id 集合（轮询 diff 的作者排除用）；无新增时返回原引用避免无效重渲染
  const addDirty = useCallback(ids => {
    if (ids === null || ids === undefined || ids.size === 0) return
    setDirtyAi(current => {
      const next = new Set(current)
      let added = false
      for (const id of ids) if (next.has(id) === false) { next.add(id); added = true }
      return added ? next : current
    })
  }, [])
  // 变更元素 → 受影响 AI 卡点亮（默认按当前图算关联）
  const markDirty = useCallback(changedIds => {
    addDirty(dirtyAiIdsOf(changedIds, nodesRef.current, edgesRef.current))
  }, [addDirty])
  // 发起处理/成功发送：熄脏点 + 记 lastSync（内存态）
  const clearDirty = useCallback(id => {
    if (typeof id !== 'string' || id === '') return
    lastSyncRef.current.set(id, Date.now())
    setDirtyAi(current => {
      if (current.has(id) === false) return current
      const next = new Set(current)
      next.delete(id)
      return next
    })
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
    const prev = episodeRef.current
    episodeRef.current = episode
    // N1 产物批注增改 → 受影响 AI 卡亮脏点（人工批注/工具写批注同源：episode 轮询流回这里）
    if (prev !== null && episode !== null) {
      addDirty(annotationChangedNodeIds(prev.annotations, episode.annotations, episode, nodesRef.current))
    }
    sweepLineageEdges()
  }, [episode, addDirty, sweepLineageEdges])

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
  // S17-A 两道性能闸（B21）：
  // ① 节拍改 pub/sub——pollClock.emit() 扇出给订阅方（迷你流/EM·kb 卡），不再 setState 整树重渲染；
  // ② 变更检测——host 画布原文 JSON 未变（工具没写、另一端没改）直接跳过合并/重推导/apply，
  //    不再每 2s 换一批新节点数组对象（memo 化的卡全被新引用打穿）。
  useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(async () => {
      pollClockRef.current.emit() // 节拍扇出（订阅方自行 setState，只刷消费节拍的少数卡）
      const element = document.activeElement
      if (element instanceof HTMLElement && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA')) return
      if (draggingRef.current) return
      try {
        const remote = await fetchCanvas(cwd ?? undefined)
        const remoteJson = JSON.stringify(remote ?? null)
        if (remoteJson === lastRemoteCanvasJsonRef.current) return // host 未变：本轮零 apply
        lastRemoteCanvasJsonRef.current = remoteJson
        const localDoc = flowToCanvas(nodesRef.current, edgesRef.current, cameraRef.current, rawNodesRef.current)
        if (guideDismissedRef.current === true) localDoc.guideDismissed = true
        const derived = deriveFlow(stripDeleted(mergeCanvas(localDoc, remote)))
        const prevNodes = nodesRef.current
        const prevEdges = edgesRef.current
        const selectedIds = new Set(nodesRef.current.filter(node => node.selected === true).map(node => node.id))
        applyNodes(derived.nodes.map(node => (selectedIds.has(node.id) ? { ...node, selected: true } : node)))
        // 边选中态同样保留：不保留的话 2s 轮询抹掉选中，边永远删不掉
        const selectedEdgeIds = new Set(edgesRef.current.filter(edge => edge.selected === true).map(edge => edge.id))
        applyEdges(derived.edges.map(edge => (selectedEdgeIds.has(edge.id) ? { ...edge, selected: true } : edge)))
        sweepLineageEdges()
        // N1 变更感知：host 侧画布变更（工具写产物/另一端改动）→ 受影响 AI 卡亮脏点。
        // diff 要在 sweepLineageEdges 之后算（谱系复活边已被摘除，不产生幽灵新增）；
        // 写产物落屏排除「作者 AI」（刚产出即自脏=噪音），连到同一产物的其它 AI 照常亮。
        const diff = canvasDiffOf(prevNodes, prevEdges, nodesRef.current, edgesRef.current)
        if (diff.changedIds.size > 0 || diff.removedIds.size > 0) {
          const authors = artifactAuthorIdsOf(diff.addedArtifactIds, nodesRef.current, episodeRef.current?.artifacts, edgesRef.current)
          const dirty = new Set([
            ...dirtyAiIdsOf(diff.changedIds, nodesRef.current, edgesRef.current),
            ...dirtyAiIdsOf(diff.removedIds, prevNodes, prevEdges),
          ])
          for (const id of authors) dirty.delete(id)
          addDirty(dirty)
        }
        rawNodesRef.current = derived.rawNodes
        guideDismissedRef.current = derived.guideDismissed
        setGuideDismissed(derived.guideDismissed)
      } catch { /* 网络抖动忽略 */ }
    }, 2000)
    return () => clearInterval(timer)
  }, [active, addDirty, applyEdges, applyNodes, cwd, sweepLineageEdges])

  // v13 回调传入 Changeset 批次，applyTo 返回下一帧数组。
  const onNodesChange = useCallback(changeset => applyNodes(changeset.applyTo(nodesRef.current)), [applyNodes])
  const onEdgesChange = useCallback(changeset => applyEdges(changeset.applyTo(edgesRef.current)), [applyEdges])
  // S11/M3 统一右键菜单：节点/连线/空白处三路 contextmenu 收敛进一套注册表框架（menu-registry + StudioContextMenu）
  const [ctxMenu, setCtxMenu] = useState(null) // {kind:'node'|'edge'|'pane', id?, x, y}
  const onNodeContextMenu = useCallback((event, node) => {
    event.preventDefault()
    setCtxMenu({ kind: 'node', id: node.id, x: event.clientX, y: event.clientY })
  }, [])
  const onEdgeContextMenu = useCallback((event, edge) => {
    event.preventDefault()
    setCtxMenu({ kind: 'edge', id: edge.id, x: event.clientX, y: event.clientY })
  }, [])
  const onPaneContextMenu = useCallback(event => {
    event.preventDefault()
    setCtxMenu({ kind: 'pane', x: event.clientX, y: event.clientY })
  }, [])
  const closeCtxMenu = useCallback(() => setCtxMenu(null), [])
  // S11/M3 菜单动作弹层：ai-target（发给现有 AI）/ skill（用技能处理）/ diff（行级对比）
  const [menuDialog, setMenuDialog] = useState(null)
  // S11/M3 重跑上一轮：本卡最近一次成功发送的 prompt（内存登记，刷新即失——缺失时菜单给提示）
  const lastPromptByAiRef = useRef(new Map())

  const onConnect = useCallback(params => {
    // P29 同pair防重：抓把手拖线（而不是抓端点重连圈）落在已有连线的卡上，之前会并出第二条平行线
    // 加重「连不上/连错」的困惑；已有同向连线时轻提示挡回。重连走 onReconnect 不经这里。
    if (edgesRef.current.some(edge => edge.source === params.source && edge.target === params.target)) {
      notify('这两张卡之间已经有一条连线了'); return
    }
    deletedEdgesRef.current.delete(`${params.source}->${params.target}`) // 手动连线=显式意图：边墓碑放行（同 key 重连不被旧墓碑吞）
    const next = addEdge({ ...params, type: 'studio', id: `e:${params.source}->${params.target}:${edgeSeq++}` }, edgesRef.current)
    applyEdges(next)
    markDirty([params.source, params.target]) // N1 连线增 → 两端 AI 卡亮脏点
    persist()
  }, [applyEdges, markDirty, notify, persist])

  // P30 删除选中扩容（P32 修正真删集口径）：产物卡/镜头卡进可删集（与 hover 🗑 同口径，Delete 键
  // 不再是哑巴）；容器（group）走解散语义。关键口径：**真删集只认显式选中的节点**——xyflow
  // getElementsToRemove 会把选中容器的未选中成员自动并入传进来（selected=false），不能跟着它的
  // 扩大集走，否则「只删容器」会把里面的 AI/产物成员全带走；未选中成员走下方解放逻辑保命
  //（含镜头卡：容器删了不能留悬空 parentId）。返回集=真删集（xyflow 以 onBeforeDelete 返回值为准）；
  // 边同理：选中边/触到删除点的边照删，两端都活（成员被解放）的边保留——解散不扯断成员的线。
  const onBeforeDelete = useCallback(async ({ nodes, edges }) => {
    const deletableNodes = nodes.filter(node => node.selected === true
      && node.data?.locked !== true
      && (DELETABLE_TYPES.has(node.type) || node.type === 'group'))
    const removedIds = new Set(deletableNodes.map(node => node.id))
    const groups = nodes.filter(node => node.type === 'group' && removedIds.has(node.id))
    if (groups.length > 0) {
      const freeIds = new Set(nodes
        .filter(member => member.selected !== true && groups.some(group => member.parentId === group.id))
        .map(member => member.id))
      if (freeIds.size > 0) {
        const origins = new Map(groups.map(group => [group.id, group.position]))
        applyNodes(current => current.map(node => (freeIds.has(node.id)
          ? {
            ...node,
            parentId: undefined,
            extent: undefined,
            position: { x: node.position.x + (origins.get(node.parentId)?.x ?? 0), y: node.position.y + (origins.get(node.parentId)?.y ?? 0) },
          }
          : node)))
      }
    }
    const keepEdges = edges.filter(edge => edge.selected === true
      || removedIds.has(edge.source) || removedIds.has(edge.target))
    // N1 节点/连线删 → 受影响 AI 卡亮脏点：此刻边还在（删除未落地），按真删集先算关联；
    // 解放成员的边不删也不标脏（AI 的输入路还在，图上下文没变）。
    markDirty([
      ...deletableNodes.map(node => node.id),
      ...keepEdges.flatMap(edge => [edge.source, edge.target]),
    ])
    return { nodes: deletableNodes, edges: keepEdges }
  }, [applyNodes, markDirty])
  // 删除墓碑：mergeCanvas 是并集语义，被删节点/边会从 host 旧态「复活」；
  // persist 与轮询统一剔除墓碑内容（5 分钟过期，放行 AI 工具显式重建同 id 节点）。
  const deletedNodesRef = useRef(new Map())
  const deletedEdgesRef = useRef(new Set())
  // ── S16-C kb 知识卡感知落卡（挂 2s 轮询链路，30s 节流）的内存态 ──
  // 检查点=上次 /kb/recent 回包的最大 mtime（内存态：刷新重置=重查 KB_RESCAN_WINDOW_MS 窗口，
  // 幂等由「同 file 已落卡跳过」兜底）；busy=重入闸（fetch 是异步，2s tick 会叠加）；
  // dismissed=本会话被手动删过的知识卡（vault\u0000file）——落卡 id 每次新生，节点墓碑拦不住
  // 回流，这里按卡文件记名：删过的不再自动落回（刷新即忘，回到「重查最近窗口」语义）。
  const kbCheckpointRef = useRef(Date.now() - KB_RESCAN_WINDOW_MS)
  const kbCheckAtRef = useRef(0)
  const kbBusyRef = useRef(false)
  const kbDismissedRef = useRef(new Set())
  const kbDismissKeyOf = useCallback((vaultValue, fileValue) => `${vaultValue ?? ''}\u0000${fileValue ?? ''}`, [])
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

  // ── P26 删除撤销（务实版）：最近 20 步删除类操作 Ctrl+Z 恢复（内存态，刷新即清）。
  // 栈结构 { nodes, edges }＝被删元素完整快照；恢复=清墓碑+原样加回+persist。
  // 覆盖入口：deleteNodeById(含关联边)/deleteEdgeById/onNodesDelete/onEdgesDelete。
  const undoStackRef = useRef([])
  const snapshotDeletion = useCallback((nodes, edges) => {
    if (nodes.length === 0 && edges.length === 0) return
    undoStackRef.current.push({ nodes: nodes.map(n => ({ ...n })), edges: edges.map(e => ({ ...e })) })
    if (undoStackRef.current.length > 20) undoStackRef.current.shift()
  }, [])
  const undoDelete = useCallback(() => {
    const op = undoStackRef.current.pop()
    if (op === undefined) { notify('没有可撤销的删除'); return }
    for (const node of op.nodes) {
      deletedNodesRef.current.delete(node.id) // 墓碑放行：撤销=显式重建意图
      applyNodes(current => (current.some(item => item.id === node.id) ? current : [...current, node]))
    }
    for (const edge of op.edges) {
      const key = `${edge.source}->${edge.target}`
      deletedEdgesRef.current.delete(key) // 撤销后新 key 同款放行（重连/重连回退都吃这条）
      applyEdges(current => (current.some(item => item.id === edge.id) ? current : [...current, edge]))
    }
    persist()
    notify(`已撤销删除：${op.nodes.length} 卡 / ${op.edges.length} 线`)
  }, [applyEdges, applyNodes, deletedEdgesRef, deletedNodesRef, notify, persist])
  const onEdgesDelete = useCallback(edges => {
    const list = Array.isArray(edges) ? edges : []
    snapshotDeletion([], list) // P26 撤销快照
    for (const edge of list) {
      deletedEdgesRef.current.add(`${edge.source}->${edge.target}`)
      markDirty([edge.source, edge.target]) // N1 连线删 → 两端 AI 卡亮脏点（重复并入幂等）
    }
    setTimeout(persist, 0)
  }, [markDirty, persist, snapshotDeletion])
  const onNodesDelete = useCallback(nodes => {
    const list = Array.isArray(nodes) ? nodes : []
    // P26 撤销快照：节点+随之移除的关联边（xyflow 删节点会连带删边，快照里补齐）
    const linked = edgesRef.current.filter(edge =>
      list.some(node => node.id === edge.source || node.id === edge.target))
    snapshotDeletion(list, linked)
    for (const node of list) {
      deletedNodesRef.current.set(node.id, Date.now())
      if (node.type === 'kb_card') kbDismissedRef.current.add(kbDismissKeyOf(node.data?.vault, node.data?.file)) // S16-C 删过的知识卡不再自动回流
      markDirty([node.id]) // N1 节点删 → 关联 AI 卡亮脏点
    }
    setTimeout(persist, 0)
  }, [kbDismissKeyOf, markDirty, persist, snapshotDeletion])
  // hover 工具条删节点：与 onNodesDelete 同走节点墓碑；相连边随节点移除（节点墓碑已覆盖 stripDeleted 的边过滤，无需边墓碑）。
  // P32：镜头卡放行——逐字稿映射卡，删除只摘画布卡不动画稿（episode 逐字稿/设计卡档案都在，
  // 换稿或工具写卡时按需重建）。
  const deleteNodeById = useCallback(id => {
    const node = nodesRef.current.find(item => item.id === id)
    if (node === undefined) return
    if (node.data?.locked === true) { notify('已锁定：先解锁再删除'); return }
    const linked = edgesRef.current.filter(edge => edge.source === id || edge.target === id)
    snapshotDeletion([node], linked) // P26 撤销快照（节点+关联边）
    markDirty([id]) // N1 节点删 → 关联 AI 卡亮脏点（此刻边还在，先算后删）
    deletedNodesRef.current.set(id, Date.now())
    if (node.type === 'kb_card') kbDismissedRef.current.add(kbDismissKeyOf(node.data?.vault, node.data?.file)) // S16-C 删过的知识卡不再自动回流
    applyNodes(nodesRef.current.filter(item => item.id !== id))
    applyEdges(edgesRef.current.filter(edge => edge.source !== id && edge.target !== id))
    persist()
  }, [applyEdges, applyNodes, kbDismissKeyOf, markDirty, notify, persist, snapshotDeletion])
  // 边中点 × 删除：与 onEdgesDelete 同走边墓碑（按 from->to 记，id 带不带 seq 都能覆盖）。
  const deleteEdgeById = useCallback(edgeId => {
    const edge = edgesRef.current.find(item => item.id === edgeId)
    if (edge === undefined) return
    snapshotDeletion([], [edge]) // P26 撤销快照
    markDirty([edge.source, edge.target]) // N1 连线删 → 两端 AI 卡亮脏点（先算后删）
    deletedEdgesRef.current.add(`${edge.source}->${edge.target}`)
    applyEdges(edgesRef.current.filter(item => item.id !== edgeId))
    persist()
  }, [applyEdges, markDirty, persist, snapshotDeletion])

  // P26 撤销：Ctrl+Z（输入框聚焦时不抢键；无可撤销时轻提示）。内存态栈（刷新即清），
  // 完整 undo（含移动/缩放/重连历史）仍在 plan-v3 后置池。
  useEffect(() => {
    const onKey = event => {
      if ((event.ctrlKey || event.metaKey) === false || event.key.toLowerCase() !== 'z') return
      if (event.isComposing || event.defaultPrevented) return
      const target = event.target
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      event.preventDefault()
      undoDelete()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undoDelete])

  // ── P26 连线重连：拖动连线端点换目标（xyflow 内建交互，重连=显式意图——旧组合进边墓碑
  // 防 host 回流复活旧线，新组合清墓碑放行），N1 两端 AI 卡亮脏点，persist。
  const onReconnect = useCallback((oldEdge, newConnection) => {
    deletedEdgesRef.current.add(`${oldEdge.source}->${oldEdge.target}`) // 旧组合进墓碑（防回流复活）
    deletedEdgesRef.current.delete(`${newConnection.source}->${newConnection.target}`) // 新组合放行
    applyEdges(current => current.map(edge => (edge.id === oldEdge.id
      ? { ...edge, source: newConnection.source, target: newConnection.target }
      : edge)))
    markDirty([oldEdge.source, oldEdge.target, newConnection.source, newConnection.target])
    persist()
  }, [applyEdges, deletedEdgesRef, markDirty, persist])

  // ── B18 画布复制粘贴：Ctrl+C 序列化选中卡 → 内存+localStorage 双写；Ctrl+V（paste 事件）识别
  // 自定义 MIME（copy 事件挂上系统剪贴板的载体）或内存载荷回放出新卡。新 id 生成天然无墓碑冲突，
  // mergeCanvas 并集按 id 收敛不回流双份。镜头卡/容器/网页卡不参与（P30 先例+本批口径）。
  const copyNodes = useCallback(list => {
    const payload = serializeCopy(list, nodesRef.current)
    if (payload === null) {
      notify('该元素不支持复制（镜头卡/容器/网页卡不参与）')
      return false
    }
    const stamped = { ...payload, ...(cwd ? { cwd } : {}) } // 项目戳：跨项目粘贴时剔除断链的素材/产物卡
    clipRef.current = stamped
    saveClipboard(stamped)
    setClipHasContent(true)
    notify(`已复制 ${payload.nodes.length} 张卡，Ctrl+V 或右键粘贴`)
    return true
  }, [cwd, notify])

  // 粘贴执行（Ctrl+V 与右键粘贴共用）：跨项目过滤 → pastePlacement 出新卡 → 本地立即生效+persist
  const pasteNodes = useCallback((payload, origin = null) => {
    const applicable = payloadForProject(payload, cwd ?? '')
    if (applicable === null || applicable.nodes.length === 0) {
      notify('剪贴板里的卡引用其它项目的文件，本项目不可粘')
      return
    }
    const { nodes } = pastePlacement(applicable, nodesRef.current, origin)
    if (nodes.length === 0) { notify('剪贴板是空的'); return }
    for (const node of nodes) deletedNodesRef.current.delete(node.id) // 显式重建：墓碑放行
    applyNodes([...nodesRef.current, ...nodes])
    markDirty(nodes.map(node => node.id)) // N1 节点增 → 关联 AI 卡亮脏点
    persist()
    notify(`已粘贴 ${nodes.length} 张卡`)
  }, [applyNodes, cwd, deletedNodesRef, markDirty, notify, persist])

  // B18 Ctrl+C：输入框聚焦/有文字选区时不抢键（让位正常复制文本）；无选中或选中不可复制时轻提示。
  // 不在 keydown preventDefault——默认 copy 事件照发，由下方 copy 监听接管系统剪贴板。
  useEffect(() => {
    const onKey = event => {
      if ((event.ctrlKey || event.metaKey) === false || event.isComposing || event.defaultPrevented) return
      if (event.key.toLowerCase() !== 'c') return
      const target = event.target
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if ((window.getSelection()?.toString() ?? '') !== '') return // 文字选区：让位正常复制
      const selected = nodesRef.current.filter(node => node.selected === true)
      if (selected.length === 0) return // 空选：无动作
      copyNodes(selected)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [copyNodes])

  // B18 copy 事件：把内存载荷以自定义 MIME 挂上系统剪贴板（preventDefault 接管，默认复制取消）——
  // 后续 Ctrl+V 的 paste 事件凭它识别「粘的是画布卡」；挂不上时 localStorage 兜底仍然可粘。
  useEffect(() => {
    const onCopy = event => {
      const payload = clipRef.current
      if (payload === null || event.clipboardData === null) return
      const target = event.target
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if ((window.getSelection()?.toString() ?? '') !== '') return
      event.clipboardData.setData(CLIPBOARD_MIME, JSON.stringify(payload))
      event.preventDefault()
    }
    document.addEventListener('copy', onCopy, true)
    return () => document.removeEventListener('copy', onCopy, true)
  }, [])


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

  // B22 拖拽闸补口：中键平移/滚轮缩放也算「画布手势」——workbench 的 2s episode 轮询读
  // draggingRef 跳拍，此前只有节点拖拽置位，平移中轮询照跑；AI 会话运行时每拍回包都换
  // episode 引用 → 全树重渲染插进拖拽中间帧，卡多时一顿一顿。手势开始置位、结束复位。
  const onMoveStart = useCallback(() => { draggingRef.current = true }, [draggingRef])
  const onMoveEnd = useCallback((_event, viewport) => {
    draggingRef.current = false
    cameraRef.current = { x: viewport.x, y: viewport.y, zoom: viewport.zoom }
    persist()
  }, [draggingRef, persist])

  // B22 中键平移手势保险：中键按进画布时对按下目标立刻 setPointerCapture。
  // d3-zoom 的 mousemove/mouseup 监听挂在 window（capture）且不做指针捕获，两种情况会丢
  // mouseup：① 松开点在窗口外（无捕获时 OS 把 mouseup 给别的窗口）；② 松开点在网页卡/
  // 网页产物的 iframe 上（鼠标事件进子文档，父页面收不到）。丢一次 mouseup 手势挂半路：
  // window 残留 capture 级 mousemove.zoom——不按键画布也跟着鼠标走、且吞掉全页 mousemove
  // （stopImmediatePropagation），dragDisable 压住的文字选区也回不来，直到下一次中键按下
  // 才自愈——「有时候拖不了/拖完很怪」的根源。显式捕获后，后续 pointer/mouse 事件一律
  // 重定向回按下目标再冒泡到 window，mouseup 必达、手势必收尾（pointerup 后捕获自动释放）。
  // 只挂中键：左键上有框选/节点拖拽/文本选区多套语义，交给 xyflow 自己的路径不动。
  useEffect(() => {
    const onPointerDown = event => {
      if (event.button !== 1) return
      if (!(event.target instanceof Element) || event.target.closest('.react-flow') === null) return
      try { event.target.setPointerCapture(event.pointerId) } catch { /* 目标瞬时移除等：忽略 */ }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [])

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
    const edge = edgesRef.current.find(item => item.id === edgeId)
    if (edge !== undefined) markDirty([edge.source, edge.target]) // N1 边注改 → 两端 AI 卡亮脏点
    applyEdges(current => current.map(item => (item.id === edgeId ? { ...item, data: { ...item.data, note: value } } : item)))
    const timers = timersRef.current
    clearTimeout(timers.get(edgeId))
    timers.set(edgeId, setTimeout(() => { timers.delete(edgeId); persist() }, 300))
  }, [applyEdges, markDirty, persist])

  useEffect(() => () => {
    const timers = timersRef.current
    if (timers.size > 0) {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      persist()
    }
  }, [persist])

  // 项目切换：canvasDoc 换源后整体重置节点/相机/引导态；S17-B 绑定 UI 收起态同步复位。
  useEffect(() => {
    applyNodes(initial.nodes)
    applyEdges(initial.edges)
    cameraRef.current = initial.camera
    rawNodesRef.current = initial.rawNodes
    guideDismissedRef.current = initial.guideDismissed === true
    setGuideDismissed(initial.guideDismissed === true)
    rf.setViewport({ x: initial.camera.x, y: initial.camera.y, zoom: initial.camera.zoom })
    setPackPageDismissed(false)
    setPackPanelOpen(false)
    setThemeMenuOpen(false)
  }, [applyNodes, applyEdges, initial, rf])

  // 新建 AI 卡：flowPosition 传入时落指定画布坐标（右键空白处菜单），缺省落视口中心（工具条按钮）。
  const addAiNode = useCallback((flowPosition = null) => {
    const rect = wrapperRef.current?.getBoundingClientRect()
    const center = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    const id = nextSimpleId(nodesRef.current, 'ai')
    deletedNodesRef.current.delete(id) // 显式重建：墓碑放行（否则同 id 会被当已删剔除）
    applyNodes([...nodesRef.current, {
      id,
      type: 'ai',
      position: flowPosition ?? rf.screenToFlowPosition(center),
      data: { instruction: '' },
    }])
    persist()
    bindingAiIdRef.current = id // P21：ref 不写，pickConversation 取不到 nodeId，绑定永远「AI 元素不存在」
    setBindingAiId(id)
  }, [applyNodes, persist, rf])

    const [bindingAiId, setBindingAiId] = useState(null)
  const [promptPreview, setPromptPreview] = useState(null)
  // S11/M1 阶段视图浮层：{ artifactId(''=本期逐字稿), title, focusStart? } | null
  const [stageView, setStageView] = useState(null)
  const [skills, setSkills] = useState([])
  useEffect(() => {
    fetchSkills().then(body => setSkills(Array.isArray(body.skills) ? body.skills : [])).catch(() => {})
  }, [])
  // ── S16-D 能力包清单 → S17-C 提升到 Workbench 统一持有（侧栏阶段模型共用一份），本组件只收
  // packs props；palette 打开时调 reloadPacks() 重扫本地包目录（.canvas-packs 新放包打开即现）。
  const [paletteOpen, setPaletteOpen] = useState(false)
  // ── S17-B 工作流包绑定 UI：空态绑定页（R0-6）会话内收起记忆 + 工具条「工作流包」面板开合。
  // 项目切换时收起态复位（换项目重新面对绑定选择）。binding 本体在 Workbench（侧栏 C 步也要用）。
  const [packPanelOpen, setPackPanelOpen] = useState(false)
  const [packPageDismissed, setPackPageDismissed] = useState(false)
  // S17-F 主题菜单开合
  const [themeMenuOpen, setThemeMenuOpen] = useState(false)
  useEffect(() => {
    if (paletteOpen === true && typeof reloadPacks === 'function') reloadPacks()
  }, [paletteOpen, reloadPacks])
  // S17-D 绑定包剧本（playbook）：AI 卡/镜头卡发起时注入 prompt 最高优先级段的数据源。
  // 绑定/包清单变化即重算；未绑/包未声明 playbook → null（不注入）。
  const boundPlaybook = useMemo(() => boundPlaybookOf(binding, packs), [binding, packs])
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

  // S11/M2 挂回兜底：host 内存里的最近一次处理发起元素（镜头卡等无 origin 登记的元素找「原 AI」用；
  // processAiNode 发起时会刷新）。读失败保持空串=相关菜单项走置灰。
  const [lastSourceId, setLastSourceId] = useState('')
  useEffect(() => {
    if (!active) return
    let alive = true
    fetchLastSource(cwd ?? undefined).then(body => {
      if (alive && body?.ok === true && typeof body.nodeId === 'string') setLastSourceId(body.nodeId)
    }).catch(() => {})
    return () => { alive = false }
  }, [active, cwd])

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
      // S11/M3 切换预设：面板未显式选预设时，回退 AI 卡上挂的 agentPreset（右键菜单写入的字段）
      const presetIdResolved = typeof presetId === 'string' && presetId.trim() !== ''
        ? presetId.trim()
        : (typeof node.data?.agentPreset === 'string' && node.data.agentPreset !== '' ? node.data.agentPreset : '')
      const preset = presetIdResolved !== '' ? { agentPreset: presetIdResolved } : {}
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

  // 新建便签/文本卡：flowPosition 传入时落指定画布坐标（右键空白处菜单），缺省落视口中心。
  const addSimpleNode = useCallback((type, flowPosition = null) => {
    const rect = wrapperRef.current?.getBoundingClientRect()
    const center = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    const id = nextSimpleId(nodesRef.current, type)
    deletedNodesRef.current.delete(id) // 显式重建：墓碑放行
    applyNodes([...nodesRef.current, {
      id,
      type,
      position: flowPosition ?? rf.screenToFlowPosition(center),
      data: { text: '' },
    }])
    persist()
  }, [applyNodes, persist, rf])

  // ── S15-A 剪贴板粘贴：图片/文件→上传建素材卡（01_素材/剪贴板/），URL→网页链接卡，纯文字→便签卡 ──
  // 输入框/文本域聚焦时不拦截（让位正常粘贴编辑）；20MB 上限 client 先行提示。
  const isHttpUrl = text => /^https?:\/\/\S+$/i.test(text.trim())
  const handleCanvasPaste = useCallback(async event => {
    const target = event.target
    if (target instanceof HTMLElement
      && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
    const clipboard = event.clipboardData
    if (clipboard === null) return
    // ── B18 画布卡粘贴（优先级：系统剪贴板自定义 MIME > 内存/localStorage 载荷兜底）──
    // 自定义 MIME=本次会话 Ctrl+C 复制的卡随系统剪贴板回流；空文件+空文字时才走内存载荷兜底
    //（覆盖「刷新后系统剪贴板为空」场景，localStorage 双写保证仍可粘）。有文件/文字时让位
    // 既有粘贴链路（外部复制会覆盖自定义格式，天然不冲突：截图→素材卡、网址→网页卡、文字→便签）。
    const hasFile = [...clipboard.items].some(item => item.kind === 'file')
    const plainText = clipboard.getData('text/plain')
    const fromEvent = readClipboardPayload(clipboard.getData(CLIPBOARD_MIME))
    const cardPayload = fromEvent ?? (hasFile === false && plainText.trim() === ''
      ? payloadForProject(clipRef.current, cwd ?? '')
      : null)
    if (cardPayload !== null && cardPayload.nodes.length > 0) {
      event.preventDefault()
      pasteNodes(cardPayload)
      return
    }
    const items = [...clipboard.items]
    const fileItem = items.find(item => item.kind === 'file')
    const center = (() => {
      const rect = wrapperRef.current?.getBoundingClientRect()
      return rect
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
        : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    })()
    const flowPos = rf.screenToFlowPosition(center)
    if (fileItem !== undefined) {
      const file = fileItem.getAsFile()
      if (file === null) return
      event.preventDefault()
      if (file.size > 20 * 1024 * 1024) { notify(`粘贴内容超过 20MB（${Math.round(file.size / 1024 / 1024)}MB）`); return }
      const name = file.name && file.name !== '' ? file.name : `paste-${Date.now()}.png`
      try {
        notify(`正在上传粘贴内容：${name}…`)
        const buffer = await file.arrayBuffer()
        const imported = await postUpload({ cwd: cwd ?? '', filename: name, buffer })
        if (imported?.ok === true && typeof imported.abs === 'string') {
          const id = nextSimpleId(nodesRef.current, 'asset')
          deletedNodesRef.current.delete(id)
          applyNodes([...nodesRef.current, {
            id,
            type: 'asset',
            position: flowPos,
            data: { path: imported.abs },
          }])
          persist()
          notify(`粘贴已归档素材卡（01_素材/剪贴板/）`)
        }
      } catch (error) {
        notify(error?.message ?? '粘贴上传失败')
      }
      return
    }
    const text = clipboard.getData('text/plain')
    if (typeof text === 'string' && text.trim() !== '') {
      event.preventDefault()
      if (isHttpUrl(text)) {
        // URL → 网页链接卡（iframe 实时预览）
        const id = nextSimpleId(nodesRef.current, 'link')
        deletedNodesRef.current.delete(id)
        applyNodes([...nodesRef.current, {
          id,
          type: 'link',
          position: flowPos,
          data: { url: text.trim() },
        }])
        persist()
        notify('网页链接卡已建（部分站点禁止内嵌，卡面有浏览器打开按钮）')
        return
      }
      // 纯文字 → 便签卡（快记语义）
      const id = nextSimpleId(nodesRef.current, 'sticky')
      deletedNodesRef.current.delete(id)
      applyNodes([...nodesRef.current, {
        id,
        type: 'sticky',
        position: flowPos,
        data: { text: text.replace(/\r\n/g, '\n') },
      }])
      persist()
      notify('便签卡已建')
    }
  }, [applyNodes, cwd, deletedNodesRef, isHttpUrl, notify, pasteNodes, persist, rf])

  // 画布视图挂载后监听粘贴（捕获阶段：React Flow 内部不吞 paste）
  useEffect(() => {
    document.addEventListener('paste', handleCanvasPaste, true)
    return () => document.removeEventListener('paste', handleCanvasPaste, true)
  }, [handleCanvasPaste])

  const onNodeText = useCallback((id, value) => {
    markDirty([id]) // N1 便签/文本内容改 → 关联 AI 卡亮脏点（键入重复并入幂等）
    applyNodes(current => current.map(node => node.id === id
      ? { ...node, data: { ...node.data, text: value } }
      : node))
    const timers = timersRef.current
    clearTimeout(timers.get(id))
    timers.set(id, setTimeout(() => { timers.delete(id); persist() }, 300))
  }, [applyNodes, markDirty, persist])

  // A2 素材卡备注：与 onNodeText 同款防抖持久化，写 node.data.note（graph note 往返落 canvas.json）。
  const onAssetNote = useCallback((id, value) => {
    markDirty([id]) // N1 素材备注改 → 关联 AI 卡亮脏点
    applyNodes(current => current.map(node => node.id === id
      ? { ...node, data: { ...node.data, note: value } }
      : node))
    const timers = timersRef.current
    clearTimeout(timers.get(id))
    timers.set(id, setTimeout(() => { timers.delete(id); persist() }, 300))
  }, [applyNodes, markDirty, persist])

  // ── C5.3 右键复制已并入 B18 剪贴板复制粘贴（copyNodes/pasteNodes）：就地 +48 副本的
  // duplicateNode 退役——复制语义统一为「序列化进剪贴板」，粘贴出新卡即旧就地复制的效果。

  // ── S11/M2 挂回（谱系线性递进链） ──
  // 「原 AI」三级回查的读取口：产物卡/镜头卡菜单置灰态与挂回动作共用。
  const hangBackSourceIdOf = useCallback(node => hangBackSourceOf(node, {
    artifacts: Array.isArray(episodeRef.current?.artifacts) ? episodeRef.current.artifacts : [],
    nodes: nodesRef.current,
    edges: edgesRef.current,
    lastSourceNodeId: lastSourceId,
  }), [lastSourceId])

  // 挂回双挂法：产物/镜头卡右键发起，副本 AI 落本产物右侧一列（输出列向右生长），自动连线 产物→副本AI 作输入路。
  // copy=复制来源 AI 结点（继承技能/指令/会话绑定，同一会话续聊）；new=全新 AI（无会话绑定，打开绑定面板走新会话流程，
  // 预设下拉随面板可带 Agent 预设）。后续产物沿既有 write_artifact 落位链从副本 AI 向右生长（C9 一条线原则不动）。
  const hangBackAi = useCallback((node, mode) => {
    const source = nodesRef.current.find(item => item.id === node?.id)
    if (source === undefined) { notify('该元素已不在画布上'); return }
    const position = planNodeRightOf(nodesRef.current, source)
    const id = nextSimpleId(nodesRef.current, 'ai')
    deletedNodesRef.current.delete(id) // 显式重建：墓碑放行
    if (mode === 'copy') {
      const sourceId = hangBackSourceIdOf(source)
      if (sourceId === '') { notify('原 AI 已删除（或未找到），无法复制挂回；可改用「挂到新 AI」'); return }
      const origin = nodesRef.current.find(item => item.id === sourceId)
      const conversation = typeof origin?.data?.conversation === 'string' && origin.data.conversation !== ''
        ? origin.data.conversation
        : undefined
      applyNodes([...nodesRef.current, {
        id,
        type: 'ai',
        position,
        data: {
          instruction: typeof origin?.data?.instruction === 'string' ? origin.data.instruction : '',
          ...(conversation !== undefined ? { conversation } : {}),
          clonedFrom: sourceId,
        },
      }])
      applyEdges([...edgesRef.current, { id: `e:${source.id}->${id}:${edgeSeq++}`, source: source.id, target: id, type: 'studio' }])
      markDirty([source.id, id]) // N1 连线增 → 两端 AI 卡亮脏点
      persist()
      notify(conversation !== undefined ? `已复制 ${sourceId} 为 ${id}（继承会话，同一会话续聊）` : `已复制 ${sourceId} 为 ${id}（原卡未绑定会话）`)
      return
    }
    // mode === 'new'：全新 AI 结点（无会话绑定），连线后直接弹绑定面板（新会话/预设下拉）
    applyNodes([...nodesRef.current, { id, type: 'ai', position, data: { instruction: '' } }])
    applyEdges([...edgesRef.current, { id: `e:${source.id}->${id}:${edgeSeq++}`, source: source.id, target: id, type: 'studio' }])
    markDirty([source.id, id]) // N1 连线增 → 两端 AI 卡亮脏点
    persist()
    openBindPanel(id)
  }, [applyEdges, applyNodes, deletedNodesRef, hangBackSourceIdOf, markDirty, notify, openBindPanel, persist])

  // ── S16-B EM 只读适配器（聚合优先：项目卡常驻 1 张，步骤卡按需下钻）──
  // EM 项目卡创建入口：/deepboard-dev/api/pick-directory 选目录 → summary 端点试读校验（含 .em/state.md
  // 才建卡）→ em_project 卡落视口中心（数据只存 emCwd，摘要活取）。取消/校验失败 notify 原因不建卡。
  const addEmProjectNode = useCallback(async () => {
    let picked = ''
    try {
      const pickedBody = await pickDirectory()
      if (pickedBody?.ok === true && typeof pickedBody.path === 'string') picked = pickedBody.path.trim()
      else if (typeof pickedBody?.error === 'string' && pickedBody.error !== '') { notify(pickedBody.error); return }
    } catch (error) {
      notify(error?.message ?? '目录选择失败')
      return
    }
    if (picked === '') return // 用户取消选择
    try {
      await fetchEmSummary(picked) // 校验：不是 EM 项目（缺 .em/state.md）→ 404 拒建
    } catch (error) {
      notify(`不是 EM 项目目录：${error?.message ?? '摘要读取失败'}`)
      return
    }
    const rect = wrapperRef.current?.getBoundingClientRect()
    const center = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
    const id = nextSimpleId(nodesRef.current, 'em_project')
    deletedNodesRef.current.delete(id) // 显式重建：墓碑放行
    applyNodes([...nodesRef.current, { id, type: 'em_project', position: rf.screenToFlowPosition(center), data: { emCwd: picked } }])
    persist()
    notify('EM 项目卡已建（只读聚合视图，点步骤 chip 下钻）')
  }, [applyNodes, deletedNodesRef, notify, persist, rf])

  // EM 步骤卡下钻：项目卡步骤 chip → 项目卡右侧建 em_step 卡（planNodeRightOf 同款落位，
  // 走 applyNodes+persist；只读映射卡，删除不影响 .em）。同项目同步骤已建过 → 定位不重建。
  const addEmStepCard = useCallback((emCwd, stepId) => {
    const dir = typeof emCwd === 'string' ? emCwd.trim() : ''
    const target = typeof stepId === 'string' ? stepId.trim() : ''
    if (dir === '' || target === '') return
    const existing = nodesRef.current.find(node =>
      node.type === 'em_step' && node.data?.emCwd === dir && node.data?.stepId === target)
    if (existing !== undefined) { locateNode(existing.id); notify(`步骤卡已存在：${target}`); return }
    const source = nodesRef.current.find(node => node.type === 'em_project' && node.data?.emCwd === dir)
    const position = source !== undefined
      ? planNodeRightOf(nodesRef.current, source)
      : rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
    const id = nextSimpleId(nodesRef.current, 'em_step')
    deletedNodesRef.current.delete(id) // 显式重建：墓碑放行
    applyNodes([...nodesRef.current, { id, type: 'em_step', position, data: { emCwd: dir, stepId: target } }])
    persist()
    notify(`EM 步骤卡已建：${target}`)
  }, [applyNodes, deletedNodesRef, locateNode, notify, persist, rf])

  // ── S16-C kb 知识卡感知落卡：vault 有新卡（新 propose / 刚收下的候选卡）且 origin.project
  // 命中画布 em_project 卡 → 自动建 kb_card（planNodeRightOf 落在该 EM 卡旁）+ origin 回链
  // （origin.step 命中同项目 em_step 卡就连步骤卡，否则连项目卡）。挂在轮询时钟上（S17-A：
  // pub/sub 订阅，不再经 pollTick state 整树重渲染），30s 节流 + 重入闸；画布上没有 EM 项目卡
  // 时连请求都不发（本期只做 EM 关联落卡，无命中不落防噪音）。
  // kb 未配置（400）/网络抖动静默跳过——检查点不动，下轮窗口重查。vault 只读：这里只读不写。
  const checkKbLandings = useCallback(() => {
    if (active === false || kbBusyRef.current === true) return
    const now = Date.now()
    if (now - kbCheckAtRef.current < KB_CHECK_INTERVAL_MS) return
    if (draggingRef.current === true) return // 拖拽中不动图（与 2s 合并轮询同一纪律）
    const hasEmProject = nodesRef.current.some(node =>
      node.type === 'em_project' && typeof node.data?.emCwd === 'string' && node.data.emCwd !== '')
    if (hasEmProject === false) return
    kbCheckAtRef.current = now
    kbBusyRef.current = true
    void (async () => {
      try {
        const body = await fetchKbRecent(kbCheckpointRef.current)
        const landings = planKbLandings({ cards: body?.cards, vault: body?.vault, nodes: nodesRef.current })
          .filter(landing => kbDismissedRef.current.has(kbDismissKeyOf(landing.vault, landing.card?.file)) === false)
        let landed = 0
        for (const landing of landings) {
          const source = nodesRef.current.find(node => node.id === landing.projectId)
          if (source === undefined) continue // EM 卡刚被删：这轮放弃（下轮检查点已推进，不重试）
          const id = nextSimpleId(nodesRef.current, 'kb_card')
          deletedNodesRef.current.delete(id) // 显式重建：墓碑放行
          const position = planNodeRightOf(nodesRef.current, source)
          applyNodes([...nodesRef.current, { id, type: 'kb_card', position, data: { vault: landing.vault, file: landing.card.file } }])
          // origin 回链：有对应 em_step 卡连步骤卡，否则连 em_project 卡（EM 卡 → 知识卡，产出方向）
          const targetId = landing.stepId !== null && nodesRef.current.some(node => node.id === landing.stepId)
            ? landing.stepId
            : landing.projectId
          applyEdges([...edgesRef.current, { id: `e:${targetId}->${id}:${edgeSeq++}`, source: targetId, target: id, type: 'studio' }])
          landed += 1
        }
        if (landed > 0) {
          persist()
          notify(`知识卡已感知落画布 ×${landed}（origin 回链 EM 卡）`)
        }
        // 检查点推进到本轮最大 mtime：没落卡的（无 origin/无命中）也不重查——本期口径防噪音
        let maxMtime = 0
        for (const card of Array.isArray(body?.cards) ? body.cards : []) {
          if (Number.isFinite(card?.mtime) && card.mtime > maxMtime) maxMtime = card.mtime
        }
        if (maxMtime > kbCheckpointRef.current) kbCheckpointRef.current = maxMtime
      } catch { /* kb 未配置/网络抖动：静默跳过，检查点不动 */ } finally {
        kbBusyRef.current = false
      }
    })()
  }, [active, applyEdges, applyNodes, kbDismissKeyOf, notify, persist])
  // 挂载即查一次（保持原 pollTick 依赖 effect 的首跑口径），此后每拍经时钟扇入
  useEffect(() => {
    checkKbLandings()
    return pollClockRef.current.subscribe(checkKbLandings)
  }, [checkKbLandings])

  // ── S11/M3 右键菜单动作的取数小件 ──

  // 绝对路径拼接（系统打开/复制路径用，与 nodes.jsx 同口径）
  const joinPath = useCallback((cwdValue, relValue) => `${String(cwdValue).replace(/[\\/]+$/, '')}/${String(relValue).replace(/^[\\/]+/, '')}`, [])

  // 元素的已登记绝对路径：产物=cwd+rel（登记于 episode.artifacts/画布节点），素材=节点存的 path；无登记回空串
  const absPathOf = useCallback(node => {
    if (node?.type === 'artifact') {
      const rel = typeof node.data?.rel === 'string' ? node.data.rel : ''
      return rel !== '' && typeof cwd === 'string' && cwd !== '' ? joinPath(cwd, rel) : ''
    }
    if (node?.type === 'asset') return typeof node.data?.path === 'string' ? node.data.path : ''
    return ''
  }, [cwd, joinPath])

  // 产物卡 → episode.artifacts 条目（按 rel 回查）；查不到回 null
  const artifactEntryOf = useCallback(node => {
    const rel = typeof node?.data?.rel === 'string' ? node.data.rel : ''
    if (rel === '') return null
    return (Array.isArray(episodeRef.current?.artifacts) ? episodeRef.current.artifacts : [])
      .find(item => item?.rel === rel) ?? null
  }, [])

  // 产物卡的「上一版」条目（derivedFrom 回查）；无派生来源回 null
  const previousArtifactOf = useCallback(node => {
    const entry = artifactEntryOf(node)
    const parentId = typeof entry?.derivedFrom === 'string' ? entry.derivedFrom : ''
    if (entry === null || parentId === '') return { entry, parent: null }
    return {
      entry,
      parent: (Array.isArray(episodeRef.current?.artifacts) ? episodeRef.current.artifacts : [])
        .find(item => item?.id === parentId) ?? null,
    }
  }, [artifactEntryOf])

  // 发给现有 AI（菜单目标选择器回调）：本元素 → 所选 AI 卡连线作输入路（手动连线=显式意图，边墓碑放行）。
  const wireToAi = useCallback((sourceId, aiId) => {
    if (sourceId === aiId) { notify('不能连到 AI 卡自己'); return }
    if (edgesRef.current.some(edge => edge.source === sourceId && edge.target === aiId)) {
      notify(`已连过 ${aiId}，无需重复连线`)
      return
    }
    deletedEdgesRef.current.delete(`${sourceId}->${aiId}`)
    applyEdges([...edgesRef.current, { id: `e:${sourceId}->${aiId}:${edgeSeq++}`, source: sourceId, target: aiId, type: 'studio' }])
    markDirty([sourceId, aiId]) // N1 连线增 → 目标 AI 卡亮脏点（新输入到达）
    persist()
    notify(`已连线到 ${aiId}：在该 AI 卡上点「处理」即可发送`)
  }, [applyEdges, deletedEdgesRef, markDirty, notify, persist])

  // 打包为容器：传入节点建 group（pad 28），成员换算相对坐标挂 parentId。
  // S11/M3 拆出 packNodes 供右键菜单复用（打包本卡=强制并入当前多选）。
  // B3：打包时允许自定义名字（title 缺省仍自动「容器 N」；空串/取消走缺省）。
  const packNodes = useCallback((selected, title = '') => {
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
    const customTitle = typeof title === 'string' ? title.trim() : ''
    applyNodes([
      ...nodesRef.current.map(node => updates.get(node.id) ?? { ...node, selected: false }),
      {
        id: groupId,
        type: 'group',
        position: origin,
        data: { title: customTitle !== '' ? customTitle : `容器 ${groupId.replace(/^group/, '')}`, members: selected.map(node => node.id) },
        style: { width: bounds.width + pad * 2, height: bounds.height + pad * 2 },
      },
    ])
    persist()
  }, [applyNodes, persist])

  const packContainer = useCallback(() => {
    const selected = nodesRef.current.filter(node => node.selected === true)
    if (selected.length === 0) return
    // B3：打包前弹命名框（缺省名预填），取消=不打包
    setMenuDialog({
      kind: 'rename',
      title: '打包为容器 · 命名',
      initial: `容器 ${nextSimpleId(nodesRef.current, 'group').replace(/^group/, '')}`,
      packNodes: selected,
    })
  }, [])

  // S11/M3 移出容器（右键菜单）：单成员脱离并换算回绝对坐标；容器因此空了就一并移除（走节点墓碑）。
  const removeFromContainer = useCallback(nodeId => {
    const node = nodesRef.current.find(item => item.id === nodeId)
    const groupId = typeof node?.parentId === 'string' ? node.parentId : ''
    const group = groupId !== '' ? nodesRef.current.find(item => item.id === groupId) : undefined
    if (node === undefined || group === undefined) { notify('该元素不在容器里'); return }
    const origin = group.position
    const lastMember = nodesRef.current.filter(item => item.parentId === groupId && item.id !== nodeId).length === 0
    applyNodes(current => [
      ...current
        .filter(item => !(lastMember && item.id === groupId))
        .map(item => (item.id === nodeId
          ? { ...item, parentId: undefined, extent: undefined, position: { x: item.position.x + origin.x, y: item.position.y + origin.y } }
          : item)),
    ])
    if (lastMember) deletedNodesRef.current.set(groupId, Date.now())
    persist()
  }, [applyNodes, deletedNodesRef, notify, persist])

  // S11/M3 菜单通用数据通道：合并 data 补丁（locked/tint/collapsed/agentPreset…）并持久化。
  // locked 同步改 draggable（锁定=不可拖）；清空值（''）删键，落盘不残留。
  const patchNodeData = useCallback((id, patch) => {
    applyNodes(current => current.map(node => {
      if (node.id !== id) return node
      const data = { ...node.data, ...patch }
      for (const key of Object.keys(patch)) {
        if (patch[key] === '' || patch[key] === undefined) delete data[key]
      }
      return { ...node, data, ...('locked' in patch ? { draggable: patch.locked !== true } : {}) }
    }))
    persist()
  }, [applyNodes, persist])

  // P23/B4 卡片/容器缩放：拖动中只改本地（60fps 每帧 PUT 不可接受），松手 commitCanvas 一次落盘。
  // patch: { style?: {width?, height?}, cardWidth?: number, cardHeight?: number|null }
  // ——style 用于容器（RF group 惯例），cardWidth/cardHeight 用于普通卡（B4 两轴）；
  // cardHeight 传 null=清掉锁高（只调宽没碰高度时回到内容自适应）。
  const resizeNodeLocal = useCallback((id, patch) => {
    applyNodes(current => current.map(node => {
      if (node.id !== id) return node
      const next = { ...node }
      if (patch.style !== undefined) next.style = { ...(node.style ?? {}), ...patch.style }
      if (patch.cardWidth !== undefined || patch.cardHeight !== undefined) {
        const data = { ...(node.data ?? {}) }
        if (patch.cardWidth !== undefined) data.cardWidth = patch.cardWidth
        if (patch.cardHeight !== undefined) {
          if (patch.cardHeight === null) delete data.cardHeight
          else data.cardHeight = patch.cardHeight
        }
        next.data = data
      }
      return next
    }))
  }, [applyNodes])
  const commitCanvas = useCallback(() => { persist() }, [persist])

  // 解散容器：选中组展开，成员换算回绝对坐标。
  // P27：解散=显式删除容器——容器节点必须进墓碑，否则 2s 轮询 mergeCanvas 并集把 host
  // 旧态容器并回来「复活」（removeFromContainer 的 lastMember 路径早有墓碑，本路径漏了）。
  const dissolveContainer = useCallback(() => {
    const groups = nodesRef.current.filter(node => node.type === 'group' && node.selected === true)
    if (groups.length === 0) return
    const origins = new Map(groups.map(group => [group.id, group.position]))
    const groupIds = new Set(groups.map(group => group.id))
    for (const group of groups) deletedNodesRef.current.set(group.id, Date.now())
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
  }, [applyNodes, deletedNodesRef, persist])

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
  // S17-E' 任意文件导入（裸画布主线）：不限扩展名，选中即复制进项目再登记成卡片。
  // 目标目录由 host 判定：媒体项目 → 01_素材/外部导入/；中性裸画布 → 文件/外部导入/。
  // 预览能力沿用资产卡（图片/视频/音频/文本内嵌，其它类型给路径 + 系统打开）。
  const importAnyFile = useCallback(async () => {
    try {
      const picked = await pickAnyFile()
      if (picked?.ok === false && picked?.error !== undefined) { notify(picked.error); return }
      if (picked?.ok !== true || typeof picked.path !== 'string' || picked.path === '') return
      let filePath = picked.path
      let imported = false
      try {
        const result = await postImportAsset({ cwd: cwd ?? undefined, path: picked.path, neutral: true })
        if (result?.ok === true && typeof result.abs === 'string' && result.abs !== '') { filePath = result.abs; imported = true }
      } catch { /* 复制失败退回原路径（仍可预览/打开） */ }
      const rect = wrapperRef.current?.getBoundingClientRect()
      const center = rect
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
        : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
      const id = nextSimpleId(nodesRef.current, 'asset')
      deletedNodesRef.current.delete(id)
      applyNodes([...nodesRef.current, {
        id,
        type: 'asset',
        position: rf.screenToFlowPosition(center),
        data: { path: filePath },
      }])
      persist()
      notify(imported ? '文件已导入项目并建卡' : '文件已建卡（未复制进项目，仅引用原路径）')
    } catch (error) {
      notify(error?.message ?? '文件导入失败')
    }
  }, [applyNodes, cwd, deletedNodesRef, notify, persist, rf])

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


  // S11/M1 批注写回后同步 episode（annotations/rev），镜头卡 chips 与工具侧同源刷新
  const syncAnnotations = useCallback(next => {
    const base = episodeRef.current
    if (base === null) return
    onEpisodeSync({
      ...base,
      annotations: Array.isArray(next?.annotations) ? next.annotations : base.annotations,
      rev: Number.isSafeInteger(next?.rev) ? next.rev : base.rev,
    })
  }, [onEpisodeSync])

  // 批注冲突回读（409）：取最新列表后提示重试，与画布其余 409 提示口径一致
  const onAnnotationConflict = useCallback(async () => {
    try {
      syncAnnotations(await fetchAnnotations(cwd ?? undefined))
    } catch { /* 轮询会兜底重取 */ }
    notify('刚才有人改了，请重试')
  }, [cwd, notify, syncAnnotations])

  // 增：走 POST 单条端点（host 按句号补锚定三件套）；改/解决走 PUT 全量（commitAnnotations）
  const submitAnnotation = useCallback(async annotation => {
    if (episode === null) { notify('episode 还没加载好，稍后再试'); return }
    try {
      const body = await postAnnotation(episode.rev, annotation, cwd)
      syncAnnotations(body)
    } catch (error) {
      if (error?.conflict === true) await onAnnotationConflict()
      else notify(`批注保存失败：${error?.message ?? error}`)
    }
  }, [cwd, episode, notify, onAnnotationConflict, syncAnnotations])

  const commitAnnotations = useCallback(async mutate => {
    if (episode === null) { notify('episode 还没加载好，稍后再试'); return }
    try {
      const next = await putAnnotations(episode.rev, mutate([...(episode.annotations ?? [])]), cwd)
      syncAnnotations(next)
    } catch (error) {
      if (error?.conflict === true) await onAnnotationConflict()
      else notify(`批注保存失败：${error?.message ?? error}`)
    }
  }, [cwd, episode, notify, onAnnotationConflict, syncAnnotations])

  const resolveAnnotation = useCallback(id => {
    commitAnnotations(list => list.map(item => (item?.id === id ? { ...item, resolved: true } : item)))
  }, [commitAnnotations])

  // S11/M1 阶段视图浮层：镜头卡=本期逐字稿（focusStart 定位该句）；产物卡=按 rel 回查产物 id
  const openStageView = useCallback(node => {
    if (node?.type === 'shot') {
      const rxx = typeof node.data?.rxx === 'string' ? node.data.rxx : ''
      const start = Number.parseInt(rxx.replace(/^R/i, ''), 10)
      setStageView({
        artifactId: '',
        title: rxx !== '' ? `本期逐字稿 · ${rxx}` : '本期逐字稿',
        focusStart: Number.isSafeInteger(start) && start > 0 ? start : null,
      })
      return
    }
    if (node?.type === 'artifact') {
      const rel = typeof node.data?.rel === 'string' ? node.data.rel : ''
      const entry = (Array.isArray(episodeRef.current?.artifacts) ? episodeRef.current.artifacts : [])
        .find(item => item?.rel === rel)
      if (entry === undefined || typeof entry.id !== 'string' || entry.id === '') {
        notify('产物档案缺失，无法逐句批注')
        return
      }
      setStageView({ artifactId: entry.id, title: entry.title ?? '产物', focusStart: null })
      return
    }
    notify('该元素不支持逐句批注')
  }, [notify])

  // ── B12 画布镜头操作（在此后插入/上移/下移）──
  // POST /deepboard-dev/api/script/op（host 按 rows 精确映射迁移 cards/批注/画布卡并落盘），
  // 成功后本地对镜头卡改名（id=rxx）+边 from/to 同步——mergeCanvas 是并集语义，
  // 不改本地旧 id 卡会在 2s 轮询里复活成双份；新插卡本地同步补建（立即反馈）。
  const scriptOp = useCallback(async (no, type, extra = {}) => {
    try {
      const body = await postScriptOp({ cwd: cwd ?? undefined, op: { type, no, ...extra } })
      if (body?.ok !== true) { notify(body?.error ?? '镜头操作失败'); return false }
      if (body?.unchanged === true) {
        notify(type === 'up' ? `${no} 已是第一个镜头` : `${no} 已是最后一个镜头`)
        return false
      }
      const remap = new Map(Object.entries(body.remap ?? {}))
      if (remap.size > 0) {
        // 墓碑对齐（P27 同款防复活）：旧 id 挡住 in-flight 轮询快照里的旧卡/旧边回流；
        // 新 id 放行（后续调序可能把编号换回来，不删墓碑会吞卡）。
        for (const [oldId, newId] of remap) {
          if (oldId === newId) continue
          deletedNodesRef.current.set(oldId, Date.now())
          deletedNodesRef.current.delete(newId)
        }
        applyNodes(nodesRef.current.map(node => (node.type === 'shot' && remap.has(node.id)
          ? { ...node, id: remap.get(node.id), data: { ...node.data, rxx: remap.get(node.id) } }
          : node)))
        applyEdges(edgesRef.current.map(edge => {
          const source = remap.has(edge.source) ? remap.get(edge.source) : edge.source
          const target = remap.has(edge.target) ? remap.get(edge.target) : edge.target
          if (source === edge.source && target === edge.target) return edge
          deletedEdgesRef.current.add(`${edge.source}->${edge.target}`) // 旧键挡复活
          deletedEdgesRef.current.delete(`${source}->${target}`) // 新键放行（重连同款口径）
          return { ...edge, id: `e:${source}->${target}:${edgeSeq++}`, source, target }
        }))
      }
      // insert-after：本地补新卡（参照行卡右侧落位；画布没参照卡时交给 2s 轮询并屏）
      const createdNo = typeof body.createdNo === 'string' ? body.createdNo : ''
      if (createdNo !== '') {
        const newRows = Array.isArray(body.rows) ? body.rows : []
        const createdIndex = newRows.findIndex(row => row.no === createdNo)
        const afterNo = createdIndex > 0 ? newRows[createdIndex - 1]?.no : undefined
        const afterNode = afterNo !== undefined ? nodesRef.current.find(item => item.id === afterNo) : undefined
        if (afterNode !== undefined) {
          deletedNodesRef.current.delete(createdNo) // 显式新建：墓碑放行（同名旧墓碑会吞新卡）
          applyNodes([...nodesRef.current, {
            id: createdNo,
            type: 'shot',
            position: planNodeRightOf(nodesRef.current, afterNode),
            data: { rxx: createdNo },
          }])
        }
      }
      persist()
      notify(createdNo !== '' ? `已在 ${no} 后插入 ${createdNo}，后续镜头顺延` : type === 'up' ? `${no} 已上移` : `${no} 已下移`)
      return true
    } catch (error) {
      notify(error?.message ?? '镜头操作失败')
      return false
    }
  }, [applyEdges, applyNodes, cwd, deletedEdgesRef, deletedNodesRef, notify, persist])
  // 「在此后插入镜头」输入浮层：{ afterNo, section, busy } | null；确认后调 scriptOp（失败保留浮层可重试）
  const [insertShot, setInsertShot] = useState(null)

  // C2 本轮口径：画布发起的 prompt 在发送瞬间记录时刻（按实际目标会话记，含回退目标），
  // 抽屉按 time >= 该时刻切「本轮」；页面刷新后无记录，回退最后一个 turn。
  const lastCanvasPromptAt = useCallback(sessionId => lastCanvasPromptAtRef.current.get(sessionId) ?? null, [])
  // B13 发送落点反馈：发送成功必须给「发到哪了」的 toast——绑定缺失/失效回退到当前会话、
  // 目标会话正在运行（prompt 排队）都要显性说，不再静默关浮层=「点了发送没反应」。
  const sendViaBridge = useCallback((text, boundSessionId) => {
    const target = sessionTarget(ctx, boundSessionId)
    if (target !== null) lastCanvasPromptAtRef.current.set(target.id, Date.now())
    return sendPrompt(ctx, text, { boundSessionId }).then(sent => {
      notify(sent.fallback === true
        ? `已发送到当前会话 ${sent.sessionId}（原绑定已失效/缺失，建议重新绑定）`
        : sent.queued === true
          ? `已发送：会话 ${sent.sessionId}（正在运行，本轮结束后排队处理）`
          : `已发送到会话 ${sent.sessionId}`)
    }).catch(error => { notify(error?.message ?? '发送失败'); throw error })
  }, [ctx, lastCanvasPromptAt, notify])

  // B1 回复落画布：轮询时钟每拍扫待推送会话——快照与会话消息双重确认空闲后，取本轮最后一条
  // assistant 消息 = 最终回复，POST /deepboard-dev/api/push-reply 落成文本产物卡（host 写盘+
  // 连线发起卡，2s 轮询自动并屏）。S17-A：泵挂 poll-clock 订阅（不再经 pollTick state 整树重渲染）。
  // 防早推双保险：snapshot.running 与 readConversation().running 任一为 true 都继续等；本轮还没有
  // assistant 消息=运行未起或仍在跑，同样留待下轮 tick。会话失效（重启/删除）则放弃该条 pending。
  const pumpReplyPush = useCallback(() => {
    if (pendingReplyPushRef.current.size === 0 || replyPushBusyRef.current === true) return
    const snapshot = ctx?.sessions?.list?.getSnapshot?.()
    if (snapshot?.byId === undefined) return
    for (const [sessionId, pending] of pendingReplyPushRef.current) {
      const state = snapshot.byId[sessionId]
      if (state === undefined) { pendingReplyPushRef.current.delete(sessionId); continue }
      if (state.running === true) continue
      replyPushBusyRef.current = true
      void (async () => {
        try {
          const result = await readConversation(ctx, sessionId)
          if (result?.running === true) return
          const round = thisRoundMessages(Array.isArray(result?.messages) ? result.messages : [], pending.promptAt)
          const final = [...round].reverse().find(item => item.role === 'assistant')
          if (final === undefined || typeof final.text !== 'string' || final.text.trim() === '') return
          const res = await fetch('/deepboard-dev/api/push-reply', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ cwd: cwd ?? undefined, sessionId, nodeId: pending.nodeId, text: final.text }),
          })
          if (res.ok !== true) throw new Error(`HTTP ${res.status}`)
          pendingReplyPushRef.current.delete(sessionId)
          notify('AI 最终回复已落画布：文本卡连在发起卡旁')
        } catch { /* 网络抖动/端点失败：保留 pending，下轮 tick 重试 */ } finally {
          replyPushBusyRef.current = false
        }
      })()
      break // 一次 tick 只处理一个会话，其余下轮 tick 接力
    }
  }, [ctx, cwd, notify])
  // 挂载即泵一次（保持原 pollTick 依赖 effect 的首跑口径），此后每拍经时钟扇入
  useEffect(() => {
    pumpReplyPush()
    return pollClockRef.current.subscribe(pumpReplyPush)
  }, [pumpReplyPush])

  // 发送前弹预览浮层：可编辑，发送按编辑后的文本；取消/失败让按钮态复位。
  // overview（C1 输入全貌）非空时浮层走双栏可视化：左=指令/技能/连线清单，右=每路连线一张卡；发送仍走 buildAiNodePrompt 产物。
  // S11/M3 只看不发：send 缺省（非函数）=只读预览态，动作区只剩「关闭」，关闭视为正常 resolve。
  // B13/B16：target=发送落点（预览里明示「发到哪个会话」）；overview 携带技能换绑通道（skillId/skills/onSkillChange）。
  const openPromptPreview = useCallback(({ text, send, overview = null, target = null }) => new Promise((resolve, reject) => {
    const viewOnly = typeof send !== 'function'
    setPromptPreview({
      text,
      overview,
      target,
      onSend: viewOnly ? null : async finalText => {
        try {
          await send(finalText)
          resolve(true)
          setPromptPreview(null)
        } catch (error) {
          reject(error)
          throw error
        }
      },
      onCancel: () => {
        setPromptPreview(null)
        if (viewOnly) resolve(true)
        else reject(new Error('已取消'))
      },
    })
  }), [])

  // B16 技能换绑：输入全貌技能框下拉直接改绑该 AI 卡会话的技能（conv.skill，与绑定向导同落点：
  // 同一 conversation id 重写 skill 字段），一步换技能发送即生效，免开绑定向导。
  // attachedSkills（palette 挂载）是 canvas-core 分支的 S16-D 产物，正式分支无——并入后再升级下拉版。
  const changeAiSkill = useCallback(async (nodeId, skillId) => {
    const node = nodesRef.current.find(item => item.id === nodeId)
    const convId = typeof node?.data?.conversation === 'string' && node.data.conversation !== '' ? node.data.conversation : ''
    if (convId === '') { notify('该 AI 卡未绑定会话：先「绑定会话」再换技能'); return false }
    const conv = (episodeRef.current?.conversations ?? []).find(item => item.id === convId)
    if (conv === undefined) { notify('会话绑定档案缺失，请重新「绑定会话」'); return false }
    try {
      const body = await postConversation({
        cwd: cwd ?? undefined,
        conversation: { id: conv.id, sessionId: conv.sessionId, title: conv.title, role: conv.role, skill: skillId },
      })
      if (episodeRef.current !== null) {
        onEpisodeSync({ ...episodeRef.current, conversations: body.conversations ?? [], rev: body.episodeRev })
      }
      const label = skills.find(item => item.id === skillId)?.label
      notify(skillId === '' ? '已切回「不指定技能」，发送即生效' : `技能已换绑：${label ?? skillId}，发送即生效`)
      return true
    } catch (error) {
      notify(error?.message ?? '技能换绑失败')
      return false
    }
  }, [cwd, notify, onEpisodeSync, skills])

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
      // B14：导入只导数据不推进阶段——提示用户阶段入口在侧栏
      notify(`已导入 ${(body.episode?.script?.rows ?? []).length} 个镜头（阶段未变；要写画面设计先在侧栏推进阶段）`)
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
      // B14 阶段边界：镜头卡路径同源注入（S17-D 起随包门控+单行压缩版）
      stagePack: stagePackEnabled === true ? stagePackOf(episode?.stages) : null,
      // S17-D 剧本注入：镜头卡发起同享绑定包剧本（最高优先级段）
      playbook: boundPlaybook?.playbook ?? null,
      playbookName: boundPlaybook?.packName ?? '',
    })
    // B13 落点：镜头卡走整期会话；未绑定整期会话时 sessionTarget 会回退当前打开的会话——
    // 预览里明示落点+发送后 toast，不再静默。落点信息算好传给浮层。
    const target = sessionTarget(ctx, episode?.session?.id)
    return openPromptPreview({
      text: promptText,
      send: finalText => sendViaBridge(finalText, episode?.session?.id),
      target,
    })
  }, [boundPlaybook, ctx, cwd, episode, openPromptPreview, rows, sendViaBridge, stagePackEnabled])

  // S11/M3 拆分：组装 AI 卡输入（processAiNode 发送 / 查看输入全貌只读 共用）。
  // 统一读 episodeRef.current（技能快建等场景 conversation 刚落库、episode prop 还没流回来的兜底）；
  // conversationOverride：技能快建刚建好的会话对象直达，不等轮询。
  const assembleAiNode = useCallback(async (id, { conversationOverride = null } = {}) => {
    if (episodeRef.current === null) throw new Error('episode 还没加载好')
    const episode = episodeRef.current
    const node = nodesRef.current.find(item => item.id === id)
    const instruction = (node?.data?.instruction ?? '').trim()
    const incoming = edgesRef.current.filter(edge => edge.target === id)
    if (node === undefined || (instruction === '' && incoming.length === 0)) {
      const reason = '先写一句要求，或从上游连入至少一条素材'
      notify(`还不能处理：${reason}`)
      throw new Error(reason)
    }
    // 文本素材全文内联要走 /deepboard-dev/api/file（3s 超时回退路径行），收集为 async。
    // N1 图卡段：collectAiMaterials 链路现拉画布邻域快照（graphCard），随组装链进 prompt 与输入全貌浮层。
    const { perInput, promptMaterials, skipped, graphCard } = await collectAiMaterials({ id, nodes: nodesRef.current, edges: edgesRef.current, episode, cwd })
    if (promptMaterials.length === 0 && instruction === '') {
      notify('还不能处理：上游没有可用素材，请补一句要求')
      throw new Error('上游没有可用素材')
    }
    const conversation = conversationOverride ?? (typeof node.data?.conversation === 'string'
      ? (episode.conversations ?? []).find(item => item.id === node.data.conversation) ?? null
      : null)
    const boundSessionId = conversation?.sessionId ?? episode?.session?.id
    // B16 技能解析：换绑后的技能 id → { id, hint }（清单里查不到的 id 只写 id 不写 hint）
    const skillArgFor = skillId => {
      if (typeof skillId !== 'string' || skillId === '') return null
      const found = skills.find(item => item.id === skillId)
      return { id: skillId, hint: typeof found?.hint === 'string' ? found.hint : '' }
    }
    const skillArg = skillArgFor(conversation?.skill ?? '')
    // S16-D 能力挂载：卡上 attachedPacks/attachedSkills（包/技能 id 数组）→ 清单反查名称/描述/提示
    //（清单未含的 id（包目录已删等）静默跳过，不注入也不报错）。
    const packById = new Map(packs.map(pack => [pack.id, pack]))
    const attachedPacksArg = (Array.isArray(node.data?.attachedPacks) ? node.data.attachedPacks : [])
      .map(id => packById.get(id))
      .filter(pack => pack !== undefined)
      .map(pack => ({ id: pack.id, name: pack.name, description: typeof pack.description === 'string' ? pack.description : '' }))
    const attachedSkillsArg = (Array.isArray(node.data?.attachedSkills) ? node.data.attachedSkills : [])
      .map(id => skills.find(item => item?.id === id))
      .filter(item => item !== undefined)
      .map(item => ({ id: item.id, hint: typeof item.hint === 'string' ? item.hint : '' }))
    // S12-R0-3 阶段资产包 → S17-D/R0-8 随包门控：仅媒体包+episode 来源（stagePackEnabled）注入
    //（两行指路版）；包自管阶段/未绑=不注入（媒体阶段规矩归媒体包，剧本归绑定包）。
    // 阶段推荐已退出 prompt（palette ⭐ 徽章保留视觉推荐）。
    const stagePack = stagePackEnabled === true ? stagePackOf(episode?.stages) : null
    // C1.4 结构化组装：每路输入块带「本路要求」（实时读边上的 note，重组时取最新编辑）。
    // S11/M2 挂回自动带批注：边注为空时用该路产物的批注摘要兜底（mergeWireNote，边注编辑优先）。
    const noteOfEdge = edgeId => {
      const edge = edgesRef.current.find(item => item.id === edgeId)
      return typeof edge?.data?.note === 'string' ? edge.data.note : ''
    }
    const toWires = () => perInput.map(entry => ({
      kind: entry.kind,
      title: entry.title,
      body: entry.body,
      note: mergeWireNote(noteOfEdge(entry.edgeId), entry.annoNote),
    }))
    const artifactList = Array.isArray(episode.artifacts) ? episode.artifacts : []
    const promptText = buildAiNodePrompt({
      instruction,
      materials: promptMaterials,
      wires: toWires(),
      skipped,
      projectCwd: cwd,
      skill: skillArg,
      stagePack,
      sourceNodeId: id,
      artifacts: artifactList,
      graphCard,
      attachedPacks: attachedPacksArg,
      attachedSkills: attachedSkillsArg,
      // S17-D 剧本注入：绑定包 playbook（最高优先级段）
      playbook: boundPlaybook?.playbook ?? null,
      playbookName: boundPlaybook?.packName ?? '',
    })
    // 输入全貌浮层里改指令/换技能：仍经 buildAiNodePrompt 重组（素材不变），发送内容始终是组装产物。
    // B16：rebuild 第二参=浮层下拉当前选的技能 id（换绑后重组 prompt，技能指令跟着变）。
    const rebuild = (nextInstruction, nextSkillId) => buildAiNodePrompt({
      instruction: nextInstruction,
      materials: promptMaterials,
      wires: toWires(),
      skipped,
      projectCwd: cwd,
      skill: skillArgFor(typeof nextSkillId === 'string' ? nextSkillId : conversation?.skill ?? ''),
      stagePack,
      sourceNodeId: id,
      artifacts: artifactList,
      graphCard,
      attachedPacks: attachedPacksArg,
      attachedSkills: attachedSkillsArg,
      playbook: boundPlaybook?.playbook ?? null,
      playbookName: boundPlaybook?.packName ?? '',
    })
    return {
      promptText,
      overview: {
        instruction,
        skillLabel: conversation?.skill ?? '',
        // B16 技能框可交互：下拉清单+当前值+换绑回调（conversation 为空=未绑定会话，下拉置灰）
        skillId: conversation?.skill ?? '',
        skills,
        canRebindSkill: conversation !== null,
        onSkillChange: skillId => changeAiSkill(id, skillId),
        // N1 图卡段：浮层左栏只读展示 AI 将收到的画布邻域（发送前现拉的快照）
        graphCard,
        // perInput 附带当前边注初值（空边注时含批注摘要）：浮层「本路要求」编辑框以此为初始显示
        perInput: perInput.map(entry => ({ ...entry, note: mergeWireNote(noteOfEdge(entry.edgeId), entry.annoNote) })),
        rebuild,
      },
      boundSessionId,
      conversation,
    }
  }, [boundPlaybook, changeAiSkill, cwd, notify, packs, skills, stagePackEnabled])

  const processAiNode = useCallback(async (id, options = {}) => {
    const { promptText, overview, boundSessionId, conversation } = await assembleAiNode(id, options)
    clearDirty(id) // N1 发起处理即熄脏点（现拉已是最新；lastSync 同刻登记）
    // 发起处理前登记来源元素（fire-and-forget）：host 记 sessionId->nodeId，AI 产物回写时自动连线兜底。
    postLastSource({ cwd, sessionId: boundSessionId, nodeId: id })
    setLastSourceId(id) // 挂回兜底同步：本卡即最近发起元素
    // B13 落点明示：预览顶部显示「发到哪个会话」；发送成功/回退/排队由 sendViaBridge toast 兜底
    const target = sessionTarget(ctx, boundSessionId)
    return openPromptPreview({
      text: promptText,
      overview,
      target,
      send: async finalText => {
        await sendViaBridge(finalText, boundSessionId)
        lastPromptByAiRef.current.set(id, finalText) // S11/M3 重跑上一轮的数据源（发送成功才记）
        if (conversation !== null) touchConversation({ cwd: cwd ?? undefined, id: conversation.id }).catch(() => {})
        // B1 回复落画布：登记待推送——按实际目标会话记（含回退目标），空闲后最终回复自动落成文本产物卡
        const targetSession = sessionTarget(ctx, boundSessionId)
        if (targetSession !== null) {
          pendingReplyPushRef.current.set(targetSession.id, { nodeId: id, promptAt: lastCanvasPromptAtRef.current.get(targetSession.id) ?? Date.now() })
        }
      },
    })
  }, [assembleAiNode, clearDirty, ctx, cwd, openPromptPreview, sendViaBridge])

  // S11/M3 查看输入全貌（只看不发）：同一套组装，浮层切只读态；不可组装时 assembleAiNode 已 notify 过原因。
  const viewAiOverview = useCallback(async id => {
    try {
      const { promptText, overview } = await assembleAiNode(id)
      await openPromptPreview({ text: promptText, overview: { ...overview, viewOnly: true }, send: null })
    } catch { /* 只读查看：组装失败的提示已在 assembleAiNode 给出 */ }
  }, [assembleAiNode, openPromptPreview])

  // 🔨 用技能处理（菜单技能选择器回调）：自动建 AI 卡 + 新会话绑定该技能 + 连线本元素 + 打开输入全貌预览（可编辑后发送）。
  const runWithSkill = useCallback(async (sourceId, skillId) => {
    const source = nodesRef.current.find(item => item.id === sourceId)
    if (source === undefined) { notify('该元素已不在画布上'); return }
    const position = planNodeRightOf(nodesRef.current, source)
    const id = nextSimpleId(nodesRef.current, 'ai')
    deletedNodesRef.current.delete(id) // 显式重建：墓碑放行
    applyNodes([...nodesRef.current, { id, type: 'ai', position, data: { instruction: '' } }])
    deletedEdgesRef.current.delete(`${sourceId}->${id}`)
    applyEdges([...edgesRef.current, { id: `e:${sourceId}->${id}:${edgeSeq++}`, source: sourceId, target: id, type: 'studio' }])
    markDirty([sourceId, id]) // N1 连线增 → 两端 AI 卡亮脏点
    persist()
    // 新会话（Agent 预设暂不指定，走宿主默认）+ 技能绑定：与绑定向导「新建会话」同一通道
    let conversation = null
    try {
      const sessionId = await ctx.sessions.create(cwd ? { cwd } : {})
      const convId = `conv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
      conversation = {
        id: convId,
        sessionId,
        title: `Studio · ${episodeRef.current?.title ?? '一期'}`,
        role: '画面设计',
        skill: skillId,
      }
      const body = await postConversation({ cwd: cwd ?? undefined, conversation })
      if (episodeRef.current !== null) {
        onEpisodeSync({ ...episodeRef.current, conversations: body.conversations ?? [conversation], rev: body.episodeRev })
      }
      applyNodes(current => current.map(item => (item.id === id ? { ...item, data: { ...item.data, conversation: convId } } : item)))
      persist()
    } catch {
      conversation = null
      notify('新建会话失败：已创建未绑定的 AI 卡，可手动「绑定会话」后再处理')
    }
    notify(`已建 ${id}（技能 ${skillId.split(':').pop()}）并连线本元素，请在预览中补一句要求`)
    try {
      // conversationOverride 直达刚建的会话：不等 episode prop 流回，技能指令必进 prompt
      await processAiNode(id, { conversationOverride: conversation })
    } catch { /* 用户取消预览 */ }
  }, [applyEdges, applyNodes, ctx, cwd, deletedEdgesRef, deletedNodesRef, markDirty, notify, onEpisodeSync, persist, processAiNode])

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

  // 镜头卡批注计数 chips：只统计本期逐字稿（artifactId=''）的未决批注——句号经 rows 映射回 Rxx；
  // B15 画面设计引文批注（target.rxx）直指镜头号。类目键回英文 kind（复用 anno-* 配色 class），
  // 产物批注（artifactId 非空）不挂镜头卡。
  const annoCounts = useMemo(() => {
    const counts = {}
    const rowsList = episode?.script?.rows ?? []
    for (const item of episode?.annotations ?? []) {
      if (item?.target?.artifactId !== '' || item?.resolved === true) continue
      let no
      if (typeof item?.target?.rxx === 'string' && item.target.rxx !== '') {
        no = item.target.rxx
      } else {
        const start = item?.target?.selector?.start
        no = Number.isSafeInteger(start) && start >= 1 && start <= rowsList.length ? rowsList[start - 1]?.no : undefined
      }
      if (typeof no !== 'string') continue
      const kind = TYPE_TO_KIND[item?.body?.type] ?? 'comment'
      const perRxx = counts[no] ?? (counts[no] = {})
      perRxx[kind] = (perRxx[kind] ?? 0) + 1
    }
    return counts
  }, [episode?.annotations, episode?.script?.rows])

  const selectedCount = useMemo(() => nodes.reduce((sum, node) => sum + (node.selected === true ? 1 : 0), 0), [nodes])
  const hasSelectedGroup = useMemo(() => nodes.some(node => node.selected === true && node.type === 'group'), [nodes])
  // S16-D palette 挂载目标：选中节点里的第一张 AI 卡（多选时取第一张；没有则 palette 只浏览不挂载）
  const selectedAi = useMemo(() => nodes.find(node => node.selected === true && node.type === 'ai') ?? null, [nodes])
  // S16-E 阶段推荐：当前活跃阶段 key（palette ⭐ 徽章数据源；组包提示行在 assembleAiNode 按
  // episodeRef.current 同口径现算——两处都吃 activeStageKeyOf 单一口径）
  const activeStage = useMemo(() => activeStageKeyOf(episode?.stages), [episode?.stages])

  // S16-D 挂载：把能力包/技能挂到指定 AI 卡（data.attachedPacks/attachedSkills 字符串数组，幂等去重）。
  // 走 patchNodeData 通用通道（合并 data + persist 落盘）；下次组装 prompt 时经清单反查注入。
  const attachCapability = useCallback((aiId, kind, id) => {
    const node = nodesRef.current.find(item => item.id === aiId)
    if (node === undefined) { notify('该 AI 卡已不在画布上'); return }
    const key = kind === 'pack' ? 'attachedPacks' : 'attachedSkills'
    const current = Array.isArray(node.data?.[key]) ? node.data[key] : []
    if (current.includes(id)) { notify('已挂载过'); return }
    patchNodeData(aiId, { [key]: [...current, id] })
    notify(kind === 'pack' ? `能力包已挂到 ${aiId}（下次处理生效）` : `技能已挂到 ${aiId}（下次处理生效）`)
  }, [notify, patchNodeData])

  // ── S11/M3 注册表菜单：env 组装 + 动作派发 ──

  // 菜单目标元素（渲染期按 ctxMenu 解析；actions 内一律读 nodesRef/edgesRef 兜最新态）
  const menuNode = ctxMenu?.kind === 'node' ? nodes.find(item => item.id === ctxMenu.id) ?? null : null
  const menuEdge = ctxMenu?.kind === 'edge' ? edges.find(item => item.id === ctxMenu.id) ?? null : null

  // 注册表 env：元素状态快照（buildMenu 纯函数消费，单测同构）
  const menuEnv = useMemo(() => {
    if (ctxMenu === null) return null
    if (ctxMenu.kind === 'edge') return { kind: 'edge' }
    // B18 空白处菜单：pasteReady=剪贴板有卡（「粘贴」项启用态）
    if (ctxMenu.kind === 'pane') return { kind: 'pane', pasteReady: clipHasContent }
    const type = menuNode?.type ?? ''
    const art = typeof menuNode?.data?.art === 'string' ? menuNode.data.art : ''
    const entry = type === 'artifact' ? artifactEntryOf(menuNode) : null
    const parentId = typeof entry?.derivedFrom === 'string' ? entry.derivedFrom : ''
    const parent = entry !== null && parentId !== ''
      ? (Array.isArray(episodeRef.current?.artifacts) ? episodeRef.current.artifacts : []).find(item => item?.id === parentId) ?? null
      : null
    return {
      kind: 'node',
      type,
      node: menuNode,
      locked: menuNode?.data?.locked === true,
      tint: typeof menuNode?.data?.tint === 'string' ? menuNode.data.tint : '',
      collapsed: menuNode?.data?.collapsed === true,
      // B3 重命名口径：容器+产物卡（有标题展示面的卡类）；锁定不可改名
      renamable: (type === 'group' || type === 'artifact') && menuNode?.data?.locked !== true,
      hasPath: absPathOf(menuNode) !== '',
      // P30/P32：产物卡、镜头卡可删（与 hover 🗑/Delete 键同口径）
      deletable: ['sticky', 'text', 'asset', 'ai', 'artifact', 'shot'].includes(type),
      // B18 可复制卡种（白名单在 clipboard.js，与序列化同源）：镜头卡/容器/网页卡不给复制项
      copyable: COPYABLE_TYPES.has(type),
      annotatable: type === 'shot' || (type === 'artifact' && (art === 'text' || art === 'transcript')),
      // P31 挂回口径独立于逐句批注：一切产物卡+镜头卡都能挂（视频等媒体产物同样要能续聊/迭代）
      hangable: type === 'shot' || type === 'artifact',
      // B12 镜头操作置灰口径：首行/末行（rows 顺序即镜头顺序）
      isFirstShot: type === 'shot' && rows[0]?.no === (menuNode?.data?.rxx ?? menuNode?.id),
      isLastShot: type === 'shot' && rows[rows.length - 1]?.no === (menuNode?.data?.rxx ?? menuNode?.id),
      isArtifact: type === 'artifact',
      isTextArt: art === 'text' || art === 'transcript',
      hasPreviousVersion: parent !== null,
      // S13-T3 晋升一等动作：产物在 episode 登记过（能按 rel 回查到条目）才可晋升
      promotable: entry !== null,
      inContainer: typeof menuNode?.parentId === 'string' && menuNode.parentId !== '',
      hangBackSourceId: menuNode !== null ? hangBackSourceIdOf(menuNode) : '',
      bound: typeof menuNode?.data?.conversation === 'string' && menuNode.data.conversation !== '',
      presets: agentPresets,
    }
  }, [absPathOf, agentPresets, artifactEntryOf, clipHasContent, ctxMenu, hangBackSourceIdOf, menuNode, rows])
  const menuItems = useMemo(() => (menuEnv === null ? [] : buildMenu(menuEnv)), [menuEnv])

  // 菜单动作派发：item.id → 动作（children 项带 swatch/value）。异步动作 fire-and-forget，失败 notify。
  const runMenuAction = useCallback(item => {
    const node = ctxMenu?.kind === 'node' ? nodesRef.current.find(n => n.id === ctxMenu.id) ?? null : null
    const edge = ctxMenu?.kind === 'edge' ? edgesRef.current.find(e => e.id === ctxMenu.id) ?? null : null
    switch (item.id) {
      case 'open-path': {
        const abs = absPathOf(node)
        if (abs === '') { notify('该元素没有已登记的文件路径'); return }
        postOpenPath({ cwd: cwd ?? undefined, path: abs })
          .then(() => notify('已在系统中打开'))
          .catch(error => notify(error?.message ?? '系统打开失败'))
        return
      }
      case 'copy-path': {
        const abs = absPathOf(node)
        if (abs === '') { notify('该元素没有已登记的文件路径'); return }
        navigator.clipboard?.writeText(abs)
          .then(() => notify('绝对路径已复制'))
          .catch(() => notify('复制失败：剪贴板不可用'))
        return
      }
      case 'toggle-lock': {
        const locked = node?.data?.locked === true
        patchNodeData(node.id, { locked: !locked })
        notify(locked ? '已解锁：恢复拖动与删除' : '已锁定：不可拖动、不可删除')
        return
      }
      case 'set-tint': {
        const value = typeof item.value === 'string' ? item.value : (typeof item.swatch === 'string' ? item.swatch : '')
        patchNodeData(node.id, { tint: value })
        return
      }
      case 'toggle-collapse':
        patchNodeData(node.id, { collapsed: node?.data?.collapsed !== true })
        return
      case 'delete':
        deleteNodeById(node.id)
        return
      case 'copy': {
        // B18 复制（右键=单卡口径，与 Ctrl+C 选中态同一条序列化路：内存+localStorage 双写）
        copyNodes([node])
        return
      }
      case 'paste': {
        // B18 粘贴（右键空白处）：落点跟随鼠标位置，跨项目过滤由 pasteNodes 统一处理
        pasteNodes(clipRef.current, rf.screenToFlowPosition({ x: ctxMenu.x, y: ctxMenu.y }))
        return
      }
      case 'annotate':
        openStageView(node)
        return
      case 'hangback-copy':
        hangBackAi(node, 'copy')
        return
      case 'hangback-new':
        hangBackAi(node, 'new')
        return
      case 'insert-shot-after': {
        // B12 在此后插入镜头：弹迷你输入浮层（口播必填+画面可选），分节沿用参照行
        const row = rows.find(item => item.no === node.id)
        setInsertShot({ afterNo: node.id, section: typeof row?.section === 'string' ? row.section : '', busy: false })
        return
      }
      case 'shot-move-up':
        scriptOp(node.id, 'up')
        return
      case 'shot-move-down':
        scriptOp(node.id, 'down')
        return
      case 'send-to-ai':
        setMenuDialog({ kind: 'ai-target', nodeId: node.id })
        return
      case 'run-with-skill': {
        if (skills.length === 0) { notify('技能清单还没加载好，稍后再试'); return }
        setMenuDialog({ kind: 'skill', nodeId: node.id })
        return
      }
      case 'diff-previous': {
        const { entry, parent } = previousArtifactOf(node)
        if (entry === null || parent === null) { notify('没有上一版（首版或无派生来源）'); return }
        setMenuDialog({ kind: 'diff', payload: null })
        fetchDiffArtifacts(cwd ?? undefined, parent.id, entry.id)
          .then(body => setMenuDialog({ kind: 'diff', payload: body }))
          .catch(error => { setMenuDialog(null); notify(error?.message ?? 'diff 读取失败') })
        return
      }
      case 'rollback': {
        const { entry, parent } = previousArtifactOf(node)
        if (entry === null || parent === null) { notify('已是第一版（或无派生来源），无可回滚'); return }
        const parentTitle = typeof parent.title === 'string' && parent.title !== '' ? parent.title : '产物'
        postRollbackArtifact({ cwd: cwd ?? undefined, artifactId: entry.id, title: `${parentTitle}（回滚）` })
          .then(body => {
            if (body?.episode !== undefined && episodeRef.current !== null) onEpisodeSync(body.episode)
            notify(`已回滚：新增副本 ${body?.artifact?.id ?? ''}（旧版保留，谱系续在原卡之后）`)
          })
          .catch(error => notify(error?.message ?? '回滚失败'))
        return
      }
      case 'pack-container': {
        const selected = new Set(nodesRef.current.filter(n => n.selected === true).map(n => n.id))
        selected.add(node.id)
        // B3：打包前弹命名框（缺省名预填），取消=不打包
        setMenuDialog({
          kind: 'rename',
          title: '打包为容器 · 命名',
          initial: `容器 ${nextSimpleId(nodesRef.current, 'group').replace(/^group/, '')}`,
          packNodes: nodesRef.current.filter(n => selected.has(n.id)),
        })
        return
      }
      case 'rename': {
        // B3 重命名：容器/产物卡改 data.title（走菜单弹层命名框；容器标题双击也能就地改）
        const currentTitle = typeof node?.data?.title === 'string' ? node.data.title : ''
        setMenuDialog({ kind: 'rename', title: '重命名', initial: currentTitle, targetId: node.id })
        return
      }
      case 'unpack-container':
        removeFromContainer(node.id)
        return
      case 'promote': {
        // S13-T3 晋升一等动作：dest 缺省由 host 按类型定（text/transcript→03_草稿，媒体→04_成片），
        // copyFile 保留 02_AI产出 原件；成功后同步 episode（新 promotedFrom 条目落登记）。
        const entry = artifactEntryOf(node)
        if (entry === null) { notify('产物档案缺失，无法晋升'); return }
        postPromoteArtifact({ cwd: cwd ?? undefined, artifactId: entry.id })
          .then(body => {
            if (body?.episode !== undefined && episodeRef.current !== null) onEpisodeSync(body.episode)
            notify(`已晋升到 ${body?.artifact?.rel ?? '成品目录'}（02_AI产出 原件保留）`)
          })
          .catch(error => notify(error?.message ?? '晋升失败'))
        return
      }
      case 'organize-to': {
        // S13-T3 素材归类：host moveFile + 登记跟随；本地节点同步改存新路径——
        // mergeCanvas 是同 id 本地优先，不改本地会在下次 persist 时把旧路径写回盘上（断链复发）。
        const from = absPathOf(node)
        if (from === '') { notify('该素材没有已登记的路径'); return }
        const to = typeof item.value === 'string' ? item.value : ''
        if (to === '') return
        postOrganizeAsset({ cwd: cwd ?? undefined, from, to })
          .then(body => {
            if (body?.ok === true && typeof body.abs === 'string' && body.abs !== '') {
              patchNodeData(node.id, { path: body.abs })
            }
            notify(`已整理进 ${body?.rel ?? to}（登记已跟随）`)
          })
          .catch(error => notify(error?.message ?? '整理失败'))
        return
      }
      case 'organize-cancel':
        return
      case 'to-ai-instruction': {
        const text = typeof node.data?.text === 'string' ? node.data.text.trim() : ''
        if (text === '') { notify('便签是空的，先写点内容'); return }
        const selectedAi = nodesRef.current.find(n => n.type === 'ai' && n.selected === true)
        if (selectedAi !== undefined) {
          patchNodeData(selectedAi.id, { instruction: text })
          notify(`已填入 ${selectedAi.id} 的指令框`)
          return
        }
        const position = planNodeRightOf(nodesRef.current, node)
        const id = nextSimpleId(nodesRef.current, 'ai')
        deletedNodesRef.current.delete(id)
        applyNodes([...nodesRef.current, { id, type: 'ai', position, data: { instruction: text } }])
        persist()
        notify(`已新建 ${id} 并填入便签内容`)
        return
      }
      case 'to-wire-note': {
        const text = typeof node.data?.text === 'string' ? node.data.text.trim() : ''
        if (text === '') { notify('便签是空的，先写点内容'); return }
        const outgoing = edgesRef.current.filter(n => n.source === node.id)
        if (outgoing.length === 0) { notify('先把便签连到目标元素，再转为本路要求'); return }
        if (outgoing.length > 1) { notify('便签有多条连线，请只连一条后再转'); return }
        onWireNote(outgoing[0].id, text)
        notify('已写入连线边注（本路要求）')
        return
      }
      case 'bind-conversation':
        openBindPanel(node.id)
        return
      case 'open-session':
        openAiNodeSession(node.id)
        return
      case 'rerun-last': {
        const last = lastPromptByAiRef.current.get(node.id)
        if (typeof last !== 'string' || last === '') { notify('还没有处理记录：先写要求并点「处理」'); return }
        const conv = typeof node.data?.conversation === 'string'
          ? (episodeRef.current?.conversations ?? []).find(n => n.id === node.data.conversation) ?? null
          : null
        sendViaBridge(last, conv?.sessionId ?? episodeRef.current?.session?.id)
          .then(() => { /* 落点 toast 由 sendViaBridge 统一给，不再重复提示 */ })
          .catch(() => { /* sendViaBridge 已 notify 失败原因 */ })
        return
      }
      case 'view-overview':
        viewAiOverview(node.id)
        return
      case 'set-preset': {
        const value = typeof item.value === 'string' ? item.value : ''
        patchNodeData(node.id, { agentPreset: value })
        notify(value === '' ? '已切回宿主默认预设' : `已切预设「${item.label}」：新建会话时生效`)
        return
      }
      case 'delete-edge':
        if (edge !== null) deleteEdgeById(edge.id)
        return
      case 'new-sticky':
      case 'new-text':
      case 'new-link': {
        // 网页卡从工具条挪到右键（S17-E'：工具条让位给通用文件导入，功能不丢）
        const url = window.prompt('网页链接（https://…）')
        if (url === null || url.trim() === '') return
        if (isHttpUrl(url) === false) { notify('请输入 http(s):// 开头的链接'); return }
        const linkId = nextSimpleId(nodesRef.current, 'link')
        deletedNodesRef.current.delete(linkId)
        applyNodes([...nodesRef.current, {
          id: linkId,
          type: 'link',
          position: rf.screenToFlowPosition({ x: ctxMenu.x, y: ctxMenu.y }),
          data: { url: url.trim() },
        }])
        persist()
        return
      }
      case 'new-ai': {
        const flowPos = rf.screenToFlowPosition({ x: ctxMenu.x, y: ctxMenu.y })
        if (item.id === 'new-ai') addAiNode(flowPos)
        else addSimpleNode(item.id === 'new-sticky' ? 'sticky' : 'text', flowPos)
        return
      }
      default:
    }
  }, [absPathOf, addAiNode, addSimpleNode, applyNodes, artifactEntryOf, copyNodes, ctxMenu, cwd, deleteEdgeById, deleteNodeById, deletedNodesRef, hangBackAi, notify, onWireNote, openAiNodeSession, openBindPanel, openStageView, packNodes, patchNodeData, pasteNodes, persist, previousArtifactOf, removeFromContainer, rf, rows, scriptOp, sendViaBridge, skills, viewAiOverview])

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
    // S17-A：2s 轮询节拍不再走 pollTick state（每拍整树重渲染）——时钟实例身份恒定，
    // 订阅方（AI 卡迷你流/EM·kb 卡活取）自行收拍 setState，其余画布不被节拍牵连。
    pollClock: pollClockRef.current,
    lastCanvasPromptAt,
    annoCounts,
    aiInputs,
    aiOutputs,
    dirtyAi, // N1 脏标记：亮「● 图已变化」脏点的 AI 卡 id 集合（内存态）
    submitAnnotation,
    resolveAnnotation,
    openStageView,
    // S11/M3 统一右键菜单：注册表动作的数据通道（锁定/颜色/折叠等卡上交互也要写节点）
    patchNodeData,
    // P23 卡片/容器缩放：拖动中只改本地不 persist（60fps 抖动 HTTP 不可接受），松手 commitCanvas 一次落盘
    resizeNodeLocal,
    commitCanvas,
    sendCardToAi,
    processAiNode,
    deleteNodeById,
    deleteEdgeById,
    locateNode,
    notify,
    // S16-D 能力包清单：AI 卡能力组 chips 的名称字典（packs 反查 attachedPacks id）
    packs,
    // S16-B EM 下钻：项目卡步骤 chip → 建步骤卡（EM 卡组件经 context 调用）
    addEmStepCard,
  }), [rows, episode?.cards, episode?.annotations, episode?.artifacts, episode?.conversations, onInstruction, onInstructionFlush, onNodeText, onAssetNote, onWireNote, ctx, annoCounts, aiInputs, aiOutputs, dirtyAi, submitAnnotation, resolveAnnotation, openStageView, patchNodeData, resizeNodeLocal, commitCanvas, sendCardToAi, processAiNode, deleteNodeById, deleteEdgeById, locateNode, notify, openBindPanel, openSessionInWorkspace, pollClockRef, lastCanvasPromptAt, addEmStepCard, packs])

  return (
    <div className="canvas-wrap" ref={wrapperRef}>
      <CanvasContext.Provider value={contextValue}>
        {/* N3 交互重映射（键位表单一来源 canvas_keys.js，Figma/tldraw 式）：
            空白左键拖=框选（panOnDrag 数组不含左键时 selectionOnDrag 生效）/
            空格按住+左键拖=平移（按下时压过按钮数组）/ 中键拖=平移（卡片上方也生效）/
            滚轮=缩放 / Delete·Backspace=删除选中（输入框聚焦时 xyflow 忽略不误删）
            S17-A 视口裁剪（onlyRenderVisibleElements，B21）：视口外的节点不进 DOM——大画布
            （150+ 卡）平移/缩放只渲染所见，配合轮询变更检测 + 节点 memo 把全树重渲染压到
            「真实变更时」。选中态/数据在模型层，视口外卡被框选/Delete 的既有语义不受影响。 */}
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
          onEdgeContextMenu={onEdgeContextMenu}
          onPaneContextMenu={onPaneContextMenu}
          onReconnect={onReconnect}
          onMoveStart={onMoveStart}
          onMoveEnd={onMoveEnd}
          defaultViewport={initial.camera}
          selectionOnDrag
          panOnDrag={CANVAS_INTERACTION.panOnDragButtons}
          panActivationKeyCode={CANVAS_INTERACTION.panActivationKeyCode}
          zoomOnScroll={CANVAS_INTERACTION.zoomOnScroll}
          selectionMode={SelectionMode.Partial}
          connectionMode={ConnectionMode.Loose}
          defaultEdgeOptions={{ style: { stroke: 'var(--db-accent-blue)', strokeWidth: 2 } }}
          deleteKeyCode={CANVAS_INTERACTION.deleteKeyCodes}
          reconnectRadius={CANVAS_INTERACTION.reconnectRadius}
          minZoom={0.15}
          maxZoom={2.5}
          onlyRenderVisibleElements
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.6} color="var(--db-bg-dot)" />
          <Controls showInteractive={false} />
        </ReactFlow>
        {/* S17-B 空态绑定页（R0-6）：未绑定 + 画布无卡 → 包卡片陈列铺满画布区，点一下即绑；
            「先用裸画布」收起（会话内记忆，工具条「工作流包」随时可回）。
            binding 由 Workbench 解析下发（null=解析中不闪页）。 */}
        {binding !== null && binding.bound === false && nodes.length === 0 && packPageDismissed === false ? (
          <PackCardsPage
            packs={packs}
            binding={binding}
            busy={bindingBusy}
            onPick={pack => { onBindPack?.(pack.id).catch(() => notify('绑定失败，请重试')) }}
            onDismiss={() => setPackPageDismissed(true)}
          />
        ) : null}
      </CanvasContext.Provider>
      <div className="canvas-toolbar">
        <button type="button" onClick={() => addAiNode()}>+ AI 处理器</button>
        <button type="button" onClick={() => addSimpleNode('sticky')}>+ 便利贴</button>
        <button type="button" onClick={() => addSimpleNode('text')}>+ 文本</button>
        {/* S17-E' 任意文件导入（裸画布主线）：网页链接卡挪到右键「新建网页卡」，工具条让位给通用文件导入 */}
        <button
          type="button"
          title="导入任意文件（md/文档/表格/压缩包/代码/图片…）：复制进项目并建卡"
          onClick={() => { importAnyFile().catch(() => notify('文件导入失败')) }}
        >文件导入</button>
        {/* S17-C 入口随包（R0-5 管入口不管注册）：素材/导入逐字稿=媒体包 elements 声明才显示；
            EM 项目卡=EM 包 elements；基础入口（AI/便利贴/文本/网页/容器）恒在=裸画布。
            binding 未解析（null）时按隐藏处理，解析后立即回位（媒体项目毫秒级闪过）。 */}
        {elementKinds !== null && elementKinds.has('asset') ? <button type="button" onClick={addAssetNode}>+ 素材</button> : null}
        {/* S16-B EM 项目卡创建入口：选目录（含 .em/state.md 才建）→ 只读聚合卡（摘要活取不落快照） */}
        {elementKinds !== null && elementKinds.has('em_project') ? (
          <button
            type="button"
            title="选择 EM 项目目录（需含 .em/state.md），画布挂只读项目卡"
            onClick={() => { addEmProjectNode().catch(() => notify('EM 项目卡创建失败')) }}
          >+ EM 项目卡</button>
        ) : null}
        {/* 导入逐字稿：任意阶段可用(底稿/换稿都合理);脚本卡定稿态由工具侧拦截 */}
        {elementKinds !== null && elementKinds.has('script') ? <button type="button" onClick={importScript}>导入逐字稿</button> : null}
        <button type="button" disabled={selectedCount === 0} onClick={packContainer}>打包为容器</button>
        {hasSelectedGroup ? <button type="button" onClick={dissolveContainer}>解散容器</button> : null}
        {/* S16-D 能力 palette：官方/本地能力包+技能清单，选中 AI 卡后点「挂载」（真拖拽后置） */}
        <button
          type="button"
          className="canvas-palette-toggle"
          title="能力包与技能清单：选中一张 AI 卡后可挂载"
          onClick={() => setPaletteOpen(value => !value)}
        >🧩 能力</button>
        {/* S17-B 工作流包面板：当前绑定态 + 绑定/换绑/解绑入口（换绑只动三件事，卡片原地保留） */}
        <button
          type="button"
          className="canvas-pack-toggle"
          title="工作流包：绑定/换绑/解绑（决定侧栏阶段、新建入口与 AI 剧本）"
          onClick={() => setPackPanelOpen(value => !value)}
        >📦 工作流包</button>
        {/* S17-F 主题切换（R0-9 手动档）：dark/light/auto 三档，本地记忆即时生效 */}
        <button
          type="button"
          className="canvas-theme-toggle"
          title="主题：深色/浅色/跟随宿主"
          onClick={() => setThemeMenuOpen(value => !value)}
        >🎨</button>
        {/* N3 键位说明：? 键或本按钮弹出浮层（键位表=canvas_keys.js 单一来源） */}
        <button
          type="button"
          className="canvas-keymap-toggle"
          title="画布键位说明（?）"
          onClick={() => setShortcutsOpen(value => !value)}
        >⌨ 键位</button>
        <button
          type="button"
          className="canvas-update-check"
          title={hostVersion !== '' ? `当前版本 v${hostVersion}——点击检查私有源新版本` : '检查私有源新版本'}
          onClick={checkUpdateNow}
        >⟳ 检查更新</button>
        <span className="canvas-hint" title="双击空白加便利贴 · 空白左键拖框选 · 空格按住+左键拖/中键拖平移 · 滚轮缩放 · Delete 删除选中 · 右键菜单 · ? 查看键位">双击空白加便利贴 · 左键拖框选 · 空格/中键拖平移 · 滚轮缩放 · Delete 删选中 · ? 键位</span>
      </div>
      {shortcutsOpen ? <CanvasShortcutsPanel onClose={() => setShortcutsOpen(false)} /> : null}
      {/* S16-D 能力 palette：能力包三组（官方/项目/全局）+ 技能清单，挂到选中的 AI 卡；
          S16-E 阶段推荐：activeStage 命中包 recommendStages → ⭐ 徽章排组内最前 */}
      {paletteOpen ? (
        <CapabilityPalette
          packs={packs}
          skills={skills}
          activeStage={activeStage}
          selectedAiId={selectedAi?.id ?? ''}
          attachedPackIds={Array.isArray(selectedAi?.data?.attachedPacks) ? selectedAi.data.attachedPacks : []}
          attachedSkillIds={Array.isArray(selectedAi?.data?.attachedSkills) ? selectedAi.data.attachedSkills : []}
          onAttachPack={id => attachCapability(selectedAi.id, 'pack', id)}
          onAttachSkill={id => attachCapability(selectedAi.id, 'skill', id)}
          onClose={() => setPaletteOpen(false)}
        />
      ) : null}
      {/* S17-B 工作流包面板：当前绑定态 + 全量包清单（绑定/换绑/解绑） */}
      {packPanelOpen ? (
        <PackBindingPanel
          packs={packs}
          binding={binding}
          busy={bindingBusy}
          onPick={pack => { onBindPack?.(pack.id).catch(() => notify('绑定失败，请重试')) }}
          onUnbind={() => { onUnbindPack?.().catch(() => notify('解绑失败，请重试')) }}
          onClose={() => setPackPanelOpen(false)}
        />
      ) : null}
      {/* S17-F 主题切换菜单（dark/light/auto） */}
      {themeMenuOpen ? <ThemeMenu onClose={() => setThemeMenuOpen(false)} /> : null}
      {/* S15-B 更新浮条：私有源有新版时提醒（关闭=本次会话不再提示；更新动作在插件面板确认） */}
      {updateInfo !== null && updateDismissed === false ? (
        <div className="update-banner nodrag">
          <span>🆕 dsh-deepboard-dev <b>{updateInfo.latest}</b> 可用（当前 {updateInfo.current}）</span>
          <button
            type="button"
            title="到插件面板 → dsh-deepboard-dev → 更新"
            onClick={() => { notify('请在 插件面板 → dsh-deepboard-dev → 点「更新」'); setUpdateDismissed(true) }}
          >去更新</button>
          <button type="button" title="本次会话不再提示" onClick={() => setUpdateDismissed(true)}>✕</button>
        </div>
      ) : null}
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
        <PromptPreviewPanel initialText={promptPreview.text} overview={promptPreview.overview} target={promptPreview.target} onSend={promptPreview.onSend} onCancel={promptPreview.onCancel} />
      ) : null}
      {ctxMenu !== null && menuItems.length > 0 ? (
        <StudioContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={menuItems}
          edgeNote={menuEdge !== null && typeof menuEdge.data?.note === 'string' ? menuEdge.data.note : ''}
          onEdgeNote={menuEdge !== null ? value => onWireNote(menuEdge.id, value) : undefined}
          onRun={runMenuAction}
          onClose={closeCtxMenu}
        />
      ) : null}
      {menuDialog?.kind === 'ai-target' ? (
        <StudioPickerModal
          title="发给现有 AI…"
          hint="选择画布上的 AI 处理器，自动连线本元素作输入"
          options={nodes.filter(item => item.type === 'ai').map(item => ({
            id: item.id,
            label: `◆ AI 处理器 · ${item.id}`,
            title: (item.data?.instruction ?? '').trim() !== '' ? item.data.instruction.slice(0, 80) : '（无指令）',
          }))}
          onClose={() => setMenuDialog(null)}
          onPick={option => wireToAi(menuDialog.nodeId, option.id)}
        />
      ) : null}
      {menuDialog?.kind === 'skill' ? (
        <StudioPickerModal
          title="🔨 用技能处理…"
          hint="选内置技能：自动建 AI 卡、绑定该技能并连线本元素，然后补一句要求发送"
          options={skills.map(item => ({ id: item.id, label: item.label, title: item.hint }))}
          onClose={() => setMenuDialog(null)}
          onPick={option => { runWithSkill(menuDialog.nodeId, option.id) }}
        />
      ) : null}
      {menuDialog?.kind === 'rename' ? (
        // B3 重命名/打包命名：targetId 在=改名（patchNodeData→persist）；packNodes 在=打包（自定义名，空名走缺省「容器 N」）
        <StudioRenameDialog
          title={menuDialog.title ?? '重命名'}
          initial={menuDialog.initial ?? ''}
          onClose={() => setMenuDialog(null)}
          onConfirm={name => {
            if (menuDialog.targetId !== undefined && menuDialog.targetId !== '') {
              patchNodeData(menuDialog.targetId, { title: name })
              setMenuDialog(null)
              notify(name === '' ? '名称已清空（回落默认名）' : '已重命名')
              return
            }
            packNodes(Array.isArray(menuDialog.packNodes) ? menuDialog.packNodes : [], name)
            setMenuDialog(null)
            notify(name === '' ? '已打包为容器（默认名）' : `已打包为容器「${name}」`)
          }}
        />
      ) : null}
      {menuDialog?.kind === 'diff' ? (
        <StudioDiffModal
          title="与上一版对比"
          subtitle={menuDialog.payload !== null && menuDialog.payload !== undefined
            ? `${menuDialog.payload.base.title} → ${menuDialog.payload.target.title}`
            : 'diff 读取中…'}
          payload={menuDialog.payload}
          onClose={() => setMenuDialog(null)}
        />
      ) : null}
      {insertShot !== null ? (
        <StudioInsertShotDialog
          afterNo={insertShot.afterNo}
          section={insertShot.section}
          busy={insertShot.busy}
          onClose={() => setInsertShot(null)}
          onConfirm={async ({ voice, visual }) => {
            setInsertShot(current => (current === null ? current : { ...current, busy: true }))
            const ok = await scriptOp(insertShot.afterNo, 'insert-after', { voice, visual })
            if (ok) setInsertShot(null) // 失败保留浮层：口播还在，可直接改后重试
            else setInsertShot(current => (current === null ? current : { ...current, busy: false }))
          }}
        />
      ) : null}
      {stageView !== null ? (
        <StageViewPanel
          source={stageView}
          episode={episode}
          cwd={cwd}
          notify={notify}
          onSync={syncAnnotations}
          onEpisodePatch={onEpisodeSync}
          onClose={() => setStageView(null)}
        />
      ) : null}
      {!guideDismissed && (episode?.stages?.research === 'active' || episode?.stages?.outline === 'active') ? (
        <div className="canvas-guide script-guide">
          <p className="script-guide-title">先自由使用画布</p>
          <p className="script-guide-desc">调研/大纲阶段：便利贴/文本随便铺；已有成稿可导入逐字稿（只导数据，阶段在侧栏显式推进）</p>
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
