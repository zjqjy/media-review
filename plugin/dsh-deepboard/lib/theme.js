// ── S17-F 皮肤系统纯层（R0-9）：三档主题偏好解析 + DSH 宿主信号探测 + 包 theme 变量净化 ──
// 优先级链（R0-9）：包皮肤（inline 变量覆盖）> 用户手动（data-db-theme 属性）> 内置默认
//（:root dark 现状值）。本模块只管纯决策；DOM 写入在 client/src/theme.js（client 侧壳）。
// 纯 JS 可单测（node --test），不依赖 React/DOM（信号探测收参数注入）。

// 内置三档：dark=现状默认原样移植；light=浅色覆盖集；auto=跟随 DSH 宿主（解析成 dark/light 落属性）
export const THEME_KEYS = ['dark', 'light', 'auto']
export const DEFAULT_THEME_PREF = 'dark'

// 偏好净化：非法/缺省一律回 dark（现状锚）；容忍大小写与空白。
export function normalizeThemePref(value) {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return THEME_KEYS.includes(key) ? key : DEFAULT_THEME_PREF
}

// DSH 宿主主题信号探测（分层启发，命中即回）：
// ① html[data-theme]（dsah 类宿主常见约定，值含 dark/light 才认）
// ② html/body 的 class 带 dark（Tailwind 系惯例 darkMode:'class'）
// ③ html 的 color-scheme 样式值
// ④ 系统偏好 prefers-color-scheme（Electron 跟随系统）
// 探不出回 'dark'（现状锚——宁可保持现状也不误切浅色）。
export function hostThemeSignalOf({ dataset = {}, className = '', bodyClassName = '', colorScheme = '', prefersDark = null } = {}) {
  const attr = typeof dataset.theme === 'string' ? dataset.theme.trim().toLowerCase() : ''
  if (attr === 'dark') return 'dark'
  if (attr === 'light') return 'light'
  const classes = `${className} ${bodyClassName}`.toLowerCase()
  if (/\bdark\b/.test(classes) === true) return 'dark'
  if (/\blight\b/.test(classes) === true) return 'light'
  const scheme = colorScheme.trim().toLowerCase()
  if (scheme === 'dark') return 'dark'
  if (scheme === 'light') return 'light'
  if (prefersDark === true) return 'dark'
  if (prefersDark === false) return 'light'
  return 'dark'
}

// 偏好 → 落属性的具体档位：auto 用宿主信号解析，dark/light 原样。
export function resolveTheme(pref, hostSignal = 'dark') {
  const key = normalizeThemePref(pref)
  if (key === 'auto') {
    // 信号两种来源：对象（分层启发输入）或已解析的档位串（'dark'/'light'）；串非法回 dark
    if (typeof hostSignal === 'string') return hostSignal.trim().toLowerCase() === 'light' ? 'light' : 'dark'
    return hostThemeSignalOf(typeof hostSignal === 'object' && hostSignal !== null ? hostSignal : {})
  }
  return key === 'light' ? 'light' : 'dark'
}

// 包 theme 字段 → 可安全写入的内联变量表（键须形如 CSS 自定义属性 --xxx；值转字符串）。
// manifest 加载层已滤过一轮（lib/pack_manifest.js themeOf），此处二道防线：坏键/坏值静默丢弃
//（皮肤覆盖宁缺勿错，写坏一个变量可能把整块 UI 打花）。
export function packThemeVarsOf(pack) {
  const raw = pack !== null && typeof pack === 'object' && !Array.isArray(pack) ? pack.theme : undefined
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  for (const [key, value] of Object.entries(raw)) {
    if (/^--[a-z0-9-]+$/i.test(key) === false) continue
    if (typeof value !== 'string' && typeof value !== 'number') continue
    out[key] = String(value)
  }
  return out
}
