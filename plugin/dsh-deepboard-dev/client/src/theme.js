// ── S17-F 皮肤系统 client 壳：偏好存取 + DOM 应用（决策纯层在 lib/theme.js）──
// 应用机制：html[data-db-theme="dark|light"] 属性驱动 CSS 覆盖集（:root=dark 默认值）；
// portals 到 body 的浮层同从 html 继承令牌。auto 档解析宿主信号后落具体档位。
// 变量一律 --db- 前缀（不碰宿主页面自己的变量命名空间）。
import { hostThemeSignalOf, normalizeThemePref, packThemeVarsOf, resolveTheme } from '../../lib/theme.js'

export const THEME_STORAGE_KEY = 'dsh-deepboard-dev.theme'

export function readThemePref() {
  try { return normalizeThemePref(window.localStorage.getItem(THEME_STORAGE_KEY)) } catch { return 'dark' }
}

export function writeThemePref(pref) {
  try { window.localStorage.setItem(THEME_STORAGE_KEY, normalizeThemePref(pref)) } catch { /* 无存储环境忽略 */ }
}

// DSH 宿主主题信号（分层启发）：html data-theme → html/body class dark|light → color-scheme → 系统偏好。
// 探不出回 dark（现状锚：宁可保持现状也不误切）。
export function currentHostSignal(doc = document) {
  const root = doc.documentElement
  return hostThemeSignalOf({
    dataset: root.dataset ?? {},
    className: typeof root.className === 'string' ? root.className : root.getAttribute?.('class') ?? '',
    bodyClassName: doc.body?.className ?? '',
    colorScheme: getComputedStyleSafe(root, 'color-scheme'),
    prefersDark: typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : null,
  })
}

function getComputedStyleSafe(element, property) {
  try { return window.getComputedStyle(element)?.getPropertyValue(property) ?? '' } catch { return '' }
}

// 应用主题偏好：auto 用当前宿主信号解析成 dark/light 落属性（调用方在系统主题变化时重调）。
export function applyThemePreference(pref) {
  const resolved = resolveTheme(pref, currentHostSignal())
  document.documentElement.dataset.dbTheme = resolved
  return resolved
}

// 当前生效档位（ThemeMenu 指示用）
export function currentResolvedTheme() {
  const value = document.documentElement.dataset.dbTheme
  return value === 'light' ? 'light' : 'dark'
}

// 包 theme 内联变量应用/清除（优先级链「包 > 手动 > 默认」的内联段）。
// 记录已写键供清除——换绑/解绑/换项目时旧包皮肤必须摘干净，不残留。
export function applyPackTheme(pack) {
  const rootStyle = document.documentElement.style
  const applied = []
  const vars = packThemeVarsOf(pack)
  for (const [key, value] of Object.entries(vars)) {
    rootStyle.setProperty(key, value)
    applied.push(key)
  }
  return applied
}

export function clearPackTheme(keys) {
  const rootStyle = document.documentElement.style
  for (const key of Array.isArray(keys) ? keys : []) rootStyle.removeProperty(key)
}
