import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TYPE_TO_KIND } from './bridge.js'

// 批注四件套（S11/M1 W3C 形状）：type 即中文类，顺序=删/换/评/亮（与阶段视图浮层一致）
const KINDS = [
  { type: '删', placeholder: '删除理由（可空）', requireText: false },
  { type: '换', placeholder: '期望改法', requireText: true },
  { type: '评', placeholder: '写下你的点评', requireText: true },
  { type: '亮', placeholder: '强调说明（可空）', requireText: false },
]
const KIND_TITLE = { 删: '建议删除', 换: '建议替换', 评: '点评', 亮: '高亮强调' }

const clamp = (value, max) => Math.min(Math.max(value, 8), Math.max(8, max))

export function useDismiss(boxRef, onClose) {
  useEffect(() => {
    const onDown = event => {
      if (boxRef.current !== null && boxRef.current.contains(event.target)) return
      onClose()
    }
    const onKey = event => {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); onClose() }
    }
    // mousedown 必须 capture：React Flow 在节点/pane 拖拽路径上 stopPropagation，
    // 冒泡阶段的 document 监听收不到画布内的点击，面板会「关不掉」。
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [boxRef, onClose])
}

// 批注四件套浮条：先选四类之一，再填一句话；锚在选区下方，点外面/Esc 关闭。
export function AnnotationComposer({ anchor, onSubmit, onClose }) {
  const [kind, setKind] = useState(null)
  const [text, setText] = useState('')
  const boxRef = useRef(null)
  const inputRef = useRef(null)
  useDismiss(boxRef, onClose)

  useEffect(() => {
    if (kind !== null) inputRef.current?.focus()
  }, [kind])

  const active = KINDS.find(item => item.type === kind) ?? null
  const canConfirm = active !== null && (!active.requireText || text.trim() !== '')
  const confirm = () => {
    if (!canConfirm) return
    onSubmit({ type: active.type, text: text.trim() })
  }

  const style = {
    left: clamp(anchor.x, window.innerWidth - 268),
    top: clamp(anchor.y, window.innerHeight - 140),
  }
  return createPortal(
    <div className="anno-composer" style={style} ref={boxRef} data-anno-portal="1">
      {active === null ? (
        <div className="anno-bar">
          {KINDS.map(item => (
            <button
              key={item.type}
              type="button"
              className={`anno-kind anno-${TYPE_TO_KIND[item.type]}`}
              title={KIND_TITLE[item.type]}
              onClick={() => setKind(item.type)}
            >{item.type}</button>
          ))}
        </div>
      ) : (
        <div className="anno-input">
          <input
            ref={inputRef}
            type="text"
            value={text}
            placeholder={active.placeholder}
            onChange={event => setText(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.isComposing) confirm() }}
          />
          <button type="button" className="anno-confirm" disabled={!canConfirm} onClick={confirm}>确认</button>
          <button type="button" className="anno-cancel" onClick={() => setKind(null)}>返回</button>
        </div>
      )}
    </div>,
    document.body,
  )
}

// 批注列表面板：行内直接解决，已解决灰显不提供恢复。（S11/M1 W3C 形状：chip=body.type，摘要=body.value）
export function AnnotationListPanel({ anchor, annotations, onResolve, onClose }) {
  const boxRef = useRef(null)
  useDismiss(boxRef, onClose)
  const summary = item => {
    const value = typeof item?.body?.value === 'string' ? item.body.value.trim() : ''
    return value !== '' ? value : '（无说明）'
  }
  const style = {
    left: clamp(anchor.x, window.innerWidth - 316),
    top: clamp(anchor.y, window.innerHeight - 300),
  }
  return createPortal(
    <div className="anno-composer anno-panel" style={style} ref={boxRef} data-anno-portal="1">
      {annotations.length === 0
        ? <div className="anno-empty">无批注</div>
        : annotations.map(item => {
          const type = typeof item?.body?.type === 'string' ? item.body.type : '评'
          return (
            <div key={item.id} className={`anno-row${item.resolved ? ' resolved' : ''}`}>
              <span className={`anno-chip anno-${TYPE_TO_KIND[type] ?? 'comment'}`}>{type}</span>
              <span className="anno-summary">{summary(item)}</span>
              {item.resolved
                ? <span className="anno-badge">已解决</span>
                : <button type="button" className="anno-resolve" onClick={() => onResolve(item.id)}>✓ 解决</button>}
            </div>
          )
        })}
    </div>,
    document.body,
  )
}
