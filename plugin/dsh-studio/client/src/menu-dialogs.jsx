import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss } from './annotate.jsx'

// ── S11/M3 菜单动作弹层：目标/技能选择器 + 行级 diff 查看器 ──
// 选择器复用绑定向导的 conv-bind 浮层观感（居中、点外/Esc 关闭）；diff 复用 artifact-preview 观感。

// 通用选择器：发给现有 AI / 用技能处理 共用（options=[{id,label,title?}]，点选回调 option）。
export function StudioPickerModal({ title, hint, options, onPick, onClose }) {
  const boxRef = useRef(null)
  useDismiss(boxRef, onClose)
  return createPortal(
    <div className="anno-composer conv-bind" ref={boxRef}>
      <div className="conv-bind-title">{title}</div>
      {hint !== undefined && hint !== '' ? <div className="menu-picker-hint">{hint}</div> : null}
      {options.length === 0
        ? <div className="conv-bind-empty">（画布上还没有可选项）</div>
        : options.map(option => (
          <button
            key={option.id}
            type="button"
            className="conv-option"
            title={option.title}
            onClick={() => { onClose(); onPick?.(option) }}
          >{option.label}</button>
        ))}
    </div>,
    document.body,
  )
}

// 行级 diff 查看器：rows=[{type:'same'|'add'|'del', text, a?, b?}]（host diff-artifacts 返回）。
// payload=null 表示读取中。
export function StudioDiffModal({ title, subtitle, payload, onClose }) {
  const boxRef = useRef(null)
  useDismiss(boxRef, onClose)
  const rows = Array.isArray(payload?.rows) ? payload.rows : []
  return createPortal(
    <div className="diff-modal" ref={boxRef}>
      <div className="artifact-preview-head">
        <span className="artifact-preview-title">{title}</span>
        <span className="artifact-preview-rel">{subtitle}</span>
        <button type="button" className="artifact-preview-close" aria-label="关闭对比" onClick={onClose}>✕</button>
      </div>
      {payload === null ? (
        <div className="artifact-preview-note">diff 读取中…</div>
      ) : (
        <div className="diff-body">
          {rows.length === 0 ? (
            <div className="artifact-preview-note">两版内容完全一致</div>
          ) : rows.map((row, index) => (
            <div key={index} className={`diff-row diff-${row.type}`}>
              <span className="diff-no">{row.a ?? ''}</span>
              <span className="diff-no">{row.b ?? ''}</span>
              <span className="diff-sign">{row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' '}</span>
              <span className="diff-text">{row.text === '' ? ' ' : row.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>,
    document.body,
  )
}
