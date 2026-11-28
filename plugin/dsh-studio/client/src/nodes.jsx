import { useContext, useEffect, useRef, useState } from 'react'
import { Handle, Position } from '@xyflow/react'
import { CanvasContext } from './context.js'
import { AnnotationComposer, AnnotationListPanel } from './annotate.jsx'
import { KIND_LABEL } from './bridge.js'

// 不分端口类型：loose 模式下左右把手都能起连线。
function Ports() {
  return (
    <>
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />
    </>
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

export function ShotNode({ data }) {
  const canvas = useContext(CanvasContext)
  const row = canvas?.rowsByNo?.[data.rxx] ?? null
  const card = canvas?.cards?.[data.rxx] ?? null
  const counts = canvas?.annoCounts?.[data.rxx] ?? {}
  const annotations = (canvas?.annotations ?? []).filter(item => item.rxx === data.rxx)
  const [composer, setComposer] = useState(null)
  const [panel, setPanel] = useState(null)
  const [sendState, runSend] = useSendState()

  const onTextMouseUp = event => {
    const selection = window.getSelection()
    const quote = (selection?.toString() ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
    const range = selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
    if (quote === '' || range === null || !event.currentTarget.contains(range.commonAncestorContainer)) {
      setComposer(null)
      return
    }
    const rect = range.getBoundingClientRect()
    setComposer({ x: rect.left, y: rect.bottom + 6, quote })
  }

  const submitComposer = ({ kind, text }) => {
    const annotation = {
      id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      rxx: data.rxx,
      kind,
      quote: composer?.quote ?? '',
      text,
      resolved: false,
      createdAt: new Date().toISOString(),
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
    <div className="node-card shot-node">
      <div className="node-head">
        <span className={`status-dot ${card === null ? 'no-card' : 'has-card'}`} />
        <span className="shot-no">{row?.no ?? data.rxx}</span>
        <span className="shot-section">{row?.section || '镜头'}</span>
        <span className="anno-chips">
          {CHIP_ORDER.filter(kind => (counts[kind] ?? 0) > 0).map(kind => (
            <button
              key={kind}
              type="button"
              className={`anno-chip anno-${kind}`}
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
      <div className="design-block" onMouseUp={onTextMouseUp}>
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
      <Ports />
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
  dead: { label: '已失效', cls: 'dead' },
}

export function AiNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const inputs = canvas?.aiInputs?.[id] ?? 0
  const runnable = (data.instruction ?? '').trim() !== '' && inputs > 0
  const [sendState, runSend] = useSendState()
  const conversation = (canvas?.conversations ?? []).find(item => item.id === data.conversation) ?? null
  const sessionId = conversation?.sessionId ?? null
  const snapshot = canvas?.ctx?.sessions?.list?.getSnapshot?.()
  const status = sessionId === null
    ? 'none'
    : snapshot?.byId?.[sessionId] === undefined
      ? 'dead'
      : snapshot.byId[sessionId].running === true ? 'running' : 'idle'
  const statusInfo = CONV_STATUS[status]
  return (
    <div className="node-card ai-node">
      <div className="node-head">
        <span className="ai-title">◆ AI 处理器</span>
        <span className="head-meta">{inputs > 0 ? `${inputs} 路输入` : '输入按连线顺序'}</span>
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
          >技能：{conversation.skill.split(':').pop()}</button>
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
      <textarea
        className="ai-instruction nodrag nowheel"
        value={data.instruction ?? ''}
        placeholder="写一句话要求，连线后可一键处理"
        onChange={event => canvas?.onInstruction?.(id, event.target.value)}
        onBlur={() => canvas?.onInstructionFlush?.(id)}
      />
      <div className="node-foot">
        <span className="ai-model">模型跟随会话</span>
        <button
          type="button"
          className="ai-run nodrag"
          disabled={!runnable || sendState !== 'idle'}
          title={runnable ? '素材发往该元素绑定的会话' : '写一句要求，并从上游连入至少一条素材'}
          onClick={() => runSend(() => canvas.processAiNode(id))}
        >
          {sendState === 'sent' ? '已发送 ✓': sendState === 'sending' ? '发送中…' : '» 处理'}
        </button>
      </div>
      <Ports />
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
  return (
    <div className="node-card sticky-node">
      <textarea
        className="sticky-text nodrag nowheel"
        value={text}
        placeholder="便利贴：随手记…"
        onChange={event => canvas?.onNodeText?.(id, event.target.value.slice(0, 2000))}
        onBlur={() => canvas?.onInstructionFlush?.(id)}
      />
      <Ports />
    </div>
  )
}

export function TextNode({ id, data }) {
  const canvas = useContext(CanvasContext)
  const text = typeof data?.text === 'string' ? data.text : ''
  return (
    <div className="node-card text-node">
      <textarea
        className="text-node-input nodrag nowheel"
        value={text}
        placeholder="文本随手记…"
        onChange={event => canvas?.onNodeText?.(id, event.target.value)}
        onBlur={() => canvas?.onInstructionFlush?.(id)}
      />
      <Ports />
    </div>
  )
}

export function AssetNode({ data }) {
  const path = typeof data?.path === 'string' ? data.path : ''
  const base = path.split(/[\\/]/).pop() ?? path
  return (
    <div className="node-card asset-node">
      <div className="node-head">
        <span className="asset-title">▤ 素材</span>
        <span className="head-meta">{base || '未选择'}</span>
      </div>
      <div className="asset-path" title={path}>{path || '（无路径）'}</div>
      <Ports />
    </div>
  )
}

const ART_LABEL = { text: '文本', image: '图片', video: '视频', audio: '音频', file: '文件', transcript: '逐字稿' }

// 产物节点四形态：image 直显；video 首帧做海报点击挂 controls；audio 条；file/transcript 图标卡。
export function ArtifactNode({ data }) {
  const canvas = useContext(CanvasContext)
  const art = typeof data?.art === 'string' ? data.art : 'file'
  const rel = typeof data?.rel === 'string' ? data.rel : ''
  const title = typeof data?.title === 'string' && data.title !== '' ? data.title : '产物'
  const [mounted, setMounted] = useState(false)
  const [failed, setFailed] = useState(false)
  const src = rel !== '' && typeof canvas?.cwd === 'string' && canvas.cwd !== ''
    ? `/studio/api/file?cwd=${encodeURIComponent(canvas.cwd)}&path=${encodeURIComponent(rel)}`
    : ''
  return (
    <div className="node-card artifact-node">
      <div className="node-head">
        <span className="artifact-tag">{ART_LABEL[art] ?? '产物'}</span>
        <span className="artifact-title">{title}</span>
      </div>
      {src === '' || failed ? (
        <div className="artifact-skeleton">产物未就绪</div>
      ) : art === 'image' ? (
        <img className="artifact-media" src={src} alt={title} onError={() => setFailed(true)} />
      ) : art === 'video' && mounted ? (
        <video className="artifact-media" src={src} controls autoPlay />
      ) : art === 'video' ? (
        <div className="artifact-poster" role="button" tabIndex={0} onClick={() => setMounted(true)}>▶ 播放</div>
      ) : art === 'audio' ? (
        <audio className="artifact-audio" controls src={src} />
      ) : (
        <div className="artifact-filecard" title={rel}>{ART_LABEL[art] ?? '产物'} · {rel}</div>
      )}
      <Ports />
    </div>
  )
}

export function GroupNode({ data }) {
  return (
    <div className="group-node">
      <div className="group-node-title nodrag nowheel">{typeof data?.title === 'string' && data.title !== '' ? data.title : '容器'}</div>
    </div>
  )
}
