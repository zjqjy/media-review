import { useEffect, useRef, useState } from 'react'

// B6 整栏折叠：整个侧栏可收成细条（点细条展开），选择记忆 localStorage 重启保持。
const SIDEBAR_COLLAPSED_KEY = 'dsh-deepboard-dev.sidebar.collapsed'
export function readSidebarCollapsed() {
  try { return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1' } catch { return false }
}
export function writeSidebarCollapsed(value) {
  try { window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, value ? '1' : '0') } catch { /* 无存储环境忽略 */ }
}

// 路径缩短显示。防御：cwd 可能是 null（recents 旧条目/未打开项目）——非字符串当空串，
// 早先裸调 .split 会 TypeError 打崩侧栏（与 wsNameOf 同一类线上崩溃）。
function shortCwd(cwd) {
  const raw = typeof cwd === 'string' ? cwd : ''
  if (raw === '') return '（未选择项目）'
  const parts = raw.split(/[\\/]/).filter(part => part !== '')
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : raw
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
// B14 显式阶段推进：当前阶段行挂「进入下一阶段」（记 done、下一阶段转 active）与「跳过」
//（显式标 skipped）——阶段推进的唯一入口（import 不再自动推进，AI 也不能替用户推）。
// S17-C 随包渲染：阶段清单/状态来自 stagesModel（lib/pack_stages.js 纯模型）——绑媒体=episode
// 现状；绑声明包=包自管阶段态；未绑/包未声明 stages → model.source='none' 整段隐藏（R0-6）。
const STAGES_COLLAPSED_KEY = 'dsh-deepboard-dev.sidebar.stagesCollapsed'
function stagesCollapsedInitial() {
  try { return window.localStorage.getItem(STAGES_COLLAPSED_KEY) !== '0' } catch { return true }
}
function StagesSection({ stagesModel, onAdvance }) {
  const [collapsed, setCollapsed] = useState(stagesCollapsedInitial)
  const [busy, setBusy] = useState(false)
  const toggle = () => setCollapsed(value => {
    try { window.localStorage.setItem(STAGES_COLLAPSED_KEY, value ? '0' : '1') } catch { /* 无存储环境忽略 */ }
    return !value
  })
  const rows = Array.isArray(stagesModel?.stages) ? stagesModel.stages : []
  const active = rows.find(stage => stage.state === 'active')
  const skipped = rows.find(stage => stage.state === 'skipped')
  const currentLabel = active !== undefined ? active.label : skipped !== undefined ? `${skipped.label}（跳过）` : '未开始'
  const runAdvance = async mode => {
    if (busy === true || typeof onAdvance !== 'function') return
    setBusy(true)
    try {
      await onAdvance(mode)
    } finally {
      setBusy(false)
    }
  }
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
      {!collapsed ? rows.map(stage => {
        const state = stage.state
        const isCurrent = state === 'active'
        return (
          <div key={stage.key} className={`stage stage-${state}`}>
            <span className="stage-mark">{state === 'done' ? '✓' : isCurrent ? '•' : state === 'skipped' ? '∅' : ''}</span>
            <span className="stage-name">{stage.label}</span>
            {isCurrent ? (
              <>
                <span className="stage-current">当前</span>
                {/* B14：推进/跳过按钮挂当前阶段行（busy 置灰防双击双推；rev 冲突由 onAdvance 侧处理重试） */}
                <span className="stage-advance">
                  <button
                    type="button"
                    className="stage-advance-btn nodrag"
                    disabled={busy}
                    title={rows[rows.length - 1]?.key === stage.key ? '完成最后阶段（终态）' : `标记「${stage.label}」完成，进入下一阶段`}
                    onClick={() => runAdvance('advance')}
                  >进入下一阶段 ▸</button>
                  <button
                    type="button"
                    className="stage-advance-btn ghost"
                    disabled={busy}
                    title={`显式跳过「${stage.label}」（标 skipped，不记 done）`}
                    onClick={() => runAdvance('skip')}
                  >跳过</button>
                </span>
              </>
            ) : state === 'skipped' ? <span className="stage-current stage-skipped">跳过</span> : null}
          </div>
        )
      }) : null}
    </div>
  )
}

export function Sidebar({ episode, stagesModel = null, brand = null, recents, onOpenProject, onOpenWizard, onAdvanceStage, collapsed = false, onToggleCollapsed }) {
  // S17-C：阶段段随包——model 为 none（未绑/包未声明）时整段不渲染（裸画布侧栏只剩一期切换）
  const showStages = stagesModel !== null && stagesModel.source !== 'none' && Array.isArray(stagesModel.stages) && stagesModel.stages.length > 0
  // S17-E：品牌随包（绑媒体=Studio/自媒体工作台；绑 EM=EM/项目账本工作台；未绑=画布/未绑定工作流包）
  const brandName = typeof brand?.name === 'string' && brand.name.trim() !== '' ? brand.name.trim() : '画布'
  const brandSub = typeof brand?.sub === 'string' ? brand.sub.trim() : ''
  // 折叠态：细条——竖排品牌名 + 展开 caret，整条可点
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
        <span className="side-expand-word">{brandName}</span>
        <span className="side-caret">▸</span>
      </aside>
    )
  }
  return (
    <aside className="studio-sidebar">
      <div className="brand">
        <span className="brand-mark">◆</span>
        <div>
          <div className="brand-name">{brandName}</div>
          {brandSub !== '' ? <div className="brand-sub">{brandSub}</div> : null}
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
      {showStages ? <StagesSection stagesModel={stagesModel} onAdvance={onAdvanceStage} /> : null}
    </aside>
  )
}
