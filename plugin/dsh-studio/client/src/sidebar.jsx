import { useEffect, useRef, useState } from 'react'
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

function shortCwd(cwd) {
  const parts = cwd.split(/[\\/]/).filter(part => part !== '')
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : cwd
}

// 一期下拉：当前项目 + 最近项目列表（404 的条目标灰留档）+ 打开项目…入口。
function EpisodeSwitcher({ episode, recents, onOpenProject, onOpenWizard }) {
  const [open, setOpen] = useState(false)
  const [busyCwd, setBusyCwd] = useState(null)
  const [gray, setGray] = useState([])
  const boxRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const onDown = event => {
      if (boxRef.current !== null && boxRef.current.contains(event.target)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const markGray = cwd => setGray(list => (list.includes(cwd) ? list : [...list, cwd]))
  const pick = async cwd => {
    if (busyCwd !== null) return
    setBusyCwd(cwd)
    try {
      const result = await onOpenProject(cwd)
      if (result?.ok === true) setOpen(false)
      else if (result?.missing === true) markGray(cwd)
    } finally {
      setBusyCwd(null)
    }
  }

  return (
    <div className="side-section episode-switcher" ref={boxRef}>
      <div className="side-label">一期</div>
      <button type="button" className="episode-title episode-switch" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <span className="episode-switch-title">{episode?.title ?? '未初始化'}</span>
        <span className="episode-caret">{open ? '▴' : '▾'}</span>
      </button>
      {open ? (
        <div className="episode-menu">
          {recents.length === 0 ? <div className="episode-menu-empty">暂无最近项目</div> : null}
          {recents.map(item => (
            <button
              key={item.cwd}
              type="button"
              className={`episode-menu-item${gray.includes(item.cwd) ? ' gray' : ''}`}
              disabled={gray.includes(item.cwd) || busyCwd !== null}
              title={item.cwd}
              onClick={() => pick(item.cwd)}
            >
              <span className="episode-menu-title">{item.title || item.cwd}</span>
              <span className="episode-menu-cwd">{shortCwd(item.cwd)}</span>
            </button>
          ))}
          <button
            type="button"
            className="episode-menu-item open-wizard"
            disabled={busyCwd !== null}
            onClick={() => { setOpen(false); onOpenWizard() }}
          >打开项目…</button>
        </div>
      ) : null}
    </div>
  )
}

export function Sidebar({ episode, recents, onOpenProject, onOpenWizard, onBindSession, onUnbindSession }) {
  return (
    <aside className="studio-sidebar">
      <div className="brand">
        <span className="brand-mark">◆</span>
        <div>
          <div className="brand-name">Studio</div>
          <div className="brand-sub">自媒体工作台</div>
        </div>
      </div>
      <EpisodeSwitcher episode={episode} recents={recents} onOpenProject={onOpenProject} onOpenWizard={onOpenWizard} />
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
