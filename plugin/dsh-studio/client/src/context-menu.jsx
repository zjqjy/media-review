import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss } from './annotate.jsx'

// 节点右键菜单（C5.3，纯 client 自绘）：contextmenu 事件由 AiNode 等卡片触发，
// items=[{label, disabled?, onClick?}]；点击外/Esc 关闭，执行动作后自动关闭。
export function NodeContextMenu({ x, y, items, onClose }) {
  const boxRef = useRef(null)
  useDismiss(boxRef, onClose)
  useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); onClose() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  const style = {
    left: Math.min(x, window.innerWidth - 150),
    top: Math.min(y, window.innerHeight - (items.length * 32 + 16)),
  }
  return createPortal(
    <div className="ctx-menu nodrag" style={style} ref={boxRef}>
      {items.map(item => (
        <button
          key={item.label}
          type="button"
          className={item.disabled ? 'ctx-item disabled' : 'ctx-item'}
          disabled={item.disabled === true}
          title={item.title}
          onClick={() => { item.onClick?.(); onClose() }}
        >{item.label}</button>
      ))}
    </div>,
    document.body,
  )
}
