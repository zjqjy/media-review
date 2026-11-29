import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss } from './annotate.jsx'

// C5.3 节点右键菜单（纯 client 自绘）：删除/复制；AI 卡另加「绑定会话」「在会话中打开」；
// 镜头卡给禁用项「镜头卡由脚本管理」。关闭=点外（useDismiss capture）/Esc/执行后。
const DUPLICABLE_TYPES = new Set(['sticky', 'text', 'asset', 'ai'])

export function NodeContextMenu({ x, y, node, onClose, onDelete, onDuplicate, onBind, onOpenSession }) {
  const boxRef = useRef(null)
  useDismiss(boxRef, onClose)
  if (node === null || node === undefined) return null
  const isAi = node.type === 'ai'
  const isShot = node.type === 'shot'
  const duplicable = DUPLICABLE_TYPES.has(node.type)
  const style = {
    left: Math.min(Math.max(x, 8), window.innerWidth - 170),
    top: Math.min(Math.max(y, 8), window.innerHeight - (isAi ? 150 : 96)),
  }
  const run = action => () => {
    onClose()
    action?.()
  }
  return createPortal(
    <div className="node-menu" style={style} ref={boxRef}>
      {isShot ? <div className="node-menu-item disabled">镜头卡由脚本管理</div> : null}
      {duplicable ? (
        <>
          <button type="button" className="node-menu-item" onClick={run(() => onDelete(node.id))}>删除</button>
          <button type="button" className="node-menu-item" onClick={run(() => onDuplicate(node))}>复制</button>
        </>
      ) : null}
      {isAi ? (
        <>
          <button type="button" className="node-menu-item" onClick={run(() => onBind(node.id))}>绑定会话</button>
          <button type="button" className="node-menu-item" onClick={run(() => onOpenSession(node.id))}>在会话中打开</button>
        </>
      ) : null}
    </div>,
    document.body,
  )
}
