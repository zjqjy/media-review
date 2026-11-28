import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss } from './annotate.jsx'

// AI 处理器绑定向导：绑当前会话 / 新建会话 / 暂不绑定 / 选已有 + 技能下拉；onPick(mode, session, skill) 返回 {ok, error?}，ok 时自动关闭。
export function ConversationBindPanel({ currentSessionInfo, sessions, skills = [], initialSkill = '', onPick, onClose }) {
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [skill, setSkill] = useState(initialSkill)
  const boxRef = useRef(null)
  useDismiss(boxRef, onClose)

  const pick = async action => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await action()
      if (result?.ok === true) { onClose(); return }
      setError(result?.error ?? '绑定失败')
    } catch (err) {
      setError(err?.message ?? '绑定失败')
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div className="anno-composer conv-bind" ref={boxRef}>
      <div className="conv-bind-title">绑定 AI 处理器</div>
      <label className="conv-bind-skill">
        <span className="conv-bind-label">处理技能</span>
        <select value={skill} onChange={event => setSkill(event.target.value)}>
          <option value="">不指定技能（默认）</option>
          {skills.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <button
        type="button"
        className="conv-option"
        disabled={busy || currentSessionInfo === null}
        title={currentSessionInfo === null ? '当前没有打开的会话' : currentSessionInfo.title}
        onClick={() => pick(() => onPick('current', undefined, skill))}
      >绑当前会话</button>
      <button type="button" className="conv-option" disabled={busy} onClick={() => pick(() => onPick('create', undefined, skill))}>新建会话</button>
      <button type="button" className="conv-option ghost" disabled={busy} onClick={() => pick(() => onPick('skip', undefined, skill))}>暂不绑定</button>
      <div className="conv-bind-label">或选择已有会话</div>
      {sessions.length === 0 ? <div className="conv-bind-empty">没有可选会话</div> : sessions.map(session => (
        <button
          key={session.id}
          type="button"
          className="conv-option session-item"
          disabled={busy}
          onClick={() => pick(() => onPick('existing', session, skill))}
        >{session.displayTitle ?? session.title ?? session.id}</button>
      ))}
      {error !== null ? <p className="conv-bind-error">{error}</p> : null}
    </div>,
    document.body,
  )
}
