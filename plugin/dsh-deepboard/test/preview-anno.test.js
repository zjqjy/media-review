// B5 单测：产物预览划选批注纯函数——normalizeQuote（选区→quote）与 markSegmentsOf（未决区间切分/校验/降级）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { markSegmentsOf, normalizeQuote, normalizeQuoteFull } from '../client/src/bridge.js'

const annoOf = (start, exact, id = 'a1') => ({ id, target: { artifactId: 'art1', selector: { start, exact, prefix: '', suffix: '' } } })

test('normalizeQuote：空白压缩+去首尾+120 截断+空值兜底', () => {
  assert.equal(normalizeQuote('  这个\n坏  '), '这个 坏')
  assert.equal(normalizeQuote('好'.repeat(130)), '好'.repeat(120))
  assert.equal(normalizeQuote('   '), '')
  assert.equal(normalizeQuote(undefined), '')
})

test('markSegmentsOf：单条命中——1 起偏移切出 0 基半开区间', () => {
  const segments = markSegmentsOf('第一期结构：冷开场三句进题', [annoOf(7, '冷开场')])
  assert.deepEqual(segments, [{ id: 'a1', quote: '冷开场', start: 6, end: 9 }])
})

test('markSegmentsOf：多条按起点升序输出', () => {
  const text = 'ABCDEFGH'
  const segments = markSegmentsOf(text, [annoOf(6, 'FG', 'a2'), annoOf(1, 'AB', 'a1')])
  assert.deepEqual(segments, [
    { id: 'a1', quote: 'AB', start: 0, end: 2 },
    { id: 'a2', quote: 'FG', start: 5, end: 7 },
  ])
})

test('markSegmentsOf：quote 跨换行/空白规范化后命中', () => {
  // slice(2,5)='B\nC' → 规范化 'B C' 与 quote 一致
  const segments = markSegmentsOf('A B\nC D', [annoOf(3, 'B C')])
  assert.deepEqual(segments, [{ id: 'a1', quote: 'B C', start: 2, end: 5 }])
})

test('markSegmentsOf：错位（quote 与偏移处文本对不上）→ null 降级', () => {
  assert.equal(markSegmentsOf('第一期结构', [annoOf(1, '对不上')]), null)
})

test('markSegmentsOf：区间重叠 → null 降级', () => {
  assert.equal(markSegmentsOf('ABCDEF', [annoOf(1, 'ABC', 'a1'), annoOf(2, 'BCD', 'a2')]), null)
})

test('markSegmentsOf：非法输入（start<1/非整数/越界/空 quote）→ null 降级', () => {
  const text = '你好世界'
  assert.equal(markSegmentsOf(text, [annoOf(0, '你好')]), null)
  assert.equal(markSegmentsOf(text, [annoOf(1.5, '你好')]), null)
  assert.equal(markSegmentsOf(text, [annoOf(99, '世界')]), null)
  assert.equal(markSegmentsOf(text, [annoOf(1, '   ')]), null)
})

test('markSegmentsOf：空批注 → 空数组（无标记，不算降级）', () => {
  assert.deepEqual(markSegmentsOf('任意文本', []), [])
})

// ── B5 复验修正（多行选区全跳）：空白不敏感对位 + 尽力而为语义 ──

test('markSegmentsOf：多行选区（quote 换行已规范化）命中并映射回原文区间', () => {
  // 用户场景：划选三行标题，quote 由 normalizeQuote 把换行压成空格——旧实现逐字比对错位全跳，新实现命中
  const text = '标题三选一\n1. AI 都能做视频了\n2. DSH 加画布\n3. 直给'
  const quote = normalizeQuote(text.slice(5)) // 划选从「1.」起到末尾，quote 含空格无换行
  const segments = markSegmentsOf(text, [annoOf(6, quote)])
  assert.equal(segments.length, 1)
  assert.equal(segments[0].start, 6, '0 基原文起点=「1.」处（1 起偏移 6 的字符）')
  assert.equal(segments[0].end, text.length, '高亮覆盖到文本末尾（跨两个换行）')
})

test('markSegmentsOf：quote 截断（比原选区短）→ 命中前段不跳过', () => {
  const segments = markSegmentsOf('AAAAA BBBB', [annoOf(1, 'AAAAA')])
  assert.deepEqual(segments, [{ id: 'a1', quote: 'AAAAA', start: 0, end: 5 }])
})

test('markSegmentsOf：单条对不上不再连累其它（尽力而为）', () => {
  const segments = markSegmentsOf('你好世界', [annoOf(99, '不存在', 'bad'), annoOf(1, '你好', 'good')])
  assert.deepEqual(segments, [{ id: 'good', quote: '你好', start: 0, end: 2 }])
})

test('markSegmentsOf：大段划选（数百字跨空行，quote 不截断）完整高亮', () => {
  // 用户真实场景：400 字大段划选，quote 由 normalizeQuoteFull 全量规范化（不截 120）
  const lines = ['让观众记住：这个东西做出来的成品很震撼', '', '讲哪些点，不求好不忍看，画直直在深色画布全速穿梭', '', '钩子类型：成果前置+悬念（「这门户」是什么，第二段才揭晓）', '', '必须落：「这些环节，从来没人把它们放到一张图上。」']
  const text = lines.join('\n')
  const quote = normalizeQuoteFull(text.slice(text.indexOf('让观众记住')))
  assert.ok(quote.length >= 100, '前置：quote 是长选区（全量规范化不截断）')
  const startOffset = text.indexOf('让观众记住') + 1
  const segments = markSegmentsOf(text, [annoOf(startOffset, quote)])
  assert.equal(segments.length, 1)
  assert.equal(segments[0].start, text.indexOf('让观众记住'), '0 基起点=划选首字符')
  assert.equal(segments[0].end, text.length, '高亮覆盖到选区末尾（跨空行与换行）')
})
