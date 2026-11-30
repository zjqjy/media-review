// B5 单测：产物预览划选批注纯函数——normalizeQuote（选区→quote）与 markSegmentsOf（未决区间切分/校验/降级）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { markSegmentsOf, normalizeQuote } from '../client/src/bridge.js'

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
