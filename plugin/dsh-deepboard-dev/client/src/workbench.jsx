import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchCanvas, fetchEpisode, postStageAdvance } from './api.js'
import { readRecents, upsertRecent } from './recents.js'
import { Sidebar, readSidebarCollapsed, writeSidebarCollapsed } from './sidebar.jsx'
import { CanvasStage } from './canvas.jsx'
import { InitWizard } from './init-wizard.jsx'

export function Workbench({ active, ctx, switchToDialog }) {
  const [episode, setEpisode] = useState(null)
  const [episodeError, setEpisodeError] = useState(null)
  const [canvasDoc, setCanvasDoc] = useState(null)
  const [canvasError, setCanvasError] = useState(null)
  const [projectCwd, setProjectCwd] = useState(null)
  const [recents, setRecents] = useState(readRecents)
  const [wizardOpen, setWizardOpen] = useState(false)
  const draggingRef = useRef(false)
  // B6 整栏折叠：侧栏整体可收起（收成细条，点一下展开），选择记忆在本地
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed)
  // S17-A 性能快赢（B21）：episode 变更检测——2s 轮询拿回的 episode 是全新 JSON 对象，旧口径
  // setEpisode 每拍换新引用 → Canvas/侧栏/context 全链每 2s 重渲染。现在 JSON 串没变就不落
  // state（只在真变更时换引用）；所有写 episode 的路径（轮询/手动推进/画布回同步）统一走这里。
  const lastEpisodeJsonRef = useRef('')
  // applyEpisode：变更检测版写入（JSON 没变不落 state）——轮询/重载走这里。
  // putEpisode：显式写入（乐观推进/画布回同步，内容必变）——顺带对齐指纹，防下一拍重复渲染。
  const putEpisode = useCallback(data => {
    lastEpisodeJsonRef.current = JSON.stringify(data ?? null)
    setEpisode(data)
  }, [])
  const applyEpisode = useCallback(data => {
    const json = JSON.stringify(data ?? null)
    if (json === lastEpisodeJsonRef.current) return false // 未变：不触发渲染
    putEpisode(data)
    return true
  }, [putEpisode])
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(value => {
      writeSidebarCollapsed(!value)
      return !value
    })
  }, [])

  const reload = useCallback((cwd = projectCwd) => {
    setEpisodeError(null)
    setCanvasError(null)
    fetchEpisode(cwd ?? undefined).then(data => applyEpisode(data)).catch(error => setEpisodeError(error.message))
    fetchCanvas(cwd ?? undefined).then(data => setCanvasDoc(data)).catch(error => setCanvasError(error.message))
  }, [applyEpisode, projectCwd])

  useEffect(() => { reload() }, [reload])

  // B14 显式阶段推进（侧栏按钮唯一入口）：乐观 rev 提交，409 冲突时回读最新再原样重试一次；
  // 失败弹窗提示（这里没有 toast，用 window 级提示交给 episode 面板行内错误即可——
  // 简化口径：失败不阻断，2s 轮询的 episode 会刷新真实阶段，用户看到没变就知道没推成）。
  const advanceStage = useCallback(async mode => {
    if (episode === null) return
    try {
      const body = await postStageAdvance({ cwd: projectCwd ?? undefined, rev: episode.rev, mode })
      if (body?.ok === true) putEpisode({ ...episode, stages: body.stages, rev: body.episodeRev })
    } catch (error) {
      if (error?.conflict === true) {
        // 冲突：回读最新 rev 后重试一次（面板本地推进与轮询并发时的兜底）
        try {
          const latest = await fetchEpisode(projectCwd ?? undefined)
          const retry = await postStageAdvance({ cwd: projectCwd ?? undefined, rev: latest.rev, mode })
          if (retry?.ok === true) putEpisode({ ...latest, stages: retry.stages, rev: retry.episodeRev })
        } catch { /* 重试失败保持现状（轮询兜底刷新） */ }
      }
    }
  }, [episode, projectCwd, putEpisode])

  // 2s 轮询；隐藏/正在输入/正在拖拽时跳过本轮，避免打断操作。
  useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(() => {
      const element = document.activeElement
      if (element instanceof HTMLElement && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA')) return
      if (draggingRef.current) return
      fetchEpisode(projectCwd ?? undefined).then(data => applyEpisode(data)).catch(() => {})
    }, 2000)
    return () => clearInterval(timer)
  }, [active, applyEpisode, projectCwd])

  const openProject = useCallback(async cwd => {
    try {
      const data = await fetchEpisode(cwd)
      setRecents(upsertRecent({ cwd, title: data.title }))
      setProjectCwd(cwd)
      setWizardOpen(false)
      reload(cwd)
      return { ok: true }
    } catch (error) {
      return error?.notFound === true ? { ok: false, missing: true } : { ok: false }
    }
  }, [reload])

  const syncRecentTitle = useCallback(imported => {
    if (projectCwd !== null) setRecents(upsertRecent({ cwd: projectCwd, title: imported?.title }))
  }, [projectCwd])

  const onWizardReady = useCallback((cwd, title) => {
    setProjectCwd(cwd)
    setWizardOpen(false)
    setRecents(upsertRecent({ cwd, title }))
    reload(cwd)
  }, [reload])

  if (episodeError !== null || wizardOpen) {
    return (
      <div className="studio-shell">
        <Sidebar
          episode={episodeError === null ? episode : null}
          recents={recents}
          onOpenProject={openProject}
          onOpenWizard={() => setWizardOpen(true)}
          onAdvanceStage={advanceStage}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={toggleSidebar}
        />
        <main className="studio-main">
          <div className="studio-empty">
            <InitWizard onReady={onWizardReady} />
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="studio-shell">
      <Sidebar
        episode={episode}
        recents={recents}
        onOpenProject={openProject}
        onOpenWizard={() => setWizardOpen(true)}
        onAdvanceStage={advanceStage}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={toggleSidebar}
      />
      <main className="studio-main">
        {canvasDoc === null
          ? <div className="studio-empty"><p className="empty-title">{canvasError ?? '画布加载中…'}</p></div>
          : (
            <CanvasStage
              episode={episode}
              canvasDoc={canvasDoc}
              draggingRef={draggingRef}
              ctx={ctx}
              cwd={projectCwd}
              onEpisodeSync={putEpisode}
              onImported={syncRecentTitle}
              switchToDialog={switchToDialog}
              active={active}
            />
          )}
      </main>
    </div>
  )
}
