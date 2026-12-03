import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// ── S17-B 工作流包绑定 UI：空态绑定页（R0-6：新项目默认裸画布，空态页即绑定入口，无弹窗向导）
// + 工具条「工作流包」面板（解绑/换绑入口；换绑只动三件事，画布卡片原地保留，R0-4）。
// 浮层体系与能力 palette 同款：portal 到 body / 点外·Esc 关闭（面板需排除工具条开合按钮）。

const SOURCE_LABEL = { official: '内置', project: '项目', global: '全局' }
// 展示顺序：官方 → 项目 → 全局（空组不渲染）
const PACK_GROUPS = [
  { source: 'official', title: '官方包' },
  { source: 'project', title: '项目包' },
  { source: 'global', title: '全局包' },
]

// 包的四件套摘要行（manifest v2，S17-A）：声明了才显示——stages 数 / elements 数 /
// playbook 形态。没声明四件套的 v1 能力包只显示能力包语义。
function packTraitsOf(pack) {
  const traits = []
  if (Array.isArray(pack?.stages) && pack.stages.length > 0) traits.push(`${pack.stages.length} 阶段`)
  if (Array.isArray(pack?.elements) && pack.elements.length > 0) traits.push(`${pack.elements.length} 入口`)
  if (Array.isArray(pack?.capabilities) && pack.capabilities.length > 0) traits.push(`${pack.capabilities.length} 能力`)
  if (pack?.playbook?.skill !== undefined) traits.push(`剧本:${pack.playbook.skill}`)
  else if (pack?.playbook?.inline !== undefined) traits.push('剧本:内联')
  return traits
}

// 包卡片行（空态页大卡与面板紧凑行共用数据面）
function PackRow({ pack, bound, busy, compact = false, onPick }) {
  const traits = packTraitsOf(pack)
  return (
    <button
      type="button"
      className={`pack-card${compact === true ? ' compact' : ''}${bound === true ? ' bound' : ''}`}
      disabled={busy === true}
      title={bound === true ? `已绑定 · 点击换绑到 ${pack.name}` : `绑定 ${pack.name}（换绑只动侧栏/工具条/AI 剧本，画布卡片原地保留）`}
      onClick={() => onPick?.(pack)}
    >
      <div className="pack-card-main">
        <div className="pack-card-name">
          {pack.name}
          <span className="pal-badge">{SOURCE_LABEL[pack.source] ?? pack.source}</span>
          {bound === true ? <span className="pack-card-bound-mark">当前</span> : null}
        </div>
        {typeof pack.description === 'string' && pack.description !== ''
          ? <div className="pack-card-desc">{pack.description}</div>
          : null}
        {traits.length > 0 ? <div className="pack-card-traits">{traits.join(' · ')}</div> : null}
      </div>
      <span className="pack-card-action">{bound === true ? '换绑' : '绑定'}</span>
    </button>
  )
}

// ── 空态绑定页（R0-6）：未绑定 + 画布无卡 → 铺满画布区的包卡片陈列，点一下即绑 ──
// 「先用裸画布」= 本次会话收起（不落盘，绑不绑随时可在工具条面板操作）。
export function PackCardsPage({ packs = [], binding = null, busy = false, onPick, onDismiss }) {
  const groups = PACK_GROUPS.map(group => ({
    ...group,
    rows: (Array.isArray(packs) ? packs : []).filter(pack => pack?.source === group.source),
  })).filter(group => group.rows.length > 0)
  return (
    <div className="pack-page nodrag">
      <div className="pack-page-inner">
        <div className="pack-page-title">给这个项目选一个工作流包</div>
        <div className="pack-page-sub">
          包决定侧栏阶段、新建入口与 AI 剧本；画布是中性的——卡片永远原地保留，随时可换绑。
          {binding?.corrupt === true ? <span className="pack-page-warn">（检测到旧的绑定文件损坏，已按裸画布处理；下方重新绑定即可覆盖修复）</span> : null}
        </div>
        {groups.map(group => (
          <div key={group.source} className="pack-page-group">
            <div className="pack-page-group-title">{group.title}</div>
            <div className="pack-page-cards">
              {group.rows.map(pack => (
                <PackRow
                  key={pack.id}
                  pack={pack}
                  bound={binding?.bound === true && binding.packId === pack.id}
                  busy={busy}
                  onPick={onPick}
                />
              ))}
            </div>
          </div>
        ))}
        <button type="button" className="pack-page-dismiss" onClick={onDismiss}>
          先用裸画布，稍后在工具条「工作流包」里绑定 ▸
        </button>
      </div>
    </div>
  )
}

// ── 工具条「工作流包」面板：当前绑定态 + 全量包清单（绑定/换绑/解绑入口）──
export function PackBindingPanel({ packs = [], binding = null, busy = false, onPick, onUnbind, onClose }) {
  const boxRef = useRef(null)
  useEffect(() => {
    const onDown = event => {
      if (boxRef.current !== null && boxRef.current.contains(event.target)) return
      if (event.target instanceof Element && event.target.closest('.canvas-pack-toggle')) return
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
  const boundPack = binding?.bound === true
    ? (Array.isArray(packs) ? packs : []).find(pack => pack?.id === binding.packId) ?? null
    : null
  return createPortal(
    <div className="palette-panel pack-panel" ref={boxRef}>
      <div className="palette-head">
        <span className="palette-title">📦 工作流包</span>
        <button type="button" className="palette-close" title="关闭" onClick={onClose}>✕</button>
      </div>
      {binding?.bound === true ? (
        <div className="palette-target">
          当前绑定：<b>{boundPack?.name ?? binding.packId}</b>
          <span className="pack-panel-source">{binding.source === 'migrated' ? '（存量自动认领）' : ''}</span>
        </div>
      ) : binding?.corrupt === true ? (
        <div className="pack-panel-warn">⚠ 绑定文件损坏（.deepboard/pack.json 解析失败）——下方重新绑定即覆盖修复</div>
      ) : (
        <div className="palette-target">未绑定 · 裸画布（基础卡 + 中性工具条）</div>
      )}
      {PACK_GROUPS.map(group => {
        const rows = (Array.isArray(packs) ? packs : []).filter(pack => pack?.source === group.source)
        if (rows.length === 0) return null
        return (
          <div key={group.source} className="palette-group">
            <div className="palette-group-title">{group.title} <span className="palette-group-count">{rows.length}</span></div>
            {rows.map(pack => (
              <PackRow
                key={pack.id}
                pack={pack}
                compact
                bound={binding?.bound === true && binding.packId === pack.id}
                busy={busy}
                onPick={onPick}
              />
            ))}
          </div>
        )
      })}
      {binding?.bound === true ? (
        <button type="button" className="pack-panel-unbind" disabled={busy === true} onClick={onUnbind}>
          解绑（回到裸画布；画布卡片与数据原地保留）
        </button>
      ) : null}
      <div className="palette-foot">换绑只影响侧栏阶段、新建入口与 AI 剧本——永不删数据。自建包见 docs/PACK-MANIFEST.zh.md</div>
    </div>,
    document.body,
  )
}
