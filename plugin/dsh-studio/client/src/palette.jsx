import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { fetchKbRecent } from './api.js'
// S16-E 阶段推荐：⭐ 推荐匹配纯函数（lib/stage_packs.js 零 node 依赖，client bundle 可 import）
import { recommendedPacksOf } from '../../lib/stage_packs.js'

// ── S16-D 能力 palette：官方/项目/全局能力包 + 内置技能清单，点「挂载」挂到选中的 AI 卡 ──
// 最小可用版交互：点选一张 AI 卡后各项出现「挂载」按钮（真拖拽后置，S24 ⑧ 定调）。
// 浮层体系与绑定向导同款：portal 到 body + fixed 定位 + useDismiss 点外/Esc 关闭。
// kb 未配置探测：打开时探一次（fetchKbRecent 400「kb 未配置」→ 如实提示，S16-C 现状）。
// 包项 ⭐「本阶段推荐」徽章（S16-E）：包 recommendStages 命中 activeStage（当前活跃阶段 key，
// canvas.jsx 按 episode.stages 算）即亮，推荐项排组内最前（稳定排序不扰动其余项）；技能项
// recommended 渲染位保留（阶段推荐 v1 不含技能）。

const SOURCE_LABEL = { official: '内置', project: '项目', global: '全局' }
// 三组列表的展示顺序：官方 → 项目 → 全局（空的本地组不渲染，底部指路行说明怎么放包）。
const PACK_GROUPS = [
  { source: 'official', title: '官方包' },
  { source: 'project', title: '项目包' },
  { source: 'global', title: '全局包' },
]

export function CapabilityPalette({
  packs = [], skills = [], selectedAiId = '', activeStage = '',
  attachedPackIds = [], attachedSkillIds = [],
  onAttachPack, onAttachSkill, onClose,
}) {
  const boxRef = useRef(null)
  // S16-E 阶段推荐：命中当前活跃阶段的包 id 集合（⭐ 徽章与组内排序共用一个口径）
  const recommendedIds = new Set(recommendedPacksOf(packs, activeStage).map(pack => pack?.id))
  // 点外/Esc 关闭（与 CanvasShortcutsPanel 同款，不用 useDismiss：需排除工具条开合按钮本身——
  // 否则 mousedown 关一次、click 再 toggle 一次，palette 开了又立刻关）。
  useEffect(() => {
    const onDown = event => {
      if (boxRef.current !== null && boxRef.current.contains(event.target)) return
      if (event.target instanceof Element && event.target.closest('.canvas-palette-toggle')) return
      onClose()
    }
    const onKey = event => {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); onClose() }
    }
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  // kb 未配置探测：只认「kb 未配置」错误（其他网络/服务异常不误报成未配置）
  const [kbHint, setKbHint] = useState('')
  useEffect(() => {
    let alive = true
    fetchKbRecent(0)
      .then(() => { if (alive === true) setKbHint('') })
      .catch(error => {
        if (alive === false) return
        setKbHint(String(error?.message ?? '').includes('kb 未配置')
          ? 'kb 未配置：设置 KB_VAULT 环境变量或 ~/.kb/config.toml 后重启'
          : '')
      })
    return () => { alive = false }
  }, [])
  const hasAi = selectedAiId !== ''
  const mountButton = (mounted, onClick) => (
    <button
      type="button"
      className="pal-mount nodrag"
      disabled={mounted === true || hasAi === false}
      title={mounted === true ? '已挂载（重复点击自动去重）' : hasAi === false ? '先点选一张 AI 卡' : '挂到选中的 AI 卡'}
      onClick={onClick}
    >{mounted === true ? '已挂' : '挂载'}</button>
  )
  return createPortal(
    <div className="palette-panel" ref={boxRef}>
      <div className="palette-head">
        <span className="palette-title">🧩 能力</span>
        <button type="button" className="palette-close" title="关闭" onClick={onClose}>✕</button>
      </div>
      {hasAi === false
        ? <div className="palette-hint">点选一张 AI 卡后，各项出现「挂载」按钮</div>
        : <div className="palette-target">挂载目标：<b>{selectedAiId}</b></div>}
      {PACK_GROUPS.map(group => {
        const rows = (Array.isArray(packs) ? packs : []).filter(pack => pack?.source === group.source)
        if (rows.length === 0) return null // 空的本地组不渲染（官方组恒有两项）
        // S16-E 阶段推荐：⭐ 推荐项排组内最前（稳定排序，其余项相对顺序不动）
        const sortedRows = [...rows].sort((a, b) => Number(recommendedIds.has(b?.id)) - Number(recommendedIds.has(a?.id)))
        return (
          <div key={group.source} className="palette-group">
            <div className="palette-group-title">{group.title} <span className="palette-group-count">{rows.length}</span></div>
            {sortedRows.map(pack => {
              const mounted = attachedPackIds.includes(pack.id) === true
              return (
                <div key={pack.id} className="palette-item">
                  <div className="palette-item-main">
                    <div className="palette-item-name" title={pack.description ?? ''}>
                      {pack.name}
                      <span className="pal-badge">{SOURCE_LABEL[pack.source] ?? pack.source}</span>
                      {recommendedIds.has(pack.id) === true ? <span className="pal-rec" title="本阶段推荐">⭐</span> : null}
                    </div>
                    {typeof pack.description === 'string' && pack.description !== ''
                      ? <div className="palette-item-desc">{pack.description}</div>
                      : null}
                  </div>
                  {mountButton(mounted, () => onAttachPack?.(pack.id))}
                </div>
              )
            })}
          </div>
        )
      })}
      <div className="palette-group">
        <div className="palette-group-title">技能 <span className="palette-group-count">{(Array.isArray(skills) ? skills : []).length}</span></div>
        {(Array.isArray(skills) ? skills : []).map(skill => {
          const id = typeof skill?.id === 'string' ? skill.id : ''
          if (id === '') return null
          const mounted = attachedSkillIds.includes(id) === true
          return (
            <div key={id} className="palette-item">
              <div className="palette-item-main">
                <div className="palette-item-name" title={typeof skill?.hint === 'string' ? skill.hint : ''}>
                  {skill.label ?? skill.name ?? id}
                  {skill.recommended === true ? <span className="pal-rec" title="阶段推荐">⭐</span> : null}
                </div>
              </div>
              {mountButton(mounted, () => onAttachSkill?.(id))}
            </div>
          )
        })}
      </div>
      {kbHint !== '' ? <div className="palette-kb-hint">⚠ {kbHint}</div> : null}
      <div className="palette-foot">自建能力包：项目级放 .canvas-packs/&lt;包&gt;/pack.json，全局级放 ~/.dsh/canvas-packs/&lt;包&gt;/pack.json（清单写 name/description，存盘后重开 palette 即现）</div>
    </div>,
    document.body,
  )
}
