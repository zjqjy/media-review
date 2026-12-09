// S17-F 皮肤系统单测：偏好净化/宿主信号分层探测/解析三档/包 theme 变量净化 +
// style.css 令牌护栏（引用的 --db-* 必须在 :root 定义、dark 默认=历史现状值逐像素锚、
// light 覆盖集覆盖全部令牌）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'
import { hostThemeSignalOf, normalizeThemePref, packThemeVarsOf, resolveTheme, THEME_KEYS } from '../lib/theme.js'

test('normalizeThemePref：三档合法值透传（容忍大小写空白）；非法/缺省回 dark（现状锚）', () => {
  for (const key of THEME_KEYS) assert.equal(normalizeThemePref(key), key)
  assert.equal(normalizeThemePref(' DARK '), 'dark')
  assert.equal(normalizeThemePref('Auto'), 'auto')
  for (const bad of [undefined, null, '', 'navy', 42, {}, 'darkx']) {
    assert.equal(normalizeThemePref(bad), 'dark', `输入 ${String(bad)} 回默认 dark`)
  }
})

test('hostThemeSignalOf：分层探测——data-theme 属性 > class dark > color-scheme > 系统偏好；探不出回 dark', () => {
  assert.equal(hostThemeSignalOf({ dataset: { theme: 'light' } }), 'light', '① data-theme 属性')
  assert.equal(hostThemeSignalOf({ dataset: { theme: 'DARK' }, prefersDark: false }), 'dark', '属性优先于系统偏好')
  assert.equal(hostThemeSignalOf({ className: 'theme-dark foo', bodyClassName: 'bar' }), 'dark', '② html class dark')
  assert.equal(hostThemeSignalOf({ bodyClassName: 'light-mode' }), 'light', '② body class light（词边界）')
  assert.equal(hostThemeSignalOf({ className: 'darkish' }), 'dark', 'class 词边界：darkish 不误判 light/dark 之外')
  assert.equal(hostThemeSignalOf({ colorScheme: ' light ' }), 'light', '③ color-scheme 样式')
  assert.equal(hostThemeSignalOf({ prefersDark: true }), 'dark', '④ 系统偏好')
  assert.equal(hostThemeSignalOf({ prefersDark: false }), 'light')
  assert.equal(hostThemeSignalOf({}), 'dark', '全空信号回 dark（宁可现状不误切）')
})

test('resolveTheme：auto 用宿主信号解析，dark/light 原样；信号可传对象或档位串', () => {
  assert.equal(resolveTheme('auto', { dataset: { theme: 'light' } }), 'light')
  assert.equal(resolveTheme('auto', 'light'), 'light')
  assert.equal(resolveTheme('auto', 'unknown-junk'), 'dark', '垃圾信号回 dark')
  assert.equal(resolveTheme('light', { dataset: { theme: 'dark' } }), 'light', '手动档不看信号')
  assert.equal(resolveTheme(undefined, 'light'), 'dark', '缺省偏好=dark 现状锚')
})

test('packThemeVarsOf：合法变量键值透传（值转字符串）；坏键/坏值静默丢弃（宁缺勿错）', () => {
  const vars = packThemeVarsOf({ theme: { '--db-accent': '#22c55e', '--db-density': 0.9, 'color': '#fff', '--bad key': 1, '--empty': null, '--num': 3 } })
  assert.deepEqual(vars, { '--db-accent': '#22c55e', '--db-density': '0.9', '--num': '3' }, '合法键留下（数字转字符串），非 -- 键/空值丢弃')
  assert.deepEqual(packThemeVarsOf(null), {})
  assert.deepEqual(packThemeVarsOf(undefined), {})
  assert.deepEqual(packThemeVarsOf({}), {})
  assert.deepEqual(packThemeVarsOf({ theme: [] }), {}, '数组 theme 无效')
  assert.deepEqual(packThemeVarsOf({ theme: 'x' }), {}, '字符串 theme 无效')
})

// ── style.css 令牌护栏：引用必须定义、dark=现状值、light 覆盖齐全 ──

const DARK_DEFAULTS = {
  '--db-bg-page': '#121316',
  '--db-bg-panel': '#1a1b1f',
  '--db-bg-input': '#141518',
  '--db-bg-raise': '#232428',
  '--db-bg-raised': '#1d1e22',
  '--db-bg-sunken': '#101013',
  '--db-bg-dot': '#26272c',
  '--db-border': '#2f3033',
  '--db-border-mid': '#33363e',
  '--db-border-strong': '#3d3f45',
  '--db-text': '#dfe3ea',
  '--db-text-bright': '#e8e9ec',
  '--db-text-soft': '#c6cad2',
  '--db-text-mid': '#9aa0a6',
  '--db-text-dim': '#6f747d',
  '--db-text-faint': '#4a4d53',
  '--db-accent': '#a76cff',
  '--db-accent-blue': '#5b8dff',
  '--db-accent-green': '#34c77b',
  '--db-accent-amber': '#f59e0b',
  '--db-accent-yellow': '#f5c85a',
  '--db-accent-red': '#f87171',
  '--db-green-soft': '#7fd6a4',
  '--db-green-bright': '#4ade80',
  '--db-blue-soft': '#9fc0ff',
}

async function readCss() {
  const cssPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'client', 'src', 'style.css')
  return readFile(cssPath, 'utf8')
}

test('style.css 令牌护栏：dark 默认=历史现状值逐像素锚（R0-9「原样移植」）', async async_t => {
  const css = await readCss()
  const rootMatch = css.match(/:root \{([^}]+)\}/)
  assert.ok(rootMatch, ':root 令牌块存在')
  const block = rootMatch[1]
  for (const [token, hex] of Object.entries(DARK_DEFAULTS)) {
    assert.match(block, new RegExp(`${token.replace(/-/g, '\\-')}:\\s*${hex.replace('#', '#')}\\s*;`), `${token} 默认值=${hex}（现状锚）`)
  }
})

test('style.css 令牌护栏：所有 var(--db-*) 引用都有定义；light 覆盖集覆盖全部令牌', async () => {
  const css = await readCss()
  const referenced = new Set([...css.matchAll(/var\((--db-[a-z0-9-]+)/gi)].map(item => item[1]))
  const lightMatch = css.match(/html\[data-db-theme='light'\] \{([^}]+)\}/)
  assert.ok(lightMatch, 'light 覆盖集块存在')
  const lightBlock = lightMatch[1]
  // 恒量令牌：设计上不随主题翻转（如"浅底上的深字"），豁免 light 覆盖要求
  const THEME_CONSTANT_TOKENS = new Set(['--db-ink-on-light'])
  for (const token of referenced) {
    assert.ok(css.includes(`${token}:`), `引用的 ${token} 必须有定义`)
    if (THEME_CONSTANT_TOKENS.has(token)) continue
    assert.ok(lightBlock.includes(`${token}:`), `light 覆盖集必须覆盖 ${token}（主题切换不留 dark 残留）`)
  }
  assert.ok(referenced.size >= Object.keys(DARK_DEFAULTS).length - 1, `令牌引用面足够广（实际 ${referenced.size} 个）`)
})

test('style.css 令牌护栏：高频旧色值不再以字面量残留在规则里（只允许出现在 :root 定义块）', async () => {
  const css = await readCss()
  const rootMatch = css.match(/:root \{([^}]+)\}/)
  const withoutRoot = css.replace(rootMatch[0], '')
  for (const hex of ['#2f3033', '#9aa0a6', '#6f747d', '#dfe3ea', '#5b8dff', '#141518', '#1a1b1f']) {
    const pattern = new RegExp(`(?<![0-9a-fA-F])${hex}(?![0-9a-fA-F])`)
    assert.ok(pattern.test(withoutRoot) === false, `${hex} 应已令牌化（:root 定义块之外无字面量残留）`)
  }
})
