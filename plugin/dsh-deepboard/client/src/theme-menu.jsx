import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { normalizeThemePref, THEME_KEYS } from '../../lib/theme.js'
import { applyThemePreference, currentResolvedTheme, readThemePref, writeThemePref } from './theme.js'

// ── S17-F 主题切换菜单（R0-9 手动切换入口）：工具条「🎨」→ dark/light/auto 三档。
// 写偏好（localStorage）+ 立即落 html[data-db-theme]；auto 档跟随宿主（app.jsx 的系统监听兜底）。
// 浮层体系与能力 palette 同款：portal + 点外/Esc 关闭（排除工具条开合按钮）。
const THEME_LABELS = { dark: '深色（默认）', light: '浅色', auto: '跟随宿主' }

export function ThemeMenu({ onClose }) {
  const boxRef = useRef(null)
  const [pref, setPref] = useState(readThemePref)
  useEffect(() => {
    const onDown = event => {
      if (boxRef.current !== null && boxRef.current.contains(event.target)) return
      if (event.target instanceof Element && event.target.closest('.canvas-theme-toggle')) return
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
  const pick = key => {
    const clean = normalizeThemePref(key)
    writeThemePref(clean)
    applyThemePreference(clean)
    setPref(clean)
  }
  const resolved = currentResolvedTheme()
  return createPortal(
    <div className="palette-panel theme-menu" ref={boxRef}>
      <div className="palette-head">
        <span className="palette-title">🎨 主题</span>
        <button type="button" className="palette-close" title="关闭" onClick={onClose}>✕</button>
      </div>
      <div className="palette-target">当前生效：<b>{resolved === 'light' ? '浅色' : '深色'}</b></div>
      {THEME_KEYS.map(key => (
        <button
          key={key}
          type="button"
          className={`theme-menu-item${pref === key ? ' active' : ''}`}
          onClick={() => pick(key)}
        >
          <span className="theme-menu-label">{THEME_LABELS[key]}</span>
          {pref === key ? <span className="theme-menu-mark">✓</span> : null}
        </button>
      ))}
      <div className="palette-foot">手动偏好本地记忆；绑定的包声明了 theme 皮肤时以包皮肤优先（解绑回落手动档）</div>
    </div>,
    document.body,
  )
}
