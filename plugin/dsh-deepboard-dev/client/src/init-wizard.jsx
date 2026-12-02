import { useState } from 'react'
import { fetchEpisode, pickDirectory, pickFile, postBootstrap } from './api.js'

const CWD_KEY = 'dsh-deepboard-dev:init-cwd'

function readStoredCwd() {
  try { return window.localStorage.getItem(CWD_KEY) ?? '' } catch { return '' }
}

function storeCwd(cwd) {
  try { window.localStorage.setItem(CWD_KEY, cwd) } catch { /* 隐私模式下忽略 */ }
}

// 初始化向导：打开已有项目（GET ?cwd=）或新建（POST bootstrap，逐字稿可留空后补）；目录/文件可原生对话框浏览选取。
export function InitWizard({ onReady }) {
  const [tab, setTab] = useState('open')
  const [cwd, setCwd] = useState(readStoredCwd)
  const [mdPath, setMdPath] = useState('')
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const browse = async () => {
    if (busy) return
    setError(null)
    try {
      const body = await pickDirectory()
      if (body?.ok === true && typeof body.path === 'string' && body.path !== '') setCwd(body.path)
      else if (body?.canceled === true) { /* 用户取消，静默 */ }
      else setError(body?.error ?? '无法打开目录对话框，请手填路径')
    } catch (err) {
      setError(err?.message ?? '无法打开目录对话框，请手填路径')
    }
  }

  const browseFile = async () => {
    if (busy) return
    setError(null)
    try {
      const body = await pickFile()
      if (body?.ok === true && typeof body.path === 'string' && body.path !== '') setMdPath(body.path)
      else if (body?.canceled === true) { /* 用户取消，静默 */ }
      else setError(body?.error ?? '无法打开文件对话框，请手填路径')
    } catch (err) {
      setError(err?.message ?? '无法打开文件对话框，请手填路径')
    }
  }

  const openProject = async event => {
    event.preventDefault()
    if (busy || cwd.trim() === '') return
    setBusy(true)
    setError(null)
    try {
      const data = await fetchEpisode(cwd.trim())
      storeCwd(cwd.trim())
      onReady(cwd.trim(), data.title)
    } catch (err) {
      setError(err?.notFound === true ? '该项目还没有 .studio 状态，切到新建项目' : err?.message ?? String(err))
    } finally {
      setBusy(false)
    }
  }

  const createProject = async event => {
    event.preventDefault()
    if (busy || cwd.trim() === '') return
    setBusy(true)
    setError(null)
    try {
      const body = await postBootstrap({ cwd: cwd.trim(), mdPath: mdPath.trim(), title: title.trim() })
      storeCwd(cwd.trim())
      onReady(cwd.trim(), body.episode?.title)
    } catch (err) {
      setError(err?.message ?? String(err))
    } finally {
      setBusy(false)
    }
  }

  const switchTab = next => { setTab(next); setError(null) }

  return (
    <div className="init-wizard">
      <p className="wizard-lead">一期 = 一条视频。项目目录就是这条视频的工作目录（.studio 状态文件会落在这里）</p>
      <div className="wizard-tabs" role="group" aria-label="初始化方式">
        <button type="button" className={tab === 'open' ? 'active' : ''} onClick={() => switchTab('open')}>打开项目</button>
        <button type="button" className={tab === 'create' ? 'active' : ''} onClick={() => switchTab('create')}>新建项目</button>
      </div>
      {tab === 'open' ? (
        <form className="wizard-form" onSubmit={openProject}>
          <div className="wizard-field">
            <span className="wizard-label">项目目录</span>
            <div className="wizard-row">
              <input
                type="text"
                value={cwd}
                placeholder="F:\workspace\videos\第5期"
                onChange={event => setCwd(event.target.value)}
              />
              <button type="button" className="wizard-browse" disabled={busy} onClick={browse}>浏览…</button>
            </div>
          </div>
          {error !== null ? <p className="wizard-error">{error}</p> : null}
          <button type="submit" className="wizard-submit" disabled={busy || cwd.trim() === ''}>
            {busy ? '打开中…' : '打开'}
          </button>
        </form>
      ) : (
        <form className="wizard-form" onSubmit={createProject}>
          <div className="wizard-field">
            <span className="wizard-label">项目目录</span>
            <div className="wizard-row">
              <input
                type="text"
                value={cwd}
                placeholder="F:\workspace\videos\第5期"
                onChange={event => setCwd(event.target.value)}
              />
              <button type="button" className="wizard-browse" disabled={busy} onClick={browse}>浏览…</button>
            </div>
          </div>
          <div className="wizard-field">
            <span className="wizard-label">逐字稿 md 路径（可选）</span>
            <div className="wizard-row">
              <input
                type="text"
                value={mdPath}
                placeholder="没有可先建项目，稿子随时补"
                onChange={event => setMdPath(event.target.value)}
              />
              <button type="button" className="wizard-browse" disabled={busy} onClick={browseFile}>浏览…</button>
            </div>
          </div>
          <label className="wizard-field">
            <span className="wizard-label">一期标题（可选）</span>
            <input
              type="text"
              value={title}
              placeholder="默认用逐字稿文件名或目录名"
              onChange={event => setTitle(event.target.value)}
            />
          </label>
          {error !== null ? <p className="wizard-error">{error}</p> : null}
          <button type="submit" className="wizard-submit" disabled={busy || cwd.trim() === ''}>
            {busy ? '初始化中…' : '初始化'}
          </button>
        </form>
      )}
    </div>
  )
}
