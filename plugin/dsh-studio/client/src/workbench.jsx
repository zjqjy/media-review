import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchCanvas, fetchEpisode, postSession } from './api.js'
import { currentSession } from './bridge.js'
import { Sidebar } from './sidebar.jsx'
import { CanvasStage } from './canvas.jsx'
import { InitWizard } from './init-wizard.jsx'

export function Workbench({ active, ctx }) {
  const [episode, setEpisode] = useState(null)
  const [episodeError, setEpisodeError] = useState(null)
  const [canvasDoc, setCanvasDoc] = useState(null)
  const [canvasError, setCanvasError] = useState(null)
  const [projectCwd, setProjectCwd] = useState(null)
  const draggingRef = useRef(false)

  const reload = useCallback((cwd = projectCwd) => {
    setEpisodeError(null)
    setCanvasError(null)
    fetchEpisode(cwd ?? undefined).then(data => setEpisode(data)).catch(error => setEpisodeError(error.message))
    fetchCanvas(cwd ?? undefined).then(data => setCanvasDoc(data)).catch(error => setCanvasError(error.message))
  }, [projectCwd])

  useEffect(() => { reload() }, [reload])

  // 2s 轮询；隐藏/正在输入/正在拖拽时跳过本轮，避免打断操作。
  useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(() => {
      const element = document.activeElement
      if (element instanceof HTMLElement && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA')) return
      if (draggingRef.current) return
      fetchEpisode(projectCwd ?? undefined).then(data => setEpisode(data)).catch(() => {})
    }, 2000)
    return () => clearInterval(timer)
  }, [active, projectCwd])

  const bindCurrentSession = useCallback(async () => {
    const current = currentSession(ctx)
    if (current === null) return { ok: false, message: '没有正在打开的会话，请先在对话里打开要绑定的会话' }
    try {
      await postSession({ cwd: projectCwd ?? undefined, session: { id: current.id, title: current.title ?? '' } })
      reload()
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error?.message ?? '绑定失败' }
    }
  }, [ctx, projectCwd, reload])

  const unbindSession = useCallback(async () => {
    try {
      await postSession({ cwd: projectCwd ?? undefined, session: null })
      reload()
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error?.message ?? '解绑失败' }
    }
  }, [projectCwd, reload])

  if (episodeError !== null) {
    return (
      <div className="studio-shell">
        <Sidebar episode={null} />
        <main className="studio-main">
          <div className="studio-empty">
            <InitWizard onReady={cwd => { setProjectCwd(cwd); reload(cwd) }} />
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="studio-shell">
      <Sidebar episode={episode} onBindSession={bindCurrentSession} onUnbindSession={unbindSession} />
      <main className="studio-main">
        {canvasDoc === null
          ? <div className="studio-empty"><p className="empty-title">{canvasError ?? '画布加载中…'}</p></div>
          : <CanvasStage episode={episode} canvasDoc={canvasDoc} draggingRef={draggingRef} ctx={ctx} cwd={projectCwd} onEpisodeSync={setEpisode} />}
      </main>
    </div>
  )
}
