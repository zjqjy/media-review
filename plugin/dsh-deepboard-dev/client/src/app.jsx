import { useEffect, useRef, useState } from 'react'
import { clampSwitchPos } from './anchor.js'
import { Workbench } from './workbench.jsx'
import { applyThemePreference, readThemePref, THEME_STORAGE_KEY } from './theme.js'

// B7 「对话|工作台」切换胶囊可移动：位置 state（{x,y} 视口坐标）驱动 fixed left/top；
// 无存储=缺省位置走 CSS（header 空白带水平居中，老用户无感升级），首次拖动过阈值才切固定定位。
// 拖动：容器 onPointerDown 起拖，位移阈值 4px 区分「拖动」与「点击」——未过阈值不当拖动处理，
// 按钮 click 照常切视图；拖动中实时更新并夹紧，pointerup 落盘 localStorage（key 对齐 B6 侧栏折叠
// 的 dsh-deepboard-dev.* 惯例）。视口夹紧：拖动时、加载时、窗口 resize 后首次交互（pointerdown 重夹紧）。
const SWITCH_POS_KEY = 'dsh-deepboard-dev.switchPos'
const DRAG_THRESHOLD = 4

function readSwitchPos() {
  try {
    const raw = JSON.parse(localStorage.getItem(SWITCH_POS_KEY) ?? 'null')
    if (raw !== null && typeof raw === 'object' && Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
      return { x: raw.x, y: raw.y }
    }
  } catch { /* 存储不可用/数据损坏：当无存储，走 CSS 缺省位 */ }
  return null
}

function persistSwitchPos(pos) {
  try { localStorage.setItem(SWITCH_POS_KEY, JSON.stringify(pos)) } catch { /* 写失败静默：仅本次会话内记忆 */ }
}

export function StudioApp({ ctx }) {
  const [view, setView] = useState('dialog')
  const [opened, setOpened] = useState(false)
  const [switchPos, setSwitchPos] = useState(null) // null=未挪过（CSS 缺省居中），非空=fixed left/top
  const [dragging, setDragging] = useState(false)
  const switchRef = useRef(null)
  const posRef = useRef(null) // switchPos 镜像：事件回调读最新值，不经重渲染
  const detachDragRef = useRef(null)

  useEffect(() => () => detachDragRef.current?.(), [])

  // Esc 关工作台回对话
  useEffect(() => {
    const onKey = event => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      setView(current => (current === 'studio' ? 'dialog' : current))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // S17-F 主题应用：挂载即按偏好落 html[data-db-theme]（auto=解析宿主信号）；auto 档随宿主/
  // 系统主题变化即时跟随（matchMedia 监听读最新存储偏好，手动切档写偏好后自然生效）。
  useEffect(() => {
    applyThemePreference(readThemePref())
    if (typeof window.matchMedia !== 'function') return undefined
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      try {
        if (window.localStorage.getItem(THEME_STORAGE_KEY) === 'auto') applyThemePreference('auto')
      } catch { /* 无存储环境忽略 */ }
    }
    media.addEventListener?.('change', onChange)
    return () => media.removeEventListener?.('change', onChange)
  }, [])

  // 加载时夹紧：有存储位置则按当前视口收回（只改视觉不回写，存储保持用户原始意图）
  useEffect(() => {
    const stored = readSwitchPos()
    if (stored === null) return
    const rect = switchRef.current?.getBoundingClientRect()
    if (rect == null) return
    const clamped = clampSwitchPos(stored, rect, { width: window.innerWidth, height: window.innerHeight })
    posRef.current = clamped
    setSwitchPos(clamped)
  }, [])

  const onPointerDown = event => {
    if (event.button !== 0) return
    const rect = switchRef.current?.getBoundingClientRect()
    if (rect == null) return
    // resize 后首次交互重新夹紧；夹紧后的位置作为本轮拖动基准（缺省位直接用实测位置起算）
    const current = posRef.current
    const base = current === null
      ? { x: rect.left, y: rect.top }
      : clampSwitchPos(current, rect, { width: window.innerWidth, height: window.innerHeight })
    if (current !== null && (base.x !== current.x || base.y !== current.y)) {
      posRef.current = base
      setSwitchPos(base)
    }
    const drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originX: base.x, originY: base.y, dragging: false, last: null }
    const onMove = moveEvent => {
      if (moveEvent.pointerId !== drag.pointerId) return
      const dx = moveEvent.clientX - drag.startX
      const dy = moveEvent.clientY - drag.startY
      if (drag.dragging === false) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return // 未过阈值：不当拖动，按钮 click 照常
        drag.dragging = true
        setDragging(true)
        // 过阈值才捕获：纯点击不捕获（捕获会把 click 重定向到容器，按钮切换会失灵）
        try { switchRef.current?.setPointerCapture?.(drag.pointerId) } catch { /* 捕获失败仍有 window 监听兜底 */ }
      }
      moveEvent.preventDefault() // 拖动中压掉选区/触摸滚动等默认行为
      const capsuleRect = switchRef.current?.getBoundingClientRect() ?? { width: 0, height: 0 }
      const next = clampSwitchPos(
        { x: drag.originX + dx, y: drag.originY + dy },
        capsuleRect,
        { width: window.innerWidth, height: window.innerHeight },
      )
      drag.last = next
      posRef.current = next
      setSwitchPos(next)
    }
    const detach = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      detachDragRef.current = null
    }
    const onUp = upEvent => {
      if (upEvent.pointerId !== drag.pointerId) return
      detach()
      if (drag.dragging !== true) return // 未过阈值：点击路径，交给按钮 onClick
      setDragging(false)
      if (drag.last !== null) persistSwitchPos(drag.last)
    }
    detachDragRef.current = detach
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const openStudio = () => {
    setOpened(true)
    setView('studio')
  }

  return (
    <>
      {/* P31 用户定调：恢复「对话|工作台」双词胶囊（语义直观）；B7 起可拖移（有存储位置时 style 接管，
          transform 归零切固定定位；无存储保持 CSS 缺省居中）。z-index/层级不变：工作台全屏态胶囊浮在 overlay 上 */}
      {/* P41 dev 线标识：胶囊「工作台·dev」+ 橙色调（style.css .studio-switch.dev），与正式版并启时一眼可辨 */}
      <div
        className={`studio-switch dev${dragging ? ' dragging' : ''}`}
        role="group"
        aria-label="视图切换（dev 开发线）"
        title="dsh-deepboard-dev 开发线工作台"
        ref={switchRef}
        style={switchPos !== null ? { left: `${switchPos.x}px`, top: `${switchPos.y}px`, transform: 'none' } : undefined}
        onPointerDown={onPointerDown}
      >
        <button
          type="button"
          className={view === 'dialog' ? 'active' : ''}
          aria-pressed={view === 'dialog'}
          onClick={() => setView('dialog')}
        >对话</button>
        <button
          type="button"
          className={view === 'studio' ? 'active' : ''}
          aria-pressed={view === 'studio'}
          onClick={openStudio}
        >工作台·dev</button>
      </div>
      <section className="studio-overlay" hidden={view !== 'studio'}>
        {opened ? <Workbench active={view === 'studio'} ctx={ctx} switchToDialog={() => setView('dialog')} /> : null}
      </section>
    </>
  )
}
