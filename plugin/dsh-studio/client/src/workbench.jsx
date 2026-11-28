import { useEffect, useRef, useState } from 'react'
import { fetchCanvas, fetchEpisode } from './api.js'
import { Sidebar } from './sidebar.jsx'
import { CanvasStage } from './canvas.jsx'

export function Workbench({ active, ctx }) {
  const [episode, setEpisode] = useState(null)
  const [episodeError, setEpisodeError] = useState(null)
  const [canvasDoc, setCanvasDoc] = useState(null)
  const [canvasError, setCanvasError] = useState(null)
  const draggingRef = useRef(false)

  useEffect(() => {
    let disposed = false
    fetchEpisode()
      .then(data => { if (!disposed) setEpisode(data) })
      .catch(error => { if (!disposed) setEpisodeError(error.message) })
    fetchCanvas()
      .then(data => { if (!disposed) setCanvasDoc(data) })
      .catch(error => { if (!disposed) setCanvasError(error.message) })
    return () => { disposed = true }
  }, [])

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
            <p className="empty-title">工作台暂不可用</p>
            <p className="empty-detail pre-line">{episodeError}</p>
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
