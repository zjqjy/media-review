import { useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss } from './annotate.jsx'


// DSH 内置 agent 预设的中文显示(实为工具呈现模式,与模型无关;模型选择无 host RPC,列后置池)
const PRESET_ZH = { standard: '标准(原生工具)', ptc: '代码透传模式', minimal: '精简', cordis: '完整框架' }

const cwdOf = row => {
  const raw = row?.cwd ?? row?.header?.cwd
  return typeof raw === 'string' ? raw : ''
}
// 路径末段工作区名。防御：非字符串（null/undefined/数字）一律当空——projectCwd 未打开项目时是
// null，早先只判了 '' 导致 null.split 抛 TypeError 把整个工作台打崩（真实线上崩溃）。
const wsNameOf = raw => {
  if (typeof raw !== 'string' || raw === '') return '其他'
  const parts = raw.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? '其他'
}
const relTime = value => {
  if (value === undefined || value === null || value === '') return ''
  const ts = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(ts)) return ''
  const diff = Date.now() - ts
  if (diff < 0 || Number.isNaN(diff)) return ''
  const min = Math.floor(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟`
  const hour = Math.floor(min / 60)
  if (hour < 24) return `${hour} 小时`
  const day = Math.floor(hour / 24)
  if (day < 30) return `${day} 天`
  return `${Math.floor(day / 30)} 个月`
}

// AI 处理器绑定向导：绑当前会话 / 新建会话 / 暂不绑定 / 选已有 + 技能下拉；onPick(mode, session, skill) 返回 {ok, error?}，ok 时自动关闭。
// 「选已有」按会话工作区（cwd 目录名）分组展示，项目所在工作区置顶；支持搜索与按组折叠。
export function ConversationBindPanel({ currentSessionInfo, sessions, skills = [], presets = [], initialSkill = '', projectCwd = '', onPick, onClose }) {
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [skill, setSkill] = useState(initialSkill)
  const [presetId, setPresetId] = useState('')
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState({})
  const boxRef = useRef(null)
  useDismiss(boxRef, onClose)

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const rows = sessions.filter(row => {
      if (q === '') return true
      const title = String(row.displayTitle ?? row.title ?? row.id).toLowerCase()
      return title.includes(q) || cwdOf(row).toLowerCase().includes(q)
    })
    const byWs = new Map()
    for (const row of rows) {
      const name = wsNameOf(cwdOf(row))
      if (byWs.has(name) === false) byWs.set(name, [])
      byWs.get(name).push(row)
    }
    const projectName = wsNameOf(projectCwd)
    return [...byWs.entries()].sort((a, b) => {
      if (a[0] === projectName) return -1
      if (b[0] === projectName) return 1
      return a[0].localeCompare(b[0], 'zh')
    })
  }, [sessions, query, projectCwd])

  const toggle = name => setCollapsed(prev => ({ ...prev, [name]: prev[name] !== true }))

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
      {presets.length > 0 ? (
        <label className="conv-bind-skill">
          <span className="conv-bind-label">Agent 预设（权限+模型，随新建会话生效）</span>
          <select value={presetId} onChange={event => setPresetId(event.target.value)}>
            <option value="">宿主默认</option>
            {presets.map(item => <option key={item.id} value={item.id}>{PRESET_ZH[item.id] ?? item.id}</option>)}
          </select>
        </label>
      ) : null}
      <button
        type="button"
        className="conv-option"
        disabled={busy || currentSessionInfo === null}
        title={currentSessionInfo === null ? '当前没有打开的会话' : currentSessionInfo.title}
        onClick={() => pick(() => onPick('current', undefined, skill, presetId))}
      >绑当前会话</button>
      <button type="button" className="conv-option" disabled={busy} onClick={() => pick(() => onPick('create', undefined, skill, presetId))}>新建会话</button>
      <button type="button" className="conv-option ghost" disabled={busy} onClick={() => pick(() => onPick('skip', undefined, skill))}>暂不绑定</button>
      <div className="conv-bind-label">或选择已有会话</div>
      <input
        type="text"
        className="conv-search"
        placeholder="搜索会话 / 工作区…"
        value={query}
        onChange={event => setQuery(event.target.value)}
      />
      {groups.length === 0 ? <div className="conv-bind-empty">没有匹配的会话</div> : groups.map(([name, rows]) => (
        <div key={name} className="conv-group">
          <button
            type="button"
            className="conv-group-head"
            title={`${name}（${rows.length} 个会话，点击${collapsed[name] === true ? '展开' : '折叠'}）`}
            onClick={() => toggle(name)}
          >
            <span className="conv-group-arrow">{collapsed[name] === true ? '▸' : '▾'}</span>
            <span className="conv-group-name">{name}</span>
            <span className="conv-group-count">{rows.length}</span>
          </button>
          {collapsed[name] !== true ? rows.map(session => {
            const time = relTime(session.updatedAt ?? session.createdAt)
            return (
              <button
                key={session.id}
                type="button"
                className="conv-option session-item"
                disabled={busy}
                onClick={() => pick(() => onPick('existing', session, skill))}
              >
                <span className="session-title">{session.displayTitle ?? session.title ?? session.id}</span>
                {time !== '' ? <span className="session-time">{time}</span> : null}
              </button>
            )
          }) : null}
        </div>
      ))}
      {error !== null ? <p className="conv-bind-error">{error}</p> : null}
    </div>,
    document.body,
  )
}
