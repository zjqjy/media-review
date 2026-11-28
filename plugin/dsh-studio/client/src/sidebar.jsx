import { STAGES } from './stages.js'

export function Sidebar({ episode }) {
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
