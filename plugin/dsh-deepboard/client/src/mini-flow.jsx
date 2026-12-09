import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss } from './annotate.jsx'
import { readConversation, sessionMiniFlow, thisRoundMessages } from './bridge.js'
import { computeDrawerPosition } from './anchor.js'

// C2 卡上迷你流：数据通道=retain 快照（bridge.sessionMiniFlow / readConversation，retain-release 在桥内配对）。
// 节流口径：抽屉关着时只刷状态行——挂画布轮询时钟（S17-A：pub/sub 订阅，不再经 context pollTick
// 整树重渲染），retain 拉取 8s 节流；抽屉打开=打开即拉一次 + 10s 定时刷新。
const POLL_CLOSED_MS = 8000
const POLL_OPEN_MS = 10000

// 迷你流 hook：返回 { running, failed, lastReply, lastPrompt, lastTurn } | null。
// clock=画布轮询时钟（poll-clock.js createPollClock 实例，身份恒定）；抽屉关着时订阅它驱动拉取。
export function useSessionMiniFlow(ctx, sessionId, open, clock) {
  const [flow, setFlow] = useState(null)
  const lastAtRef = useRef(0)
  const inflightRef = useRef(false)
  const load = useCallback(async () => {
    if (typeof sessionId !== 'string' || sessionId === '') return
    if (inflightRef.current === true) return
    if (Date.now() - lastAtRef.current < (open === true ? POLL_OPEN_MS : POLL_CLOSED_MS)) return
    inflightRef.current = true
    try {
      const next = await sessionMiniFlow(ctx, sessionId)
      lastAtRef.current = Date.now()
      if (next !== null) setFlow(next)
    } catch { /* 卡上迷你流失败静默，状态行走现有 2s 轮询 */ } finally {
      inflightRef.current = false
    }
  }, [ctx, open, sessionId])
  useEffect(() => {
    if (open !== true) return undefined
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    lastAtRef.current = 0 // 打开抽屉立即拉一次
    load()
    const timer = setInterval(load, POLL_OPEN_MS)
    return () => clearInterval(timer)
  }, [load, open, sessionId])
  useEffect(() => {
    // 抽屉关着：挂轮询时钟（挂上先拉一次，保持原 pollTick 依赖 effect 的首跑口径；8s 节流在 load 内）
    if (open === true) return undefined
    if (typeof clock?.subscribe !== 'function') return undefined
    load()
    return clock.subscribe(() => load())
  }, [clock, load, open])
  return flow
}

// 「本轮对话 ▸」抽屉：portal + useDismiss capture；本轮=自最近一次画布发起 prompt 之后的
// user/assistant 消息（无记录回退最后一个 turn）；读取失败=「在会话中打开」引导（探明快照
// 通道本身无消息历史，全文走同 retained binding 的 events.readPage，失败时降级）。
// P41 锚定：抽屉贴着发起按钮弹（anchor={x,y}=按钮右缘/顶缘视口坐标），不再固定钉窗口右下角；
// useLayoutEffect 实测抽屉尺寸算落点（消息异步到货高度变化后重测），anchor 缺省退回原右下角 dock。
export function ConversationDrawer({ ctx, sessionId, title, anchor = null, lastCanvasPromptAt, onOpenSession, onClose }) {
  const boxRef = useRef(null)
  useDismiss(boxRef, onClose)
  const [state, setState] = useState({ messages: null, error: null, running: false })
  const [attempt, setAttempt] = useState(0)
  const [pos, setPos] = useState(null)
  useLayoutEffect(() => {
    const box = boxRef.current
    if (anchor === null || box === null) { setPos(null); return }
    const rect = box.getBoundingClientRect()
    const next = computeDrawerPosition(
      anchor,
      { width: rect.width, height: rect.height },
      { width: window.innerWidth, height: window.innerHeight },
    )
    setPos(previous => (previous !== null && previous.left === next.left && previous.top === next.top ? previous : next))
  }, [anchor, state])
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const result = await readConversation(ctx, sessionId)
        if (!alive) return
        setState({
          messages: thisRoundMessages(result.messages, lastCanvasPromptAt),
          error: null,
          running: result.running === true,
        })
      } catch (error) {
        if (alive) setState(current => ({ messages: current.messages, error: error?.message ?? '本轮对话读取失败', running: false }))
      }
    }
    load()
    const timer = setInterval(load, POLL_OPEN_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [ctx, lastCanvasPromptAt, sessionId, attempt])
  const style = anchor === null
    ? undefined
    : pos ?? { left: anchor.x + 12, top: Math.max(8, anchor.y - 8) }
  return createPortal(
    <div className="mini-drawer" style={style} ref={boxRef}>
      <div className="mini-drawer-head">
        <span className="mini-drawer-title">本轮对话{state.running ? ' · 运行中' : ''} · {title || '会话'}</span>
        <button type="button" className="mini-drawer-btn" title="在 DSH 会话列表中打开该会话看全文" onClick={onOpenSession}>在会话中打开</button>
        <button type="button" className="mini-drawer-btn" aria-label="关闭本轮对话" onClick={onClose}>✕</button>
      </div>
      {state.error !== null ? (
        <div className="mini-drawer-empty">
          本轮对话读取失败：{state.error}
          <span className="mini-drawer-row">
            <button type="button" className="mini-drawer-btn" onClick={() => setAttempt(value => value + 1)}>重试</button>
            <button type="button" className="mini-drawer-btn" onClick={onOpenSession}>在会话中打开查看</button>
          </span>
        </div>
      ) : state.messages === null ? (
        <div className="mini-drawer-empty">读取中…</div>
      ) : state.messages.length === 0 ? (
        <div className="mini-drawer-empty">本轮还没有对话——从画布发起一次处理后，这里会出现这轮的问答流。</div>
      ) : (
        <div className="mini-drawer-body">
          {state.messages.map((item, index) => (
            <div key={index} className={`mini-msg mini-${item.role}`}>
              <span className="mini-msg-role">{item.role === 'user' ? '我（画布）' : 'AI'}</span>
              <span className="mini-msg-text">{item.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>,
    document.body,
  )
}
