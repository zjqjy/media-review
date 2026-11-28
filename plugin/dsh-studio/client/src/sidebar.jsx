import { useState } from 'react'
import { STAGES } from './stages.js'

// 会话绑定：episode.session 持久绑定 DSH 会话；绑定/解绑经 POST /studio/api/session，轮询刷新后跟着显示。
function SessionBinding({ episode, onBind, onUnbind }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const session = episode?.session ?? null
  const run = action => {
    if (busy) return
    setBusy(true)
    setError(null)
    Promise.resolve().then(action)
      .then(result => { if (result?.ok !== true) setError(result?.message ?? '操作失败') })
      .catch(err => setError(err?.message ?? String(err)))
      .finally(() => setBusy(false))
  }
  return (
    <div className="side-section session-bind">
      <div className="side-label">会话绑定</div>
      {session === null ? (
        <>
          <div className="session-none">◌ 未绑定会话</div>
          <button type="button" className="session-btn" disabled={busy} onClick={() => run(onBind)}>绑定当前会话</button>
        </>
      ) : (
        <>
          <div className="session-active" title={session.id}>● 会话：{session.title || session.id}</div>
          <button type="button" className="session-btn small" disabled={busy} onClick={() => run(onUnbind)}>解绑</button>
        </>
      )}
      {error !== null ? <p className="session-error">{error}</p> : null}
    </div>
  )
}

export function Sidebar({ episode, onBindSession, onUnbindSession }) {
  return (
    <aside className="studio-sidebar">
      <div className="brand">
        <span className="brand-mark">◆</span>
        <div>
          <div className="brand-name">Studio</div>
          <div className="brand-sub">自媒体工作台</div>
        </div>
      </div>
      <div className="side-section">
        <div className="side-label">一期</div>
        <div className="episode-title">{episode?.title ?? '未初始化'}</div>
      </div>
      <SessionBinding episode={episode} onBind={onBindSession} onUnbind={onUnbindSession} />
      <div className="side-section side-stages">
        <div className="side-label">阶段</div>
        {STAGES.map(stage => {
          const state = episode?.stages?.[stage.key] ?? 'locked'
          return (
            <div key={stage.key} className={`stage stage-${state}`}>
              <span className="stage-mark">{state === 'done' ? '✓' : state === 'active' ? '•' : ''}</span>
              <span className="stage-name">{stage.label}</span>
              {state === 'active' ? <span className="stage-current">当前</span> : null}
            </div>
          )
        })}
      </div>
    </aside>
  )
}
