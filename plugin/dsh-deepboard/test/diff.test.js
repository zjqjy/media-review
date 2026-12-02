import test from 'node:test'
import assert from 'node:assert/strict'
import { lineDiff, splitLines } from '../lib/diff.js'

test('splitLines：兼容 LF / CRLF / CR / 无尾换行', () => {
  assert.deepEqual(splitLines('a\nb\nc'), ['a', 'b', 'c'])
  assert.deepEqual(splitLines('a\r\nb'), ['a', 'b'])
  assert.deepEqual(splitLines('a\rb'), ['a', 'b'])
  assert.deepEqual(splitLines(''), [''])
  assert.deepEqual(splitLines(null), [''])
})

test('lineDiff：完全相同 → 全 same 且双行号齐备', () => {
  const rows = lineDiff('一\n二\n三\n', '一\n二\n三\n')
  assert.deepEqual(rows, [
    { type: 'same', text: '一', a: 1, b: 1 },
    { type: 'same', text: '二', a: 2, b: 2 },
    { type: 'same', text: '三', a: 3, b: 3 },
    { type: 'same', text: '', a: 4, b: 4 },
  ])
})

test('lineDiff：中段替换 → del 块紧跟 add 块，前后 same 保留', () => {
  const rows = lineDiff('第一行\n第二行\n第三行', '第一行\n改掉第二行\n第三行')
  assert.deepEqual(rows, [
    { type: 'same', text: '第一行', a: 1, b: 1 },
    { type: 'del', text: '第二行', a: 2 },
    { type: 'add', text: '改掉第二行', b: 2 },
    { type: 'same', text: '第三行', a: 3, b: 3 },
  ])
})

test('lineDiff：纯新增/纯删除行', () => {
  const added = lineDiff('a\nc', 'a\nb\nc')
  assert.deepEqual(added, [
    { type: 'same', text: 'a', a: 1, b: 1 },
    { type: 'add', text: 'b', b: 2 },
    { type: 'same', text: 'c', a: 2, b: 3 },
  ])
  const removed = lineDiff('a\nb\nc', 'a\nc')
  assert.deepEqual(removed, [
    { type: 'same', text: 'a', a: 1, b: 1 },
    { type: 'del', text: 'b', a: 2 },
    { type: 'same', text: 'c', a: 3, b: 2 },
  ])
})

test('lineDiff：空文本 ↔ 有内容（空串=一个空行，全 add / 全 del）', () => {
  assert.deepEqual(lineDiff('', 'x\ny'), [
    { type: 'del', text: '', a: 1 },
    { type: 'add', text: 'x', b: 1 },
    { type: 'add', text: 'y', b: 2 },
  ])
  assert.deepEqual(lineDiff('x\ny', ''), [
    { type: 'del', text: 'x', a: 1 },
    { type: 'del', text: 'y', a: 2 },
    { type: 'add', text: '', b: 1 },
  ])
})

test('lineDiff：CRLF 与 LF 混排按内容行对齐（换行符不参与比较）', () => {
  const rows = lineDiff('a\r\nb', 'a\nb')
  assert.equal(rows.every(row => row.type === 'same'), true)
})

test('lineDiff：超大中段走降级路径（整块 del+add，不炸内存）', () => {
  // 2100×2100 中段无公共行 → 超过 MAX_LDP_CELLS → 降级为整块替换
  const a = Array.from({ length: 2100 }, (_, i) => `旧${i}`)
  const b = Array.from({ length: 2100 }, (_, i) => `新${i}`)
  const rows = lineDiff(a.join('\n'), b.join('\n'))
  const dels = rows.filter(row => row.type === 'del')
  const adds = rows.filter(row => row.type === 'add')
  assert.equal(dels.length, 2100)
  assert.equal(adds.length, 2100)
  assert.equal(rows.some(row => row.type === 'same'), false)
})
