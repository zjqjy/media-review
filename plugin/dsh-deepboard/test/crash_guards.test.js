// 线上崩溃回归：`null.split` 类 TypeError（正式版 0.4.x 点击元素即崩，2026-12-06 用户实测复现）。
// 起因：路径末段/技能名分割函数只判了空串 `''`，未判 null/undefined——
// projectCwd 未打开项目时是 null → wsNameOf(null) → TypeError → 整个工作台渲染崩/视图自动退出。
// 同根因已在 dev 线 dev.8 修过（commit 85c1cf9），本文件把同款守卫+防回退测试落到正式版。
// UI 是 jsx，node 测试无法 import：行为契约用纯函数复刻锁语义，源码守卫用文本断言防回退。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'client', 'src')
const readSrc = name => readFile(join(SRC, name), 'utf8')

// 复刻 wsNameOf 的守卫语义（与源码同一实现口径），锁住行为契约
function wsNameOf(raw) {
  if (typeof raw !== 'string' || raw === '') return '其他'
  const parts = raw.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? '其他'
}

test('wsNameOf 语义：非字符串（null/undefined/数字/对象）一律回「其他」，不得抛错', () => {
  for (const bad of [null, undefined, 0, 42, {}, [], true]) {
    assert.doesNotThrow(() => wsNameOf(bad), `输入 ${String(bad)} 不得抛错`)
    assert.equal(wsNameOf(bad), '其他', `输入 ${String(bad)} 回「其他」`)
  }
  assert.equal(wsNameOf(''), '其他', '空串回「其他」')
})

test('wsNameOf 语义：正常路径取末段（Windows/正反斜杠/尾斜杠/多段）', () => {
  assert.equal(wsNameOf('D:\\DeskTop\\WorkSpace\\Code\\media-review'), 'media-review')
  assert.equal(wsNameOf('/home/u/proj/'), 'proj', '尾斜杠不产生空段')
  assert.equal(wsNameOf('D:/a//b///c'), 'c', '连续分隔符合并')
  assert.equal(wsNameOf('bare'), 'bare', '单段原样')
})

test('源码守卫：bind-conversation 的 wsNameOf 必须有 typeof 守卫（本次线上崩溃点）', async () => {
  const src = await readSrc('bind-conversation.jsx')
  const fn = src.match(/const wsNameOf = raw => \{[\s\S]{0,220}?\n\}/)
  assert.ok(fn, 'wsNameOf 定义存在')
  assert.match(fn[0], /typeof raw !== 'string'/, '必须判类型——只判 raw === \'\' 会让 null.split 崩')
  assert.match(fn[0], /\.split\(/, '仍保留分割逻辑')
})

test('源码守卫：sidebar 的 shortCwd 必须有 typeof 守卫（recents 旧条目 cwd 可能为 null）', async () => {
  const src = await readSrc('sidebar.jsx')
  const fn = src.match(/function shortCwd\(cwd\) \{[\s\S]{0,320}?\n\}/)
  assert.ok(fn, 'shortCwd 定义存在')
  assert.match(fn[0], /typeof cwd !== 'string'/, '必须先判类型再 split')
})

test('源码守卫：nodes 的技能名与 prompt-preview 的 skillLabel 分割不得裸调 .split', async () => {
  const nodes = await readSrc('nodes.jsx')
  assert.ok(nodes.includes("String(conversation.skill ?? '').split(':')"), 'AI 卡技能名走 String() 兜底')
  assert.equal(/conversation\.skill\.split\('/.test(nodes), false, '不得直接 conversation.skill.split')
  const preview = await readSrc('prompt-preview.jsx')
  // 契约：判类型必须出现在 .split 之前（只判 === '' 会让 null 漏过去）
  const line = preview.split('\n').find(text => text.includes('skillLabel'))
  assert.ok(line !== undefined, '找到 skillLabel 渲染行')
  const typeGuardIdx = line.indexOf("typeof overview.skillLabel !== 'string'")
  assert.ok(typeGuardIdx >= 0, 'skillLabel 必须先判类型')
  const splitIdx = line.indexOf('.split')
  assert.ok(typeGuardIdx < splitIdx, '类型守卫必须先于 .split')
})
