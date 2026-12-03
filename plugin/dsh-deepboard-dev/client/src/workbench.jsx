import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  deletePackBinding, fetchCanvas, fetchEpisode, fetchPackBinding, fetchPackStages, fetchPacks,
  postPackStageAdvance, postStageAdvance, putPackBinding,
} from './api.js'
import { readRecents, upsertRecent } from './recents.js'
import { Sidebar, readSidebarCollapsed, writeSidebarCollapsed } from './sidebar.jsx'
import { CanvasStage } from './canvas.jsx'
import { InitWizard } from './init-wizard.jsx'
import { applyPackTheme, clearPackTheme } from './theme.js'
// S17-C 阶段/入口随包：纯模型层（client bundle 可 import）
import { brandModelOf, declaredElementKindsOf, stagesModelOf } from '../../lib/pack_stages.js'

export function Workbench({ active, ctx, switchToDialog }) {
  const [episode, setEpisode] = useState(null)
  const [episodeError, setEpisodeError] = useState(null)
  const [canvasDoc, setCanvasDoc] = useState(null)
  const [canvasError, setCanvasError] = useState(null)
  const [projectCwd, setProjectCwd] = useState(null)
  const [recents, setRecents] = useState(readRecents)
  const [wizardOpen, setWizardOpen] = useState(false)
  const draggingRef = useRef(false)
  // ── S17-B 工作流包绑定（R0-1/R0-2）：null=未绑定裸画布 / {bound,packId,...}=已绑定。
  // 随项目打开解析一次（host GET 自带 R0-7 存量认领落盘），绑定/换绑/解绑后本地直改不等轮询
  //（绑定没有轮询——它只被显式端点改变，R0-2 口径）。
  const [binding, setBinding] = useState(null)
  const [bindingBusy, setBindingBusy] = useState(false)
  // ── S17-C 阶段/入口随包：包清单（palette/空态页/侧栏模型共用）+ 包自管阶段态 + 侧栏模型。
  // packs 原在 CanvasStage 内部取——提到这里因为侧栏模型也要用；CanvasStage 改收 props（含
  // reloadPacks，palette 打开时刷新本地包目录扫描）。
  const [packs, setPacks] = useState([])
  const [packStages, setPackStages] = useState(null)
  const reloadPacks = useCallback((cwd = projectCwd) => {
    fetchPacks(cwd ?? undefined)
      .then(body => setPacks(Array.isArray(body.packs) ? body.packs : []))
      .catch(() => {})
  }, [projectCwd])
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

  // reload：episode + canvas + 绑定 + 包清单 + 包阶段态并拉。S17-B 起 episode 404 不再当错误
  //——裸目录（无 .studio）是合法态（R0-6 新项目默认裸画布）：episode 留 null，画布（host 对缺
  // 文件回默认空画布）与绑定照常加载；只有非 404 的真错误才进向导页。
  const reload = useCallback((cwd = projectCwd) => {
    setEpisodeError(null)
    setCanvasError(null)
    fetchEpisode(cwd ?? undefined).then(data => applyEpisode(data)).catch(error => {
      if (error?.notFound === true) applyEpisode(null) // 裸目录：episode 缺省合法
      else setEpisodeError(error.message)
    })
    fetchCanvas(cwd ?? undefined).then(data => setCanvasDoc(data)).catch(error => setCanvasError(error.message))
    // 绑定解析失败静默回裸画布（绑定是增强态，不该阻断画布打开；重开项目/操作面板会重试）
    fetchPackBinding(cwd ?? undefined).then(next => setBinding(next)).catch(() => setBinding({ bound: false, corrupt: false }))
    reloadPacks(cwd)
    // 包阶段态跟随绑定变化（GET 幂等：包自管路径首次访问惰性初始化落盘；失败静默回 none）
    setPackStages(null)
    fetchPackStages(cwd ?? undefined)
      .then(body => setPackStages(body?.source === 'pack' ? body : { source: body?.source ?? 'none' }))
      .catch(() => setPackStages({ source: 'none' }))
  }, [applyEpisode, projectCwd, reloadPacks])

  // S17-C 侧栏阶段模型 + 新建入口开关（纯函数，绑定/包清单/episode/包阶段态变化即重算）。
  // elementKinds 传给 CanvasStage（+素材/+EM项目卡/导入逐字稿按包过滤，基础入口恒在）。
  const stagesModel = useMemo(
    () => stagesModelOf({ binding, packs, episode, packStageState: packStages }),
    [binding, packs, episode, packStages],
  )
  const elementKinds = useMemo(
    () => declaredElementKindsOf(binding, packs),
    [binding, packs],
  )
  // S17-E 品牌随包：绑包=包品牌（媒体=Studio/自媒体工作台，EM=EM/项目账本工作台），
  // 未绑=裸画布中性品牌（「画布 / 未绑定工作流包」）——侧栏不再硬编码媒体文案。
  const brand = useMemo(() => brandModelOf(binding, packs), [binding, packs])
  // S17-F 包皮肤（R0-9 优先级链「包 > 手动 > 默认」的内联段）：绑定包声明 theme 变量 → 写 html
  // 内联样式；换绑/解绑/换项目先摘旧再上新（ref 记已写键防残留）。手动档走 data-db-theme 属性，
  // 内联变量优先级天然高于属性覆盖集。
  const appliedThemeVarsRef = useRef([])
  useEffect(() => {
    clearPackTheme(appliedThemeVarsRef.current)
    appliedThemeVarsRef.current = []
    if (binding?.bound !== true) return
    const pack = (Array.isArray(packs) ? packs : []).find(item => item?.id === binding.packId)
    if (pack === undefined || pack === null) return
    appliedThemeVarsRef.current = applyPackTheme(pack)
  }, [binding, packs])
  // S17-D prompt 分层的数据源：阶段资产包只随「媒体包+episode」来源注入（随包门控）；活跃阶段
  // key 供推荐/上下文用（episode 兜底：未绑但项目有 episode 的遗留场景）。
  const stagePackEnabled = stagesModel.source === 'episode'
  const activeStageKey = useMemo(() => {
    if (stagesModel.source === 'none') return ''
    const active = (Array.isArray(stagesModel.stages) ? stagesModel.stages : []).find(stage => stage.state === 'active')
    return active?.key ?? ''
  }, [stagesModel])

  useEffect(() => { reload() }, [reload])

  // B14 显式阶段推进（侧栏按钮唯一入口）→ S17-C 按阶段态来源分流：episode（媒体现状）走
  // /api/stages/advance；pack（包自管 stages.json）走 /api/pack-stages/advance。两者都是乐观
  // rev，409 冲突时回读最新重试一次；失败不阻断（episode 路径轮询兜底，pack 路径重开项目重读）。
  const advanceStage = useCallback(async mode => {
    if (stagesModel.source === 'episode') {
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
      return
    }
    if (stagesModel.source === 'pack') {
      const base = packStages?.rev
      if (!Number.isSafeInteger(base)) return
      try {
        const body = await postPackStageAdvance({ cwd: projectCwd ?? undefined, rev: base, mode })
        if (body?.ok === true) setPackStages({ source: 'pack', packId: body.packId, stages: body.stages, rev: body.rev })
      } catch (error) {
        if (error?.conflict === true) {
          try {
            const latest = await fetchPackStages(projectCwd ?? undefined)
            if (latest?.source === 'pack') {
              const retry = await postPackStageAdvance({ cwd: projectCwd ?? undefined, rev: latest.rev, mode })
              if (retry?.ok === true) setPackStages({ source: 'pack', packId: retry.packId, stages: retry.stages, rev: retry.rev })
            }
          } catch { /* 重试失败保持现状（重开项目重读兜底） */ }
        }
      }
    }
    // source==='none'：侧栏阶段隐藏，advance 入口本就不可达——no-op
  }, [episode, packStages, projectCwd, putEpisode, stagesModel])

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

  // ── S17-B 绑定动作（工具条面板/空态页入口）：PUT 绑定换绑 / DELETE 解绑，成功后本地直改
  // binding state（不轮询）。busy 闸防双击双写。
  const bindPack = useCallback(async packId => {
    if (bindingBusy === true) return
    setBindingBusy(true)
    try {
      setBinding(await putPackBinding(projectCwd ?? undefined, packId))
    } finally {
      setBindingBusy(false)
    }
  }, [bindingBusy, projectCwd])
  const unbindPack = useCallback(async () => {
    if (bindingBusy === true) return
    setBindingBusy(true)
    try {
      setBinding(await deletePackBinding(projectCwd ?? undefined))
    } finally {
      setBindingBusy(false)
    }
  }, [bindingBusy, projectCwd])

  const openProject = useCallback(async cwd => {
    try {
      const data = await fetchEpisode(cwd)
      setRecents(upsertRecent({ cwd, title: data.title }))
      setProjectCwd(cwd)
      setWizardOpen(false)
      reload(cwd)
      return { ok: true }
    } catch (error) {
      if (error?.notFound !== true) return { ok: false }
      // S17-B 裸目录放行：episode 404 但目录存在（canvas 可读）= 未初始化的合法裸画布项目
      //（R0-6）。目录真不存在时 canvas 也 404 → 维持原 missing 置灰口径。
      try {
        await fetchCanvas(cwd)
      } catch (canvasError) {
        return canvasError?.notFound === true ? { ok: false, missing: true } : { ok: false }
      }
      setRecents(upsertRecent({ cwd, title: '' }))
      setProjectCwd(cwd)
      setWizardOpen(false)
      reload(cwd)
      return { ok: true }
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
          stagesModel={episodeError === null ? stagesModel : { source: 'none', stages: [] }}
          brand={brand}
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
        stagesModel={stagesModel}
        brand={brand}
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
              binding={binding}
              bindingBusy={bindingBusy}
              onBindPack={bindPack}
              onUnbindPack={unbindPack}
              packs={packs}
              reloadPacks={reloadPacks}
              elementKinds={elementKinds}
              stagePackEnabled={stagePackEnabled}
              activeStageKey={activeStageKey}
            />
          )}
      </main>
    </div>
  )
}
