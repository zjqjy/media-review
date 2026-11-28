import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchCanvas, fetchEpisode } from './api.js'
import { Sidebar } from './sidebar.jsx'
import { CanvasStage } from './canvas.jsx'
import { InitWizard } from './init-wizard.jsx'

export function Workbench({ active, ctx }) {
  const [episode, setEpisode] = useState(null)
  const [episodeError, setEpisodeError] = useState(null)
  const [canvasDoc, setCanvasDoc] = useState(null)
  const [canvasError, setCanvasError] = useState(null)
  const draggingRef = useRef(false)

  const reload = useCallback(() => {
    setEpisodeError(null)
    setCanvasError(null)
    fetchEpisode().then(data => setEpisode(data)).catch(error => setEpisodeError(error.message))
    fetchCanvas().then(data => setCanvasDoc(data)).catch(error => setCanvasError(error.message))
  }, [])

  useEffect(() => { reload() }, [reload])

  // 2s 轮询；隐藏/正在输入/正在拖拽时跳过本轮，避免打断操作。
  useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(() => {
      const element = document.activeElement
      if (element instanceof HTMLElement && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA')) return
      if (draggingRef.current) return
      fetchEpisode().then(data => setEpisode(data)).catch(() => {})
    }, 2000)
    return () => clearInterval(timer)
  }, [active])

  if (episodeError !== null) {
    return (
      <div className="studio-shell">
        <Sidebar episode={null} />
        <main className="studio-main">
          <div className="studio-empty">
            <InitWizard onReady={reload} />
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="studio-shell">
      <Sidebar episode={episode} />
      <main className="studio-main">
        {canvasDoc === null
          ? <div className="studio-empty"><p className="empty-title">{canvasError ?? '画布加载中…'}</p></div>
          : <CanvasStage episode={episode} canvasDoc={canvasDoc} draggingRef={draggingRef} ctx={ctx} onEpisodeSync={setEpisode} />}
      </main>
    </div>
  )
}
