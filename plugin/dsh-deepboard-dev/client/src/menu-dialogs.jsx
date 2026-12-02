import { useRef, useState } from 'react'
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

// ── B3 重命名/容器命名：单输入浮层 ──
// 复用 conv-bind 观感；onConfirm(name) 收 trim 后的名字，取消/点外/Esc 关闭不动作。
// 两个入口共用：产物卡/容器「重命名」、打包为容器时的自定义命名（空名=允许，调用方走缺省名）。
export function StudioRenameDialog({ title = '重命名', initial = '', busy = false, onConfirm, onClose }) {
  const boxRef = useRef(null)
  const inputRef = useRef(null)
  const [value, setValue] = useState(initial)
  useDismiss(boxRef, onClose)
  const confirm = () => {
    if (busy) return
    onConfirm?.(value.trim())
  }
  return createPortal(
    <div className="anno-composer conv-bind" ref={boxRef}>
      <div className="conv-bind-title">{title}</div>
      <input
        ref={inputRef}
        type="text"
        className="conv-search"
        value={value}
        placeholder="输入名称…"
        autoFocus
        onFocus={event => event.target.select()}
        onChange={event => setValue(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); confirm() } }}
      />
      <div className="shot-insert-actions">
        <button type="button" className="conv-option" disabled={busy} onClick={confirm}>确定</button>
        <button type="button" className="conv-option ghost" disabled={busy} onClick={onClose}>取消</button>
      </div>
    </div>,
    document.body,
  )
}

// ── B12 在此后插入镜头：迷你输入浮层（口播必填 + 画面可选）──
// 复用 anno-composer/conv-bind 观感（portal+fixed 居中，点外/Esc 关闭）；确认后走 scriptOp。
export function StudioInsertShotDialog({ afterNo, section = '', busy = false, onConfirm, onClose }) {
  const boxRef = useRef(null)
  const voiceRef = useRef(null)
  const [voice, setVoice] = useState('')
  const [visual, setVisual] = useState('')
  useDismiss(boxRef, onClose)
  const confirm = () => {
    if (voice.trim() === '') { voiceRef.current?.focus(); return }
    onConfirm({ voice: voice.trim(), visual: visual.trim() })
  }
  return createPortal(
    <div className="anno-composer conv-bind shot-insert" ref={boxRef}>
      <div className="conv-bind-title">在 {afterNo} 后插入镜头</div>
      {section !== '' ? <div className="menu-picker-hint">分节沿用 {afterNo}：「{section}」，后续镜头自动顺延重编号</div> : null}
      <label className="conv-bind-label" htmlFor="shot-insert-voice">口播（必填）</label>
      <textarea
        id="shot-insert-voice"
        ref={voiceRef}
        className="conv-search"
        rows={3}
        value={voice}
        placeholder="这一镜说什么…"
        autoFocus
        onChange={event => setVoice(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) confirm() }}
      />
      <label className="conv-bind-label" htmlFor="shot-insert-visual">画面（可选）</label>
      <input
        id="shot-insert-visual"
        type="text"
        className="conv-search"
        value={visual}
        placeholder="画面提示，可留空"
        onChange={event => setVisual(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.isComposing) confirm() }}
      />
      <div className="shot-insert-actions">
        <button type="button" className="conv-option" disabled={busy || voice.trim() === ''} onClick={confirm}>插入</button>
        <button type="button" className="conv-option ghost" disabled={busy} onClick={onClose}>取消</button>
      </div>
    </div>,
    document.body,
  )
}
