import { useEffect, useRef, useState } from 'react'
import { STAGES } from './stages.js'

// B6 整栏折叠：整个侧栏可收成细条（点细条展开），选择记忆 localStorage 重启保持。
const SIDEBAR_COLLAPSED_KEY = 'dsh-studio.sidebar.collapsed'
export function readSidebarCollapsed() {
  try { return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1' } catch { return false }
}
export function writeSidebarCollapsed(value) {
  try { window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, value ? '1' : '0') } catch { /* 无存储环境忽略 */ }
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

// B6 阶段列表折叠：侧栏十段全铺占大半屏，默认收成一行「阶段 ▸ 当前阶段名」，
// 点「阶段」标签开合；记忆在 localStorage（键固定，重启保持）。
const STAGES_COLLAPSED_KEY = 'dsh-studio.sidebar.stagesCollapsed'
function stagesCollapsedInitial() {
  try { return window.localStorage.getItem(STAGES_COLLAPSED_KEY) !== '0' } catch { return true }
}
function StagesSection({ episode }) {
  const [collapsed, setCollapsed] = useState(stagesCollapsedInitial)
  const toggle = () => setCollapsed(value => {
    try { window.localStorage.setItem(STAGES_COLLAPSED_KEY, value ? '0' : '1') } catch { /* 无存储环境忽略 */ }
    return !value
  })
  const active = STAGES.find(stage => (episode?.stages?.[stage.key] ?? 'locked') === 'active')
  const skipped = STAGES.find(stage => (episode?.stages?.[stage.key] ?? 'locked') === 'skipped')
  const currentLabel = active !== undefined ? active.label : skipped !== undefined ? `${skipped.label}（跳过）` : '未开始'
  return (
    <div className="side-section side-stages">
      <button
        type="button"
        className="side-label side-label-toggle"
        aria-expanded={!collapsed}
        title={collapsed ? '展开阶段列表' : '收起阶段列表'}
        onClick={toggle}
      >
        阶段 <span className="side-caret">{collapsed ? '▸' : '▾'}</span>
        {collapsed ? <span className="stage-current">{currentLabel}</span> : null}
      </button>
      {!collapsed ? STAGES.map(stage => {
        const state = episode?.stages?.[stage.key] ?? 'locked'
        return (
          <div key={stage.key} className={`stage stage-${state}`}>
            <span className="stage-mark">{state === 'done' ? '✓' : state === 'active' ? '•' : state === 'skipped' ? '∅' : ''}</span>
            <span className="stage-name">{stage.label}</span>
            {state === 'active' ? <span className="stage-current">当前</span> : null}
            {state === 'skipped' ? <span className="stage-current stage-skipped">跳过</span> : null}
          </div>
        )
      }) : null}
    </div>
  )
}

export function Sidebar({ episode, recents, onOpenProject, onOpenWizard, collapsed = false, onToggleCollapsed }) {
  // 折叠态：细条——竖排「Studio」+ 展开 caret，整条可点
  if (collapsed) {
    return (
      <aside
        className="studio-sidebar collapsed"
        role="button"
        tabIndex={0}
        title="展开侧栏"
        aria-label="展开侧栏"
        onClick={onToggleCollapsed}
        onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onToggleCollapsed?.() } }}
      >
        <span className="brand-mark">◆</span>
        <span className="side-expand-word">工作台</span>
        <span className="side-caret">▸</span>
      </aside>
    )
  }
  return (
    <aside className="studio-sidebar">
      <div className="brand">
        <span className="brand-mark">◆</span>
        <div>
          <div className="brand-name">Studio</div>
          <div className="brand-sub">自媒体工作台</div>
        </div>
        <button
          type="button"
          className="side-collapse-btn"
          aria-label="收起侧栏"
          title="收起侧栏"
          onClick={onToggleCollapsed}
        >«</button>
      </div>
      <EpisodeSwitcher episode={episode} recents={recents} onOpenProject={onOpenProject} onOpenWizard={onOpenWizard} />
      <StagesSection episode={episode} />
    </aside>
  )
}
