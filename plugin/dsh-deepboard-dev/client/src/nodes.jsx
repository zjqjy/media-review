import { memo, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Handle, Position } from '@xyflow/react'
import { CanvasContext } from './context.js'
import { AnnotationComposer, AnnotationListPanel, useDismiss } from './annotate.jsx'
import { IMAGE_EXTS, KIND_LABEL, TEXT_ASSET_EXTS, VIDEO_EXTS, AUDIO_EXTS, annotationsOfRxx, markSegmentsOf, normalizeQuote, normalizeQuoteFull, relPathUnder } from './bridge.js'
import { ConversationDrawer, useSessionMiniFlow } from './mini-flow.jsx'
import { fetchEmSummary, fetchKbCard } from './api.js'
import { ItextArea } from './ime.jsx'
import { parseOrigin } from '../../lib/kb_cards.js'

// 端口语义：loose 模式下左右把手都能起连线。仅 AI 卡保留两翼色（左绿=输入/右紫=输出，hub 语义真实）；
// 其余节点（sticky/text/asset/artifact 等）端口统一中性蓝——双向语义，不暗示方向。
function Ports({ hub = false }) {
  return (
    <>
      <Handle type="target" position={Position.Left} className={hub ? 'port-in' : 'port-any'} />
      <Handle type="source" position={Position.Right} className={hub ? 'port-out' : 'port-any'} />
    </>
  )
}

// P33 镜头卡分节降噪：逐字稿分节名（如「第 1 拍·冷开场(0:00–0:31)」）逐卡重复整串太吵——
// 卡头只留骨架（剥离尾部时间区间 + 超长截断），完整分节名进 header tooltip。
const SECTION_TIME_RE = /[（(]\s*\d{1,2}:[0-5]\d\s*[–—~−-]\s*\d{1,2}:[0-5]\d\s*[)）]\s*$/
function sectionShort(section) {
  const base = typeof section === 'string' ? section.replace(SECTION_TIME_RE, '').trim() : ''
  if (base === '') return ''
  return base.length > 12 ? `${base.slice(0, 11)}…` : base
}

// hover 工具条：卡右上角删除按钮，走 deleteNodeById 节点墓碑（shot 卡受脚本管理，不挂也不可删；
// S11/M3 锁定卡不挂删除入口——与菜单注册表的「锁定卡不出现删除」同口径）。
function NodeBar({ id, locked = false }) {
  const canvas = useContext(CanvasContext)
  if (locked) return null
  return (
    <div className="node-bar">
      <button
        type="button"
        className="nodrag"
        title="删除"
        onClick={() => canvas?.deleteNodeById?.(id)}
      >🗑</button>
    </div>
  )
}

// S11/M3 颜色标签：染卡边（覆盖各类型默认边色），无标签不注入样式
const tintStyle = tint => (typeof tint === 'string' && tint !== '' ? { borderColor: tint } : undefined)

// ── P23/B4 卡片/容器缩放 ──
// 卡宽覆盖样式：data.cardWidth（用户拉宽落盘的卡宽）优先，缺省走 CSS 类型默认宽
const cardWidthStyle = data => (Number.isFinite(data?.cardWidth) && data.cardWidth > 0
  ? { width: `${data.cardWidth}px` }
  : undefined)
// B4 两轴缩放：data.cardHeight 只在用户真拖过高度时存在——不拖高度的卡（尤其文本类）仍走内容自适应
const cardHeightStyle = data => (Number.isFinite(data?.cardHeight) && data.cardHeight > 0
  ? { height: `${data.cardHeight}px`, overflowY: 'auto' }
  : undefined)
const cardSizeStyle = data => ({ ...cardWidthStyle(data), ...cardHeightStyle(data) })

// 缩放把手：右下角 .nodrag 拖拽。自省式——mousedown 时从最近节点 wrapper 取 id 与实测宽高，
// 调用点零参数。B4 两轴：mode='card' 横向写 data.cardWidth；纵向位移超过 4px 阈值才写
// data.cardHeight（轻碰只调宽，真拖高度才锁高——文本类卡不拖高度保持内容自适应）；
// mode='group'：横纵向写 node.style.width/height（RF group 尺寸走 style）。
// 拖动中 resizeNodeLocal 只改本地（每帧 PUT 不可接受），松手 commitCanvas 一次落盘。
const RESIZE_HEIGHT_THRESHOLD = 4
function ResizeHandle({ mode = 'card' }) {
  const canvas = useContext(CanvasContext)
  const onMouseDown = event => {
    event.preventDefault()
    event.stopPropagation()
    const nodeEl = event.target.closest('.react-flow__node')
    if (nodeEl === null) return
    const id = nodeEl.getAttribute('data-id')
    if (typeof id !== 'string' || id === '') return
    const startWidth = nodeEl.offsetWidth
    const startHeight = nodeEl.offsetHeight
    const startX = event.clientX
    const startY = event.clientY
    let heightTouched = false
    const onMove = moveEvent => {
      const width = Math.max(160, Math.round(startWidth + (moveEvent.clientX - startX)))
      const dy = moveEvent.clientY - startY
      if (mode === 'group') {
        const height = Math.max(90, Math.round(startHeight + dy))
        canvas?.resizeNodeLocal?.(id, { style: { width, height } })
      } else if (Math.abs(dy) > RESIZE_HEIGHT_THRESHOLD) {
        // 纵向拖过阈值：两轴生效（高 = 原高 + dy，下限 90）
        heightTouched = true
        const height = Math.max(90, Math.round(startHeight + dy))
        canvas?.resizeNodeLocal?.(id, { cardWidth: width, cardHeight: height })
      } else {
        canvas?.resizeNodeLocal?.(id, { cardWidth: width })
      }
    }
    const onUp = () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      // 只调宽未碰高度时清掉旧 cardHeight（回到内容自适应），两种情况都要落盘
      if (mode === 'card' && heightTouched === false) {
        canvas?.resizeNodeLocal?.(id, { cardHeight: null })
      }
      canvas?.commitCanvas?.()
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }
  return (
    <div
      className={`resize-handle nodrag${mode === 'group' ? ' resize-group' : ''}`}
      title="拖动调整大小（横向调宽，纵向调高）"
      onMouseDown={onMouseDown}
    />
  )
}

// S11/M3 折叠态小条：卡片收成一行标题，点击展开（走 patchNodeData，随画布持久化）。
// 端口保留，折叠卡仍可连线。N3 死区修复：整条可拖（标签不再挂 nodrag）——按下不动=点击展开，
// 按下拖动=移卡，xyflow 拖后有 click 抑制不会误展开。
function CollapsedStrip({ id, label, tint, hub = false }) {
  const canvas = useContext(CanvasContext)
  return (
    <div
      className="node-card collapsed-card"
      style={tintStyle(tint)}
      title="点击展开"
      onClick={() => canvas?.patchNodeData?.(id, { collapsed: false })}
    >
      <span className="collapsed-label">{label}</span>
      <span className="collapsed-caret">▸</span>
      <Ports hub={hub} />
    </div>
  )
}

const CHIP_ORDER = ['comment', 'replace', 'del', 'highlight']

function useSendState() {
  const [state, setState] = useState('idle')
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const run = action => {
    if (state !== 'idle') return
    setState('sending')
    Promise.resolve().then(action)
      .then(() => {
        setState('sent')
        timer.current = setTimeout(() => setState('idle'), 1500)
      })
      .catch(() => setState('idle'))
  }
  return [state, run]
}

export function ShotNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const row = canvas?.rowsByNo?.[data.rxx] ?? null
  const card = canvas?.cards?.[data.rxx] ?? null
  const counts = canvas?.annoCounts?.[data.rxx] ?? {}
  const annotations = annotationsOfRxx(canvas?.annotations, data.rxx, canvas?.rowsByNo)
  const [composer, setComposer] = useState(null)
  const [panel, setPanel] = useState(null)
  const [sendState, runSend] = useSendState()
  // S11/M3 折叠态：收成小条，点击展开
  if (data.collapsed === true) return <CollapsedStrip id={id} label={row?.no ?? data.rxx ?? '镜头'} tint={data.tint} />

  // 划选批注：strip 参数区分锚定面——voice=口播（句号模式，host 按句块补三件套）；
  // design=画面设计（B15 设计引文模式：exact=设计文本片段，AI 知道评的是设计里哪一段）。
  const stripMouseUp = strip => event => {
    const selection = window.getSelection()
    const quote = (selection?.toString() ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
    const range = selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
    if (quote === '' || range === null || !event.currentTarget.contains(range.commonAncestorContainer)) {
      setComposer(null)
      return
    }
    const rect = range.getBoundingClientRect()
    setComposer(strip === 'design' ? { x: rect.left, y: rect.bottom + 6, strip, quote } : { x: rect.left, y: rect.bottom + 6, strip })
  }
  const onTextMouseUp = stripMouseUp('voice')
  const onDesignMouseUp = stripMouseUp('design')

  // S11/M1/B15 W3C 形状提交：口播批注锚定本期逐字稿（artifactId=''，host 按句号补 exact/prefix/suffix）；
  // 画面设计批注锚定设计文本片段（target.rxx + exact 引文，host 空白不敏感校验后落库）。
  const submitComposer = ({ type, text }) => {
    const rowsList = Object.values(canvas?.rowsByNo ?? {})
    const index = rowsList.findIndex(item => item?.no === data.rxx)
    const isDesign = composer?.strip === 'design'
    const annotation = {
      id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      target: isDesign
        ? { artifactId: '', rxx: data.rxx, selector: { start: 1, exact: composer.quote ?? '', prefix: '', suffix: '' } }
        : {
          artifactId: '',
          selector: { start: index >= 0 ? index + 1 : 1, exact: '', prefix: '', suffix: '' },
        },
      body: { type, value: text, created: new Date().toISOString(), creator: 'human' },
      resolved: false,
    }
    setComposer(null)
    window.getSelection()?.removeAllRanges()
    canvas?.submitAnnotation?.(annotation)
  }

  const openPanel = event => {
    const rect = event.currentTarget.getBoundingClientRect()
    setPanel({ x: rect.left, y: rect.bottom + 6 })
  }

  return (
    <div className="node-card shot-node" style={cardSizeStyle(data)}>
      <div className="node-head" title={typeof row?.section === 'string' && row.section !== '' ? row.section : undefined}>
        <span className={`status-dot ${card === null ? 'no-card' : 'has-card'}`} />
        <span className="shot-no">{row?.no ?? data.rxx}</span>
        <span className="shot-section">{sectionShort(row?.section) || '镜头'}</span>
        <span className="anno-chips">
          {CHIP_ORDER.filter(kind => (counts[kind] ?? 0) > 0).map(kind => (
            <button
              key={kind}
              type="button"
              className={`anno-chip anno-${kind} nodrag`}
              title="查看与解决该卡批注"
              onClick={openPanel}
            >{KIND_LABEL[kind]}·{counts[kind]}</button>
          ))}
        </span>
        <span className="head-meta">{card === null ? '未设计' : `v${card.rev}`}</span>
      </div>
      <div className="voice-strip" onMouseUp={onTextMouseUp}>
        <span className="layer-tag">口播</span>
        <span className="voice-text nodrag">{row?.voice || '（无口播原文）'}</span>
      </div>
      <div className="design-block" onMouseUp={onDesignMouseUp}>
        <span className="layer-tag">脚本卡</span>
        {card === null
          ? <div className="design-empty">未设计</div>
          : <div className="design-text nodrag">{card.design}</div>}
      </div>
      <button
        type="button"
        className="send-ai nodrag"
        disabled={sendState === 'sending'}
        onClick={() => runSend(() => canvas.sendCardToAi(data.rxx))}
      >
        {sendState === 'sent' ? '已发送 ✓': sendState === 'sending' ? '发送中…' : '发给 AI »'}
      </button>
      {/* P32 镜头卡可删：逐字稿映射卡，摘卡不动画稿（锁定卡不挂入口） */}
      <NodeBar id={id} locked={data.locked === true} />
      <Ports />
      <ResizeHandle mode="card" />
      {composer !== null
        ? <AnnotationComposer anchor={composer} onClose={() => setComposer(null)} onSubmit={submitComposer} />
        : null}
      {panel !== null
        ? (
          <AnnotationListPanel
            anchor={panel}
            annotations={annotations}
            onResolve={id => canvas?.resolveAnnotation?.(id)}
            onClose={() => setPanel(null)}
          />
        )
        : null}
    </div>
  )
}

const CONV_STATUS = {
  none: { label: '未绑定', cls: 'idle' },
  running: { label: '运行中', cls: 'running' },
  idle: { label: '空闲', cls: 'idle' },
  failed: { label: '失败', cls: 'failed' },
  dead: { label: '已失效', cls: 'dead' },
}

export function AiNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const inputs = canvas?.aiInputs?.[id] ?? 0
  const outputs = canvas?.aiOutputs?.[id] ?? []
  // S11/M2 挂回副本标记：该卡复制自哪个 AI（继承技能/指令/会话）
  const clonedFrom = typeof data?.clonedFrom === 'string' && data.clonedFrom !== '' ? data.clonedFrom : ''
  // 要求写在输入框或直接连上游素材（便签即要求）皆可，二者有其一即可处理。
  const runnable = (data.instruction ?? '').trim() !== '' || inputs > 0
  const [sendState, runSend] = useSendState()
  const conversation = (canvas?.conversations ?? []).find(item => item.id === data.conversation) ?? null
  const sessionId = conversation?.sessionId ?? null
  const [drawerOpen, setDrawerOpen] = useState(false)
  // P41 抽屉锚定：记录「本轮对话」按钮按下时的视口坐标（右缘/顶缘），抽屉贴着它弹；
  // 时间戳闸防打架——抽屉开着时点同一按钮，useDismiss 先关闭、随后 click 再 toggle 会立刻重开，
  // 350ms 内的紧随点击视为「刚关这次」不再重开。
  const [drawerAnchor, setDrawerAnchor] = useState(null)
  const drawerDismissAtRef = useRef(0)
  const closeDrawer = () => {
    drawerDismissAtRef.current = Date.now()
    setDrawerOpen(false)
  }
  // C2 迷你流：retain 快照节流拉取——抽屉关着挂 2s 轮询 tick（8s 节流），开着 10s 刷新
  const flow = useSessionMiniFlow(canvas?.ctx, sessionId, drawerOpen, canvas?.pollClock)
  const snapshot = canvas?.ctx?.sessions?.list?.getSnapshot?.()
  const status = sessionId === null
    ? 'none'
    : snapshot?.byId?.[sessionId] === undefined
      ? 'dead'
      : snapshot.byId[sessionId].running === true || flow?.running === true
        ? 'running'
        : flow?.failed === true ? 'failed' : 'idle'
  const statusInfo = CONV_STATUS[status]
  // S11/M3 折叠态：收成小条，点击展开（必须放在全部 hooks 之后，避免折叠切换时 hooks 数量漂移）
  if (data.collapsed === true) return <CollapsedStrip id={id} label="◆ AI 处理器" tint={data.tint} hub />
  return (
    <div className="node-card ai-node" style={{ ...cardSizeStyle(data), ...(tintStyle(data.tint) ?? {}) }}>
      <NodeBar id={id} locked={data.locked === true} />
      <div className="node-head">
        <span className="ai-title">◆ AI 处理器</span>
        {clonedFrom !== '' ? (
          <span className="ai-clone-from" title={`挂回副本：复制自 ${clonedFrom}（继承技能/指令/会话绑定）`}>复制自 {clonedFrom}</span>
        ) : null}
        {/* N1 脏点 badge：画布变更影响本卡图上下文（amber，复用 C4 卡头徽章形态）；处理/发送后熄灭 */}
        {canvas?.dirtyAi?.has?.(id) === true ? (
          <span className="ai-dirty" title="图已变化：下次处理会现拉最新图卡">● 图已变化</span>
        ) : null}
        <span className="head-meta">{inputs} 路输入 · {outputs.length} 路输出</span>
      </div>
      {/* S16-D 能力组 chips：挂载技能（紫）+ kb（每个 AI 自带，S24 v2 定调）+ 能力包（紫系）。
          挂载的包名经 context packs 反查（清单缺该 id 时回退 id 显示）；详情看 title 提示。 */}
      <div className="ai-caps">
        {(Array.isArray(data.attachedSkills) ? data.attachedSkills : []).map(id => (
          <span key={id} className="ai-cap-chip ai-cap-skill" title={`挂载技能 ${id}`}>🧠 {String(id).split(':').pop()}</span>
        ))}
        <span className="ai-cap-chip ai-cap-kb" title="AI 可查询/记录个人知识库">🔎 kb</span>
        {(Array.isArray(data.attachedPacks) ? data.attachedPacks : []).map(id => {
          const pack = (canvas?.packs ?? []).find(item => item?.id === id)
          const label = pack !== undefined && typeof pack.name === 'string' && pack.name !== '' ? pack.name : String(id)
          return (
            <span
              key={id}
              className="ai-cap-chip ai-cap-pack"
              title={pack !== undefined ? `${pack.name}：${typeof pack.description === 'string' ? pack.description : ''}` : `能力包 ${id}`}
            >🧩 {label.length > 12 ? `${label.slice(0, 11)}…` : label}</span>
          )
        })}
      </div>
      <div className="conv-row">
        <span className={`conv-dot conv-${statusInfo.cls}`} />
        <span className="conv-title" title={conversation?.title ?? ''}>{conversation?.title || '未绑定会话'}</span>
        {conversation?.skill ? (
          <button
            type="button"
            className="conv-skill nodrag"
            title="点击更换技能"
            onClick={() => canvas?.openBindPanel?.(id)}
          >技能：{String(conversation.skill ?? '').split(':').pop() ?? ''}</button>
        ) : null}
        <span className="conv-status">{statusInfo.label}</span>
        {sessionId !== null ? (
          <button
            type="button"
            className="conv-link nodrag"
            title="在 DSH 会话列表中打开该会话"
            onClick={() => canvas?.openSessionInWorkspace?.(sessionId)}
          >在会话中打开</button>
        ) : null}
        <button type="button" className="conv-link nodrag" onClick={() => canvas?.openBindPanel?.(id)}>
          {conversation === null ? '绑定' : '重新绑定'}
        </button>
      </div>
      {/* N3 死区修复：整行恢复可拖（此前整行 nodrag 只有按钮区域能拖卡）；抽屉开合按钮单独 nodrag */}
      {sessionId !== null ? (
        <div className="ai-mini-row">
          <span
            className="ai-last-reply"
            title={flow?.lastReply || '绑定会话的最新回复（节流刷新）'}
          >{flow?.lastReply ? flow.lastReply : '（还没有回复）'}</span>
          <button
            type="button"
            className="conv-link nodrag"
            onClick={event => {
              if (Date.now() - drawerDismissAtRef.current < 350) { drawerDismissAtRef.current = 0; return }
              const rect = event.currentTarget.getBoundingClientRect()
              setDrawerAnchor({ x: rect.right, y: rect.top })
              setDrawerOpen(value => !value)
            }}
          >
            本轮对话 {drawerOpen ? '▾' : '▸'}
          </button>
        </div>
      ) : null}
      {/* B19 IME 防打断：非受控 ItextArea（聚焦期 DOM 唯一真源），组词不再被轮询重渲染截断 */}
      <ItextArea
        className="ai-instruction nodrag nowheel"
        value={data.instruction ?? ''}
        placeholder="写一句话要求，连线后可一键处理"
        onValueInput={value => canvas?.onInstruction?.(id, value)}
        onBlur={() => canvas?.onInstructionFlush?.(id)}
      />
      <div className="node-foot">
        <span className="ai-model">模型跟随会话</span>
        <button
          type="button"
          className="ai-run nodrag"
          disabled={!runnable || sendState !== 'idle'}
          title={runnable ? '素材发往该元素绑定的会话' : '写一句要求，或从上游连入至少一条素材'}
          onClick={() => runSend(() => canvas.processAiNode(id))}
        >
          {sendState === 'sent' ? '已发送 ✓': sendState === 'sending' ? '发送中…' : '» 处理'}
        </button>
      </div>
      {/* N3 死区修复：容器恢复可拖+滚轮缩放（此前整块 nodrag nowheel），chips 按钮单独 nodrag 只吃点击 */}
      {outputs.length > 0 ? (
        <div className="ai-outputs">
          {outputs.map(item => (
            <button
              key={item.id}
              type="button"
              className="ai-out-chip nodrag"
              title="在画布上定位该输出"
              onClick={() => canvas?.locateNode?.(item.id)}
            >{item.title}</button>
          ))}
        </div>
      ) : null}
      {drawerOpen && sessionId !== null ? (
        <ConversationDrawer
          ctx={canvas?.ctx}
          sessionId={sessionId}
          title={conversation?.title ?? ''}
          anchor={drawerAnchor}
          lastCanvasPromptAt={canvas?.lastCanvasPromptAt?.(sessionId) ?? null}
          onOpenSession={() => canvas?.openSessionInWorkspace?.(sessionId)}
          onClose={closeDrawer}
        />
      ) : null}
      <Ports hub />
      <ResizeHandle mode="card" />
    </div>
  )
}

export function DeliverableNode({ data }) {
  const rxx = typeof data?.rxx === 'string' && data.rxx !== '' ? data.rxx : ''
  return (
    <div className="node-card deliverable-node">
      <div className="node-head">
        <span className="dl-title">{rxx === '' ? '成品段' : `${rxx} · 成品段`}</span>
        <span className="head-meta approved">v1 · approved</span>
      </div>
      <div className="dl-body">» 待接入 AI 产出</div>
      <Ports />
    </div>
  )
}

export function UnknownNode({ data }) {
  return (
    <div className="node-card unknown-node">
      <div className="node-head">
        <span className="unknown-label">{data.label}</span>
        <span className="head-meta">{data.kind}</span>
      </div>
      <Ports />
    </div>
  )
}

export function StickyNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const text = typeof data?.text === 'string' ? data.text : ''
  // S11/M3 折叠态：收成小条，点击展开
  if (data.collapsed === true) return <CollapsedStrip id={id} label="便利贴" tint={data.tint} />
  return (
    <div className="node-card sticky-node" style={{ ...cardSizeStyle(data), ...(tintStyle(data.tint) ?? {}) }}>
      <NodeBar id={id} locked={data.locked === true} />
      {/* N3 死区修复（P18-5）：sticky 卡此前整卡被 textarea 铺满，只剩 8px 边缘能拖——补一行可拖卡头 */}
      <div className="node-head">
        <span className="sticky-title">便利贴</span>
      </div>
      {/* B19 IME 防打断：非受控 ItextArea，2000 字截断照旧（失焦/非组词 onChange 兜底） */}
      <ItextArea
        className="sticky-text nodrag nowheel"
        value={text}
        placeholder="便利贴：随手记…"
        maxLength={2000}
        onValueInput={value => canvas?.onNodeText?.(id, value.slice(0, 2000))}
        onBlur={() => canvas?.onInstructionFlush?.(id)}
      />
      <Ports />
      <ResizeHandle mode="card" />
    </div>
  )
}

export function TextNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const text = typeof data?.text === 'string' ? data.text : ''
  // S11/M3 折叠态：收成小条，点击展开
  if (data.collapsed === true) return <CollapsedStrip id={id} label="文本" tint={data.tint} />
  return (
    <div className="node-card text-node" style={{ ...cardSizeStyle(data), ...(tintStyle(data.tint) ?? {}) }}>
      <NodeBar id={id} locked={data.locked === true} />
      {/* N3 死区修复（P18-5）：text 卡同 sticky——补一行可拖卡头，输入区不再铺满整卡 */}
      <div className="node-head">
        <span className="text-title">文本</span>
      </div>
      {/* B19 IME 防打断：非受控 ItextArea */}
      <ItextArea
        className="text-node-input nodrag nowheel"
        value={text}
        placeholder="文本随手记…"
        onValueInput={value => canvas?.onNodeText?.(id, value)}
        onBlur={() => canvas?.onInstructionFlush?.(id)}
      />
      <Ports />
      <ResizeHandle mode="card" />
    </div>
  )
}

// 素材节点（C8.1）：与产物节点同款预览形态——图片直显缩略/video 海报点击挂 controls/audio 条/文本弹预览浮层。
// 素材路径是绝对路径：/deepboard-dev/api/file 只收项目内相对路径，不在项目下（relPathUnder 为 null）保持路径卡。
export function AssetNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const path = typeof data?.path === 'string' ? data.path : ''
  const base = path.split(/[\\/]/).pop() ?? path
  const [mounted, setMounted] = useState(false)
  const [failed, setFailed] = useState(false)
  const [preview, setPreview] = useState(false)
  const dot = path.lastIndexOf('.')
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : ''
  const isImage = IMAGE_EXTS.has(ext)
  const isVideo = VIDEO_EXTS.has(ext)
  const isAudio = AUDIO_EXTS.has(ext)
  const isText = TEXT_ASSET_EXTS.has(ext)
  const rel = relPathUnder(canvas?.cwd, path)
  // S13-T2 登记表围栏配套：项目内走相对路径照旧；项目外素材改走绝对路径——
  // host 端 /deepboard-dev/api/file 已按「登记表三来源」放行画布登记过的素材/产物，未登记仍 403。
  const queryPath = rel !== null ? rel : path
  const src = path !== '' && typeof canvas?.cwd === 'string' && canvas.cwd !== ''
    ? `/deepboard-dev/api/file?cwd=${encodeURIComponent(canvas.cwd)}&path=${encodeURIComponent(queryPath)}`
    : ''
  const previewable = src !== '' && (isImage || isVideo || isAudio || isText)
  // S11/M3 折叠态：收成小条，点击展开
  if (data.collapsed === true) return <CollapsedStrip id={id} label={`▤ 素材 · ${base || '未选择'}`} tint={data.tint} />
  return (
    <div className="node-card asset-node" style={{ ...cardSizeStyle(data), ...(tintStyle(data.tint) ?? {}) }}>
      <NodeBar id={id} locked={data.locked === true} />
      <div className="node-head">
        <span className="asset-title">▤ 素材</span>
        <span className="head-meta">{base || '未选择'}</span>
      </div>
      {/* N3 死区修复：媒体控件/播放海报/文件卡挂 nodrag（只吃点击不吃拖拽启动，原生控制不受卡拖干扰）；
          图片不挂——按住图片即可拖走整卡（恢复拖拽面） */}
      {isImage && failed ? (
        <div className="artifact-skeleton">
          素材未就绪
          <button type="button" className="artifact-retry nodrag" onClick={() => setFailed(false)}>重试</button>
        </div>
      ) : !previewable ? (
        <div className="asset-path" title={path}>{path || '（无路径）'}</div>
      ) : isImage ? (
        <img className="artifact-media asset-media" src={src} alt={base} onError={() => setFailed(true)} />
      ) : isVideo && mounted ? (
        <video className="artifact-media nodrag" src={src} controls autoPlay />
      ) : isVideo ? (
        <div className="artifact-poster nodrag" role="button" tabIndex={0} onClick={() => setMounted(true)}>▶ 播放</div>
      ) : isAudio ? (
        <audio className="artifact-audio nodrag" controls src={src} />
      ) : (
        <button
          type="button"
          className="artifact-filecard artifact-view nodrag"
          title={`预览 ${path}`}
          onClick={() => setPreview(true)}
        >📄 {base}</button>
      )}
      {preview && isText ? <ArtifactTextPreview title={base} rel={rel} src={src} onClose={() => setPreview(false)} /> : null}
      {/* A2 素材备注：给这条素材写要求/备注，随画布持久化并拼进发给 AI 的素材路 */}
      <textarea
        className="asset-note nodrag nowheel"
        value={typeof data?.note === 'string' ? data.note : ''}
        placeholder="给这条素材写要求/备注…"
        onChange={event => canvas?.onAssetNote?.(id, event.target.value)}
        onBlur={() => canvas?.onInstructionFlush?.(id)}
      />
      <Ports />
      <ResizeHandle mode="card" />
    </div>
  )
}

// S13-T1：显示标签补 pdf（host 按扩展名硬推断的真实类型；表外类型仍兜底「产物」）
const ART_LABEL = { text: '文本', image: '图片', video: '视频', audio: '音频', file: '文件', transcript: '逐字稿', pdf: 'PDF', html: '网页' }

// 轻量 markdown 渲染（C8.2）：先整体 HTML escape 再做有限替换（防 XSS），纯函数、零依赖。
// 支持：标题 #~####、无序/有序列表、围栏代码块 ```、行内代码 `、粗体 **、引用 >。
const MD_ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, ch => MD_ESCAPE[ch])
}

// 行内替换：输入已整体 escape，这里只注入自己的标签，用户内容不会变成裸 HTML。
function mdInline(text) {
  return text
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
}

function renderMarkdown(source) {
  const lines = escapeHtml(String(source)).split(/\r\n|\r|\n/)
  const out = []
  let listType = null
  let inCode = false
  let codeBuffer = []
  const closeList = () => {
    if (listType !== null) { out.push(`</${listType}>`); listType = null }
  }
  for (const line of lines) {
    if (/^```/.test(line)) {
      if (inCode) { out.push(`<pre><code>${codeBuffer.join('\n')}</code></pre>`); codeBuffer = []; inCode = false }
      else { closeList(); inCode = true }
      continue
    }
    if (inCode) { codeBuffer.push(line); continue }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading !== null) {
      closeList()
      out.push(`<h${heading[1].length}>${mdInline(heading[2])}</h${heading[1].length}>`)
      continue
    }
    const unordered = /^\s*[-*+]\s+(.*)$/.exec(line)
    if (unordered !== null) {
      if (listType !== 'ul') { closeList(); out.push('<ul>'); listType = 'ul' }
      out.push(`<li>${mdInline(unordered[1])}</li>`)
      continue
    }
    const ordered = /^\s*\d+[.、]\s*(.*)$/.exec(line)
    if (ordered !== null) {
      if (listType !== 'ol') { closeList(); out.push('<ol>'); listType = 'ol' }
      out.push(`<li>${mdInline(ordered[1])}</li>`)
      continue
    }
    // '>' 已被 escape 成 &gt;，按引用行识别
    const quote = /^&gt;\s?(.*)$/.exec(line)
    if (quote !== null) {
      closeList()
      out.push(`<blockquote>${mdInline(quote[1])}</blockquote>`)
      continue
    }
    closeList()
    out.push(line.trim() === '' ? '' : `<p>${mdInline(line)}</p>`)
  }
  if (inCode) out.push(`<pre><code>${codeBuffer.join('\n')}</code></pre>`)
  closeList()
  return out.join('\n')
}

// 绝对路径拼接（仅展示/复制用，Windows 下混用分隔符可被系统接受）。
function joinPath(cwdValue, relValue) {
  return `${String(cwdValue).replace(/[\\/]+$/, '')}/${String(relValue).replace(/^[\\/]+/, '')}`
}

// P34 图片大图预览浮层：卡面限高后的原图全览（滚动查看），点外/Esc 关闭——与文本预览同壳。
function ArtifactImagePreview({ title, rel, src, onClose }) {
  const boxRef = useRef(null)
  useDismiss(boxRef, onClose)
  return createPortal(
    <div className="artifact-preview" ref={boxRef}>
      <div className="artifact-preview-head">
        <span className="artifact-preview-title">{title}</span>
        <span className="artifact-preview-rel">{rel}</span>
        <button type="button" className="artifact-preview-close" aria-label="关闭预览" onClick={onClose}>✕</button>
      </div>
      <div className="artifact-imgfull"><img src={src} alt={title} /></div>
    </div>,
    document.body,
  )
}

// ── B5 产物文本预览划选批注的高亮小件 ──

// 把已验证的未决区间包上高亮 span（segments 来自 markSegmentsOf：升序+互不重叠）。
// 单个文本节点内从后往前包，保证先前计算的偏移不被切分破坏；跨节点的段逐节点包。
function wrapSegments(body, segments) {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const nodes = []
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) nodes.push(node)
  let offset = 0
  let segIndex = 0
  for (const node of nodes) {
    const nodeStart = offset
    const nodeEnd = offset + node.data.length
    offset = nodeEnd
    while (segIndex < segments.length && segments[segIndex].end <= nodeStart) segIndex += 1
    const overlapping = []
    for (let index = segIndex; index < segments.length && segments[index].start < nodeEnd; index += 1) {
      overlapping.push(segments[index])
    }
    for (const seg of overlapping.reverse()) {
      const from = Math.max(seg.start, nodeStart) - nodeStart
      const to = Math.min(seg.end, nodeEnd) - nodeStart
      if (to <= from || node.parentNode === null) continue
      const range = document.createRange()
      range.setStart(node, from)
      range.setEnd(node, to)
      const mark = document.createElement('span')
      mark.className = 'artifact-anno-mark'
      const hint = seg.quote.length > 40 ? `${seg.quote.slice(0, 39)}…` : seg.quote
      mark.title = `未决批注：${hint}`
      try { range.surroundContents(mark) } catch { /* 选区跨非文本节点等边界：跳过该小段 */ }
    }
  }
}

// 摘掉上一轮的高亮包裹并合并文本节点，回到无标记基线（effect 可重入的前提）
function unwrapAnnoMarks(body) {
  for (const mark of Array.from(body.querySelectorAll('span.artifact-anno-mark'))) {
    const parent = mark.parentNode
    if (parent === null) continue
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark)
    mark.remove()
  }
  body.normalize()
}

// 文本/逐字稿产物预览浮层：host 静态服务读全文，轻量 md 渲染；失败态（非 2xx/超时）给「重试」，点外/Esc 关闭。
// B5 划选批注：artifactId 非空（产物卡）时正文可划选 → 弹四件套 composer → canvas.submitAnnotation
// （target 与 stage-view 产物批注同形状：artifactId + selector{start=1 起字符偏移, exact=quote}）；
// 未决批注在正文内联高亮（错位/重叠降级只显列表），头部给未决数 chip=批注列表入口（复用 AnnotationListPanel，
// 行内可解决）。正文仍不可编辑（批注是旁车数据）。素材卡的文本预览不传 artifactId，保持纯只读。
function ArtifactTextPreview({ title, rel, src, onClose, artifactId = '' }) {
  const canvas = useContext(CanvasContext)
  const [content, setContent] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [composer, setComposer] = useState(null) // { x, y, start, quote } 划选批注输入态
  const [panel, setPanel] = useState(null) // { x, y } 批注列表锚点
  const boxRef = useRef(null)
  const bodyRef = useRef(null)
  // B5 复验 v3（真凶）：预览自身的「点外关闭」会把四件套/批注列表的点按当点外——它们 portal 到
  // document.body，不在 boxRef 子树 → 点「删/换/评/亮」任何一下，整个预览被关掉，输入窗口永远出不来。
  // 自定义 dismiss：点在预览内 **或** 标注类浮层（data-anno-portal）都放行；Esc 仍关预览。
  useEffect(() => {
    const onDown = event => {
      const target = event.target
      if (boxRef.current !== null && (boxRef.current.contains(target) || target.closest?.('[data-anno-portal]') !== null)) return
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
  useEffect(() => {
    let alive = true
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    setContent(null)
    setError(null)
    fetch(src, { signal: controller.signal })
      .then(res => (res.ok ? res.text() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then(text => { if (alive) setContent(text) })
      .catch(err => { if (alive) setError(err?.name === 'AbortError' ? '读取超时' : err?.message ?? String(err)) })
      .finally(() => clearTimeout(timer))
    return () => { alive = false; clearTimeout(timer) }
  }, [src, attempt])
  // 该产物的批注（含已解决——列表面板灰显）；chip 数与内联高亮只算未决
  const artifactAnnotations = artifactId === ''
    ? []
    : (Array.isArray(canvas?.annotations) ? canvas.annotations : []).filter(item => item?.target?.artifactId === artifactId)
  const pendingCount = artifactAnnotations.filter(item => item?.resolved !== true).length
  const annoSig = artifactAnnotations.map(item => `${item?.id ?? ''}:${item?.resolved === true ? 1 : 0}`).join('|')

  // 划选→偏移：选区两端相对正文容器的字符偏移（Range 串接长度=textContent 域），quote 全量规范化（不截断——大段划选存全量，对位引擎空白不敏感，B5 复验 v2）
  const onBodyMouseUp = event => {
    if (artifactId === '') return
    const selection = window.getSelection()
    const quote = normalizeQuoteFull(selection?.toString() ?? '')
    const range = selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
    const body = bodyRef.current
    if (quote === '' || range === null || body === null || body.contains(range.commonAncestorContainer) === false) {
      setComposer(null)
      return
    }
    const pre = document.createRange()
    pre.selectNodeContents(body)
    pre.setEnd(range.startContainer, range.startOffset)
    const start = pre.toString().length + 1 // 1 起字符偏移（与提交/host 校验同口径）
    if (start < 1) { setComposer(null); return }
    const rect = range.getBoundingClientRect()
    setComposer({ x: rect.left, y: rect.bottom + 6, start, quote })
  }

  // 提交：target 形状与 stage-view 的产物批注完全一致（artifactId+selector.start+quote）
  const submitComposer = ({ type, text }) => {
    if (composer === null || artifactId === '') return
    const annotation = {
      id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      target: {
        artifactId,
        selector: { start: composer.start, exact: composer.quote, prefix: '', suffix: '' },
      },
      body: { type, value: text, created: new Date().toISOString(), creator: 'human' },
      resolved: false,
    }
    setComposer(null)
    window.getSelection()?.removeAllRanges()
    canvas?.submitAnnotation?.(annotation)
  }

  const openPanel = event => {
    const rect = event.currentTarget.getBoundingClientRect()
    setPanel({ x: rect.left, y: rect.bottom + 6 })
  }

  // 未决批注内联高亮：先摘旧标记回基线再按校验通过的区间包裹；错位/重叠（markSegmentsOf 回 null）降级不标记。
  // 依赖用签名串——批注数组每轮 2s 轮询换新引用，签名不变就不重算。
  useEffect(() => {
    const body = bodyRef.current
    if (body === null) return undefined
    const unwrap = () => unwrapAnnoMarks(body)
    unwrap()
    const pending = artifactAnnotations.filter(item => item?.resolved !== true)
    if (artifactId === '' || pending.length === 0 || content === null) return undefined
    const segments = markSegmentsOf(body.textContent ?? '', pending)
    if (segments === null || segments.length === 0) return undefined
    wrapSegments(body, segments)
    return unwrap
  }, [content, artifactId, annoSig]) // eslint-disable-line react-hooks/exhaustive-deps

  return createPortal(
    <div className="artifact-preview" ref={boxRef}>
      <div className="artifact-preview-head">
        <span className="artifact-preview-title">{title}</span>
        <span className="artifact-preview-rel">{rel}</span>
        {artifactId !== '' && pendingCount > 0 ? (
          <button
            type="button"
            className="anno-chip anno-comment artifact-anno-chip"
            title="未决批注：点开列表可逐条解决"
            onClick={openPanel}
          >💬 批注×{pendingCount}</button>
        ) : null}
        <button type="button" className="artifact-preview-close" aria-label="关闭预览" onClick={onClose}>✕</button>
      </div>
      {error !== null ? (
        <div className="artifact-preview-note">
          读取失败：{error}
          <button type="button" className="artifact-retry" onClick={() => setAttempt(value => value + 1)}>重试</button>
        </div>
      ) : content === null ? (
        <div className="artifact-preview-note">读取中…</div>
      ) : (
        <div
          className="artifact-preview-body artifact-md"
          ref={bodyRef}
          onMouseUp={artifactId !== '' ? onBodyMouseUp : undefined}
          dangerouslySetInnerHTML={{ __html: renderMarkdown(content) }}
        />
      )}
      {composer !== null
        ? <AnnotationComposer anchor={composer} onClose={() => setComposer(null)} onSubmit={submitComposer} />
        : null}
      {panel !== null && artifactId !== '' ? (
        <AnnotationListPanel
          anchor={panel}
          annotations={artifactAnnotations}
          onResolve={id => canvas?.resolveAnnotation?.(id)}
          onClose={() => setPanel(null)}
        />
      ) : null}
    </div>,
    document.body,
  )
}

// file 类产物降级预览（T4）：不支持内嵌的类型给绝对路径展示 + 「复制路径」；「系统打开」进后置池不做。
function ArtifactFilePreview({ title, rel, absolutePath, onClose }) {
  const canvas = useContext(CanvasContext)
  const boxRef = useRef(null)
  useDismiss(boxRef, onClose)
  const copy = () => {
    navigator.clipboard?.writeText(absolutePath)
      .then(() => canvas?.notify?.('产物路径已复制'))
      .catch(() => canvas?.notify?.('复制失败：剪贴板不可用'))
  }
  return createPortal(
    <div className="artifact-preview" ref={boxRef}>
      <div className="artifact-preview-head">
        <span className="artifact-preview-title">{title}</span>
        <span className="artifact-preview-rel">{rel}</span>
        <button type="button" className="artifact-preview-close" aria-label="关闭预览" onClick={onClose}>✕</button>
      </div>
      <div className="artifact-preview-note">该类型不支持内嵌预览，可复制路径后在外部打开。</div>
      <div className="artifact-preview-copy">
        <code className="artifact-preview-path">{absolutePath}</code>
        <button type="button" className="artifact-copy-btn nodrag" onClick={copy}>复制路径</button>
      </div>
    </div>,
    document.body,
  )
}

// 产物节点形态：image 直显；video 首帧海报点击挂 controls；audio 条；text/transcript 点击弹预览；
// file 等内嵌不了的类型弹「复制路径」浮层（T4 降级方案）；骨架失败态给重试（C7）。
// S11/M3：逐句批注/挂回双挂法等菜单动作收敛进画布级注册表菜单（menu-registry），卡上不再挂菜单。
export function ArtifactNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const art = typeof data?.art === 'string' ? data.art : 'file'
  const rel = typeof data?.rel === 'string' ? data.rel : ''
  const title = typeof data?.title === 'string' && data.title !== '' ? data.title : '产物'
  const [mounted, setMounted] = useState(false)
  const [failed, setFailed] = useState(false)
  const [preview, setPreview] = useState(false)
  const src = rel !== '' && typeof canvas?.cwd === 'string' && canvas.cwd !== ''
    ? `/deepboard-dev/api/file?cwd=${encodeURIComponent(canvas.cwd)}&path=${encodeURIComponent(rel)}`
    : ''
  const previewable = (art === 'text' || art === 'transcript') && src !== ''
  // C9 谱系徽章 + B5 划选批注共用：按 rel 定位本产物的 episode.artifacts 条目（entry.id=批注 target.artifactId）
  const artifacts = Array.isArray(canvas?.artifacts) ? canvas.artifacts : []
  const selfEntry = rel === '' ? undefined : artifacts.find(item => item !== null && typeof item === 'object' && item.rel === rel)
  const artifactId = typeof selfEntry?.id === 'string' && selfEntry.id !== '' ? selfEntry.id : ''
  const lineage = (() => {
    if (selfEntry === undefined) return null
    if (typeof selfEntry.derivedFrom !== 'string' || selfEntry.derivedFrom === '') return null
    const byId = new Map(artifacts.map(item => [item?.id, item]))
    const versionOf = item => {
      let version = 1
      const seen = new Set([item?.id])
      let cursor = byId.get(typeof item?.derivedFrom === 'string' ? item.derivedFrom : '')
      while (cursor !== undefined && seen.has(cursor.id) === false && seen.size < 64) {
        seen.add(cursor.id)
        version += 1
        cursor = byId.get(typeof cursor?.derivedFrom === 'string' ? cursor.derivedFrom : '')
      }
      return version
    }
    const parent = byId.get(selfEntry.derivedFrom)
    if (parent === undefined) return null
    return { v: versionOf(selfEntry), pv: versionOf(parent), parentTitle: typeof parent.title === 'string' ? parent.title : '产物' }
  })()
  // S11/M3 折叠态：收成小条，点击展开
  if (data.collapsed === true) return <CollapsedStrip id={id} label={title} tint={data.tint} />
  return (
    <div className="node-card artifact-node" style={{ ...cardSizeStyle(data), ...(tintStyle(data.tint) ?? {}) }}>
      <NodeBar id={id} locked={data.locked === true} />
      <div className="node-head">
        <span className="artifact-tag">{ART_LABEL[art] ?? '产物'}</span>
        <span className="artifact-title">{title}</span>
        {lineage !== null ? (
          <span className="artifact-lineage" title={`改写自 ${lineage.parentTitle}`}>v{lineage.v} ← v{lineage.pv}</span>
        ) : null}
      </div>
      {/* N3 死区修复：媒体控件/播放海报/文件卡挂 nodrag（只吃点击不吃拖拽启动）；图片不挂=可拖面 */}
      {src === '' || failed ? (
        <div className="artifact-skeleton">
          产物未就绪
          {failed ? <button type="button" className="artifact-retry nodrag" onClick={() => setFailed(false)}>重试</button> : null}
        </div>
      ) : art === 'html' ? (
        // P34 网页产物：卡面直接实时渲染（限高可滚），不用截图当图片。
        // nodrag=卡内滚动不拖卡；nowheel=iframe 里滚轮滚页面不缩放画布；sandbox 无 allow-scripts（纯样式页安全）。
        <div className="artifact-htmlwrap nodrag nowheel">
          <iframe className="artifact-iframe" src={src} sandbox="allow-same-origin" title={title} loading="lazy" />
          <span className="artifact-htmlhint">网页实时渲染 · 滚轮/拖动条查看</span>
        </div>
      ) : art === 'image' ? (
        // P34 图片限高：全页截图不再撑爆画布；点击弹大图预览
        <img
          className="artifact-media artifact-imgcap"
          src={src}
          alt={title}
          title="点击查看大图"
          onClick={() => setPreview(true)}
          onError={() => setFailed(true)}
        />
      ) : art === 'video' && mounted ? (
        <video className="artifact-media nodrag" src={src} controls autoPlay />
      ) : art === 'video' ? (
        <div className="artifact-poster nodrag" role="button" tabIndex={0} onClick={() => setMounted(true)}>▶ 播放</div>
      ) : art === 'audio' ? (
        <audio className="artifact-audio nodrag" controls src={src} />
      ) : previewable ? (
        <button
          type="button"
          className="artifact-filecard artifact-view nodrag"
          title={`预览 ${rel}`}
          onClick={() => setPreview(true)}
        >📄 {ART_LABEL[art] ?? '产物'} · {rel}</button>
      ) : (
        <button
          type="button"
          className="artifact-filecard artifact-view nodrag"
          title="查看路径信息"
          onClick={() => setPreview(true)}
        >{ART_LABEL[art] ?? '产物'} · {rel}</button>
      )}
      {preview && previewable ? <ArtifactTextPreview title={title} rel={rel} src={src} artifactId={artifactId} onClose={() => setPreview(false)} /> : null}
      {preview && art === 'image' ? (
        // P34 大图预览浮层：限高卡的原图全览
        <ArtifactImagePreview title={title} rel={rel} src={src} onClose={() => setPreview(false)} />
      ) : null}
      {preview && !previewable ? (
        <ArtifactFilePreview
          title={title}
          rel={rel}
          absolutePath={typeof canvas?.cwd === 'string' && canvas.cwd !== '' && rel !== '' ? joinPath(canvas.cwd, rel) : rel}
          onClose={() => setPreview(false)}
        />
      ) : null}
      <Ports />
      <ResizeHandle mode="card" />
    </div>
  )
}

// B3 容器重命名：双击标题就地编辑（inline input → patchNodeData 改 data.title → persist）。
// 清空提交=删除 data.title（patchNodeData 空串删键口径），标题回落「容器」；Esc 取消不落盘。
export function GroupNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const title = typeof data?.title === 'string' && data.title !== '' ? data.title : '容器'
  const commit = () => {
    canvas?.patchNodeData?.(id, { title: value.trim() })
    setEditing(false)
  }
  const startEdit = event => {
    event.stopPropagation()
    setValue(typeof data?.title === 'string' && data.title !== '' ? data.title : '')
    setEditing(true)
  }
  return (
    <div className="group-node">
      {/* N3 死区修复：容器头不再挂 nodrag/nowheel——标题行可拖走整个容器，滚轮缩放不失效 */}
      {editing ? (
        <input
          className="group-node-title-input nodrag"
          value={value}
          autoFocus
          onFocus={event => event.target.select()}
          onChange={event => setValue(event.target.value)}
          onBlur={commit}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); event.target.blur() }
            if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); setEditing(false) }
          }}
        />
      ) : (
        <div className="group-node-title" title="双击重命名" onDoubleClick={startEdit}>{title}</div>
      )}
      {/* P23 容器缩放把手：右下角横纵向拖拽改容器尺寸（style.width/height，随画布持久化） */}
      <ResizeHandle mode="group" />
    </div>
  )
}

// S15 网页链接卡：URL 粘贴/AI 挂链接 → 卡面 iframe 实时预览。
// 跨站 X-Frame-Options/CSP frame-ancestors 会拒绝被嵌（无法从跨域探测）——卡面常驻
// 「浏览器打开/复制链接」兜底按钮；iframe sandbox 不给 allow-same-origin（外站本就跨域）。
export function LinkNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const url = typeof data?.url === 'string' ? data.url : ''
  const [failed, setFailed] = useState(false)
  const host = (() => {
    try { return new URL(url).host } catch { return url.slice(0, 40) }
  })()
  return (
    <div className="node-card link-node" style={{ ...cardSizeStyle(data), ...(tintStyle(data.tint) ?? {}) }}>
      <NodeBar id={id} locked={data.locked === true} />
      <div className="node-head">
        <span className="artifact-tag">网页</span>
        <span className="artifact-title" title={url}>{host}</span>
      </div>
      {url === '' || failed ? (
        <div className="artifact-skeleton">
          该站点禁止内嵌预览
          <div className="link-actions nodrag">
            <button type="button" onClick={() => { navigator.clipboard?.writeText(url); canvas?.notify?.('链接已复制') }}>复制链接</button>
          </div>
        </div>
      ) : (
        <div className="artifact-htmlwrap nodrag nowheel">
          <iframe
            className="artifact-iframe"
            src={url}
            title={url}
            loading="lazy"
            onError={() => setFailed(true)}
          />
          <div className="link-actions nodrag">
            <button type="button" title="用新窗口打开（部分站点禁止内嵌）" onClick={() => window.open(url, '_blank', 'noopener')}>🌐 浏览器打开</button>
            <button type="button" onClick={() => { navigator.clipboard?.writeText(url); canvas?.notify?.('链接已复制') }}>复制链接</button>
            {failed ? <button type="button" className="artifact-retry" onClick={() => setFailed(false)}>重试内嵌</button> : null}
          </div>
        </div>
      )}
      <Ports />
      <ResizeHandle mode="card" />
    </div>
  )
}

// ── S16-B EM 只读适配器组件（em_project 聚合仪表盘 + em_step 按需下钻）──
// 数据只存 data.emCwd/stepId，摘要活取：mount + 每 2s 轮询节拍（订阅 poll-clock，S17-A 起
// 不再经 context pollTick 整树重渲染）fetch /deepboard-dev/api/em/summary，不持久化快照
// ——.em 账本随时在变，卡面永远反映最新态。
// 加载/失败态有占位（失败给「读取失败+重试」）；卡片可删（只读映射卡，删除不影响 .em）。

// emCwd 末段目录名（与 lib/em_summary.js emTitleOf 同口径；nodes.jsx 不 import lib 私件，就地一份）
const emTitleOf = emCwd => String(emCwd ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''

// 文本截断（卡面一行省略由 CSS 兜底，这里先按字数剪，超长 tooltip 有全文）
const emClip = (text, max) => {
  const value = typeof text === 'string' ? text.trim() : ''
  if (value === '') return ''
  return value.length > max ? `${value.slice(0, max)}…` : value
}

// 摘要活取 hook：mount + 轮询节拍/attempt 变化时 fetch；刷新期间保留上一份好数据（不闪空）。
// S17-A：节拍从 context pollTick（每 2s 整树重渲染）改为订阅轮询时钟（poll-clock.js pub/sub）——
// 时钟通知只 bump 本地 beat（仅本卡重渲染），其余画布不再陪跑。
// 返回 [state, retry]——state={loading, summary, error}，retry 供失败态「重试」按钮手动重拉。
function useEmSummary(emCwd, clock) {
  const [state, setState] = useState({ loading: true, summary: null, error: '' })
  const [attempt, setAttempt] = useState(0)
  const [beat, setBeat] = useState(0)
  useEffect(() => (
    typeof clock?.subscribe === 'function' ? clock.subscribe(() => setBeat(value => value + 1)) : undefined
  ), [clock])
  useEffect(() => {
    if (typeof emCwd !== 'string' || emCwd === '') {
      setState({ loading: false, summary: null, error: '未设置 EM 项目目录' })
      return undefined
    }
    let alive = true
    setState(current => ({ ...current, loading: true, error: '' }))
    fetchEmSummary(emCwd)
      .then(body => { if (alive) setState({ loading: false, summary: body?.summary ?? null, error: '' }) })
      .catch(error => { if (alive) setState({ loading: false, summary: null, error: error?.message ?? String(error) }) })
    return () => { alive = false }
  }, [emCwd, beat, attempt])
  return [state, () => setAttempt(value => value + 1)]
}

// 加载/失败占位（两卡共用）
function EmSummaryState({ state, retry }) {
  if (state.loading && state.summary === null) return <div className="em-state">读取 EM 账本中…</div>
  if (state.error !== '') {
    return (
      <div className="em-state em-error">
        读取失败：{state.error}
        <button type="button" className="artifact-retry nodrag" onClick={retry}>重试</button>
      </div>
    )
  }
  return null
}

// EM 项目卡（聚合视图，常驻 1 张）：标题=项目目录名；当前步骤一行（原文）；步骤 chips
// （features/README.md 索引表，chip=S<N>+状态截断，点击下钻）；阻塞徽章（黄底「⚠ N 项待办」）；
// 最近决策一行（截断）。
export function EmProjectNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const emCwd = typeof data?.emCwd === 'string' ? data.emCwd : ''
  const [state, retry] = useEmSummary(emCwd, canvas?.pollClock)
  const summary = state.summary
  const steps = Array.isArray(summary?.steps) ? summary.steps : []
  const blockers = Array.isArray(summary?.blockers) ? summary.blockers : []
  const title = summary?.title || emTitleOf(emCwd) || 'EM 项目'
  if (data.collapsed === true) return <CollapsedStrip id={id} label={`▣ EM · ${title}`} tint={data.tint} />
  return (
    <div className="node-card em-project-node" style={{ ...cardWidthStyle(data), ...(tintStyle(data.tint) ?? {}) }}>
      <NodeBar id={id} locked={data.locked === true} />
      <div className="node-head">
        <span className="em-tag">EM</span>
        <span className="em-title" title={emCwd}>{title}</span>
        {blockers.length > 0 ? (
          <span className="em-blockers" title={blockers.map(item => `☐ ${item}`).join('\n')}>⚠ {blockers.length} 项待办</span>
        ) : null}
      </div>
      <EmSummaryState state={state} retry={retry} />
      {state.error === '' && summary !== null ? (
        <>
          <div className="em-row" title={summary.current || ''}>
            <span className="em-row-tag">当前</span>
            <span className="em-row-text nodrag">{emClip(summary.current, 90) || '（state.md 未写当前步骤）'}</span>
          </div>
          {steps.length > 0 ? (
            <div className="em-steps">
              {steps.map(step => (
                <button
                  key={step.id}
                  type="button"
                  className="em-step-chip nodrag"
                  title={`${step.id} ${step.name || ''}｜${step.status || ''}\n点击下钻步骤卡`}
                  onClick={() => canvas?.addEmStepCard?.(emCwd, step.id)}
                >{step.id} {emClip(step.status, 10)}</button>
              ))}
            </div>
          ) : (
            <div className="em-state">（features/README.md 无步骤索引）</div>
          )}
          <div className="em-row" title={summary.decision || ''}>
            <span className="em-row-tag">决策</span>
            <span className="em-row-text nodrag">{emClip(summary.decision, 80) || '（暂无关键决策）'}</span>
          </div>
        </>
      ) : null}
      <Ports />
      <ResizeHandle mode="card" />
    </div>
  )
}

// EM 步骤卡（按需下钻）：data={emCwd, stepId}——从摘要 steps 找该步渲染名称/状态徽章/所在目录；
// 账本无此步给「步骤不存在」；同样活取摘要。
export function EmStepNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const emCwd = typeof data?.emCwd === 'string' ? data.emCwd : ''
  const stepId = typeof data?.stepId === 'string' ? data.stepId : ''
  const [state, retry] = useEmSummary(emCwd, canvas?.pollClock)
  const summary = state.summary
  const step = (Array.isArray(summary?.steps) ? summary.steps : []).find(item => item?.id === stepId) ?? null
  if (data.collapsed === true) return <CollapsedStrip id={id} label={`▣ EM · ${stepId || '步骤'}`} tint={data.tint} />
  return (
    <div className="node-card em-step-node" style={{ ...cardWidthStyle(data), ...(tintStyle(data.tint) ?? {}) }}>
      <NodeBar id={id} locked={data.locked === true} />
      <div className="node-head">
        <span className="em-tag">EM</span>
        <span className="em-title">{stepId || 'EM 步骤'}</span>
      </div>
      <EmSummaryState state={state} retry={retry} />
      {state.error === '' && summary !== null ? (
        step === null ? (
          <div className="em-state">步骤不存在：{stepId || '（未指定）'}</div>
        ) : (
          <>
            <div className="em-step-name" title={step.name}>{step.name || '（无名称）'}</div>
            <div className="em-step-status">状态：<span className="em-status-badge">{step.status || '（未知）'}</span></div>
            <div className="em-step-dir" title={emCwd}>所在目录：{emTitleOf(emCwd) || emCwd || '（未知）'}</div>
          </>
        )
      ) : null}
      <Ports />
      <ResizeHandle mode="card" />
    </div>
  )
}

// ── S16-C kb 知识卡（vault 只读映射卡，绿系）──
// 数据只存 data={vault, file} 指针不存内容，卡面活取：mount + 每 2s 轮询节拍（订阅 poll-clock）
// fetch /deepboard-dev/api/kb/card。展示 title/status/origin 回链（出处=project·step）/正文截断
// （host 已剪，CSS 限高）。加载/失败态有占位；只读映射卡可删（DELETABLE_TYPES），删除不动 vault。

// 知识卡活取 hook：与 useEmSummary 同款——mount + 轮询节拍/attempt 变化时 fetch（S17-A：订阅
// 轮询时钟，不再经 context pollTick 整树重渲染），刷新期间保留上一份好数据（不闪空）；返回 [state, retry]。
function useKbCard(vault, file, clock) {
  const [state, setState] = useState({ loading: true, card: null, error: '' })
  const [attempt, setAttempt] = useState(0)
  const [beat, setBeat] = useState(0)
  useEffect(() => (
    typeof clock?.subscribe === 'function' ? clock.subscribe(() => setBeat(value => value + 1)) : undefined
  ), [clock])
  useEffect(() => {
    if (typeof vault !== 'string' || vault === '' || typeof file !== 'string' || file === '') {
      setState({ loading: false, card: null, error: '缺 vault/file 指针（卡数据不完整）' })
      return undefined
    }
    let alive = true
    setState(current => ({ ...current, loading: true, error: '' }))
    fetchKbCard(vault, file)
      .then(body => { if (alive) setState({ loading: false, card: body?.card ?? null, error: '' }) })
      .catch(error => { if (alive) setState({ loading: false, card: null, error: error?.message ?? String(error) }) })
    return () => { alive = false }
  }, [vault, file, beat, attempt])
  return [state, () => setAttempt(value => value + 1)]
}

// kb 卡加载/失败占位
function KbCardState({ state, retry }) {
  if (state.loading && state.card === null) return <div className="kb-state">读取知识卡中…</div>
  if (state.error !== '') {
    return (
      <div className="kb-state kb-error">
        读取失败：{state.error}
        <button type="button" className="artifact-retry nodrag" onClick={retry}>重试</button>
      </div>
    )
  }
  return null
}

// 知识卡组件：标题（正文一级标题，活取前回退文件名主干）+ 状态徽章 + 出处行（origin 回链
// project·step，来源 vault 的卡文件）+ 正文截断。origin 解析用 lib/kb_cards.js 的 parseOrigin。
export function KbCardNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const vault = typeof data?.vault === 'string' ? data.vault : ''
  const file = typeof data?.file === 'string' ? data.file : ''
  const [state, retry] = useKbCard(vault, file, canvas?.pollClock)
  const card = state.card
  const origin = parseOrigin(card?.origin)
  const stem = file !== '' ? file.split('/').pop()?.replace(/\.(md|markdown)$/i, '') ?? '' : ''
  const title = (typeof card?.title === 'string' && card.title !== '' ? card.title : stem) || '知识卡'
  const status = typeof card?.status === 'string' && card.status !== '' ? card.status : ''
  const originText = [origin.project, origin.step].filter(Boolean).join(' · ')
  if (data.collapsed === true) return <CollapsedStrip id={id} label={`▤ 知识卡 · ${title}`} tint={data.tint} />
  return (
    <div className="node-card kb-card-node" style={{ ...cardWidthStyle(data), ...(tintStyle(data.tint) ?? {}) }}>
      <NodeBar id={id} locked={data.locked === true} />
      <div className="node-head">
        <span className="kb-tag">KB</span>
        <span className="kb-title" title={file}>{title}</span>
        {status !== '' ? <span className="kb-status">{status}</span> : null}
      </div>
      <KbCardState state={state} retry={retry} />
      {state.error === '' && card !== null ? (
        <>
          {originText !== '' ? (
            <div className="kb-origin" title={`origin：${typeof card.origin === 'string' && card.origin !== '' ? card.origin : file}`}>
              <span className="kb-origin-tag">出处</span>
              <span className="kb-origin-text nodrag">{originText}</span>
            </div>
          ) : null}
          {typeof card?.body === 'string' && card.body !== '' ? (
            <div className="kb-body nodrag">{card.body}</div>
          ) : null}
        </>
      ) : null}
      <Ports />
      <ResizeHandle mode="card" />
    </div>
  )
}

// ── S16-A 卡种组件表（视图层）──
// 与数据层 node-registry.js 的配对表：canvas.jsx 的 nodeTypes 只认这张表。
// 新卡种两步接入：node-registry.js 注册一条 def（数据接缝，node --test 可测）+ 在此给组件
// 并登记一行（视图层，.jsx——Node 测试解析不了 JSX，所以两层分文件）。unknown 不是注册卡种，
// 是未注册 kind 的兜底视图，数据层没有它的 def。
// S17-A 性能快赢（B21）：全表 React.memo——props 不变的卡在父级重渲染（真实 episode/context
// 变更）时跳过 render；轮询空闲期整树零重渲染的口径由 canvas.jsx 轮询变更检测 + 轮询时钟保证。
export const NODE_COMPONENTS = {
  shot: memo(ShotNode), ai: memo(AiNode), deliverable: memo(DeliverableNode), unknown: memo(UnknownNode),
  sticky: memo(StickyNode), text: memo(TextNode), asset: memo(AssetNode), artifact: memo(ArtifactNode), group: memo(GroupNode),
  link: memo(LinkNode),
  em_project: memo(EmProjectNode), em_step: memo(EmStepNode),
  kb_card: memo(KbCardNode),
}
