import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss } from './annotate.jsx'

// ── S11/M3 统一右键菜单框架（双菜单收敛的唯一渲染出口） ──
// items 由 menu-registry.buildMenu(env) 解析成纯数据（卡级/画布级/连线/空白处共用同一框架）；
// 本组件只管渲染与交互：点外（useDismiss capture）/Esc/执行动作后关闭；
// children（色板/预设清单）点击展开为内嵌子区；editor 项（连线边注）带行内输入框。
export function StudioContextMenu({ x, y, items, edgeNote = '', onEdgeNote, onRun, onClose }) {
  const boxRef = useRef(null)
  const noteRef = useRef(null)
  const [openKey, setOpenKey] = useState(null)
  useDismiss(boxRef, onClose)
  useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); onClose() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  // 行数估算弹窗高度：主项 + 展开的子区行数
  const rows = items.reduce(
    (sum, item) => sum + 1 + (openKey === item.id && Array.isArray(item.children) ? item.children.length + 1 : 0)
      + (item.editor === true ? 1 : 0),
    0,
  )
  const style = {
    left: Math.min(Math.max(x, 8), window.innerWidth - 200),
    top: Math.min(Math.max(y, 8), window.innerHeight - (rows * 30 + 16)),
  }
  const run = item => {
    if (item.disabled === true) return
    // 编辑边注：不关菜单，聚焦行内输入框
    if (item.editor === true) { noteRef.current?.focus(); return }
    if (Array.isArray(item.children) && item.children.length > 0) {
      setOpenKey(key => (key === item.id ? null : item.id))
      return
    }
    onClose()
    onRun?.(item)
  }
  const runChild = child => {
    onClose()
    onRun?.(child)
  }
  return createPortal(
    <div className="node-menu" style={style} ref={boxRef}>
      {items.map((item, index) => (
        <div key={`${item.id}:${index}`}>
          <button
            type="button"
            className={item.disabled === true ? 'node-menu-item disabled' : openKey === item.id ? 'node-menu-item active' : 'node-menu-item'}
            disabled={item.disabled === true}
            title={item.title}
            onClick={() => run(item)}
          >{item.label}{Array.isArray(item.children) && item.children.length > 0 ? (openKey === item.id ? ' ▾' : ' ▸') : ''}</button>
          {/* 子区：色板（swatch 项排一行色点）或预设清单（swatch 之外逐行） */}
          {openKey === item.id && Array.isArray(item.children) && item.children.length > 0 ? (
            <div className="ctx-children">
              {item.children.some(child => child.swatch !== undefined) ? (
                <div className="ctx-swatches">
                  {item.children.map((child, childIndex) => (
                    child.swatch !== undefined ? (
                      <button
                        key={`sw:${childIndex}`}
                        type="button"
                        className="ctx-swatch"
                        style={{ background: child.swatch }}
                        title={child.swatch}
                        onClick={() => runChild(child)}
                      />
                    ) : null
                  ))}
                  <button
                    type="button"
                    className="ctx-swatch ctx-swatch-clear"
                    title="清除颜色标签"
                    onClick={() => runChild({ id: 'set-tint', value: '' })}
                  >✕</button>
                </div>
              ) : null}
              {item.children.filter(child => child.swatch === undefined).map((child, childIndex) => (
                <button
                  key={`sub:${childIndex}`}
                  type="button"
                  className="ctx-sub"
                  title={child.title}
                  onClick={() => runChild(child)}
                >{child.label}</button>
              ))}
            </div>
          ) : null}
          {/* 连线边注行内编辑：值由画布 edge.data.note 受控，输入即走 onWireNote（300ms 防抖持久化） */}
          {item.editor === true ? (
            <div className="ctx-note">
              <input
                ref={noteRef}
                type="text"
                className="ctx-note-input"
                value={edgeNote}
                placeholder="本路要求（边注）…"
                onChange={event => onEdgeNote?.(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter' && !event.isComposing) onClose() }}
              />
            </div>
          ) : null}
        </div>
      ))}
    </div>,
    document.body,
  )
}
