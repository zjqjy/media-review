import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// 发送前 prompt 预览：完整组装结果所见即所得，可编辑；发送按编辑后的文本，取消回退按钮态。
export function PromptPreviewPanel({ initialText, onSend, onCancel }) {
  const [text, setText] = useState(initialText)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const areaRef = useRef(null)

  useEffect(() => {
    const area = areaRef.current
    if (area === null) return
    area.style.height = 'auto'
    area.style.height = `${Math.min(area.scrollHeight, 520)}px`
  }, [text])

  useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); onCancel() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])

  const send = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await onSend(text)
    } catch (err) {
      setError(err?.message ?? '发送失败')
      setBusy(false)
    }
  }

  return createPortal(
    <div className="prompt-preview">
      <div className="prompt-preview-title">发送预览（可直接编辑）</div>
      <textarea ref={areaRef} className="prompt-preview-text" value={text} onChange={event => setText(event.target.value)} />
      {error !== null ? <p className="prompt-preview-error">{error}</p> : null}
      <div className="prompt-preview-actions">
        <button type="button" className="prompt-send" disabled={busy} onClick={send}>{busy ? '发送中…' : '发送'}</button>
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>取消</button>
      </div>
    </div>,
    document.body,
  )
}
