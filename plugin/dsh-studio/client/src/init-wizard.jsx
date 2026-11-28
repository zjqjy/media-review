import { useState } from 'react'
import { postBootstrap } from './api.js'

const CWD_KEY = 'dsh-studio:init-cwd'

// 初始化向导：一期 = 一条视频，项目目录即其工作目录；逐字稿可在项目外（如知识库），md 允许绝对路径。
export function InitWizard({ onReady }) {
  const [cwd, setCwd] = useState(() => {
    try { return window.localStorage.getItem(CWD_KEY) ?? '' } catch { return '' }
  })
  const [mdPath, setMdPath] = useState('')
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const submit = async event => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await postBootstrap({ cwd: cwd.trim(), mdPath: mdPath.trim(), title: title.trim() })
      try { window.localStorage.setItem(CWD_KEY, cwd.trim()) } catch { /* 隐私模式下忽略 */ }
      onReady()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="init-wizard" onSubmit={submit}>
      <p className="wizard-lead">一期 = 一条视频。项目目录就是这条视频的工作目录（.studio 状态文件会落在这里）</p>
      <label className="wizard-field">
        <span className="wizard-label">项目目录</span>
        <input
          type="text"
          value={cwd}
          placeholder="F:\workspace\videos\第5期"
          onChange={event => setCwd(event.target.value)}
        />
      </label>
      <label className="wizard-field">
        <span className="wizard-label">逐字稿 md 路径</span>
        <input
          type="text"
          value={mdPath}
          placeholder="绝对路径或项目内相对路径均可（如知识库里的逐字稿）"
          onChange={event => setMdPath(event.target.value)}
        />
      </label>
      <label className="wizard-field">
        <span className="wizard-label">一期标题（可选）</span>
        <input
          type="text"
          value={title}
          placeholder="默认用逐字稿文件名"
          onChange={event => setTitle(event.target.value)}
        />
      </label>
      {error !== null ? <p className="wizard-error">{error}</p> : null}
      <button
        type="submit"
        className="wizard-submit"
        disabled={busy || cwd.trim() === '' || mdPath.trim() === ''}
      >{busy ? '初始化中…' : '初始化'}</button>
    </form>
  )
}
