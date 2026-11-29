import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { KIND_LABEL } from './bridge.js'

const KINDS = [
  { kind: 'comment', label: '评', placeholder: '写下你的点评', requireText: true },
  { kind: 'replace', label: '换', placeholder: '期望改法', requireText: true },
  { kind: 'del', label: '删', placeholder: '删除理由（可空）', requireText: false },
  { kind: 'highlight', label: '亮', placeholder: '强调说明（可空）', requireText: false },
]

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

  const active = KINDS.find(item => item.kind === kind) ?? null
  const canConfirm = active !== null && (!active.requireText || text.trim() !== '')
  const confirm = () => {
    if (!canConfirm) return
    onSubmit({ kind: active.kind, text: text.trim() })
  }

  const style = {
    left: clamp(anchor.x, window.innerWidth - 268),
    top: clamp(anchor.y, window.innerHeight - 140),
  }
  return createPortal(
    <div className="anno-composer" style={style} ref={boxRef}>
      {active === null ? (
        <div className="anno-bar">
          {KINDS.map(item => (
            <button
              key={item.kind}
              type="button"
              className={`anno-kind anno-${item.kind}`}
              title={{ comment: '点评', replace: '建议替换', del: '建议删除', highlight: '高亮强调' }[item.kind]}
              onClick={() => setKind(item.kind)}
            >{item.label}</button>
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

// 批注列表面板：行内直接解决，已解决灰显不提供恢复。
export function AnnotationListPanel({ anchor, annotations, onResolve, onClose }) {
  const boxRef = useRef(null)
  useDismiss(boxRef, onClose)
  const summary = item => {
    const quote = item.quote.trim()
    return quote !== '' ? `“${quote}” → ${item.text}` : item.text
  }
  const style = {
    left: clamp(anchor.x, window.innerWidth - 316),
    top: clamp(anchor.y, window.innerHeight - 300),
  }
  return createPortal(
    <div className="anno-composer anno-panel" style={style} ref={boxRef}>
      {annotations.length === 0
        ? <div className="anno-empty">无批注</div>
        : annotations.map(item => (
          <div key={item.id} className={`anno-row${item.resolved ? ' resolved' : ''}`}>
            <span className={`anno-chip anno-${item.kind}`}>{KIND_LABEL[item.kind] ?? item.kind}</span>
            <span className="anno-summary">{summary(item)}</span>
            {item.resolved
              ? <span className="anno-badge">已解决</span>
              : <button type="button" className="anno-resolve" onClick={() => onResolve(item.id)}>✓ 解决</button>}
          </div>
        ))}
    </div>,
    document.body,
  )
}
