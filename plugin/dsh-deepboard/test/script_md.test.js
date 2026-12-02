import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { parseScriptMd, scriptBlocksFromMd, scriptBlocksFromRows, voiceHashOf } from '../lib/script_md.js'

const FIXTURE = [
  '| 早于分节 | 忽略 | 忽略 |',
  '# 一期标题',
  '',
  '## 冷开场',
  '',
  '| 时间轴 | 口播 | 画面 |',
  '| --- | --- | --- |',
  '| 00:00-00:05 | 大家好，今天聊剪映 | 字幕卡 |',
  '| 00:05-00:12 | 先看这段成片 | 成片录屏 |',
  '',
  '## 论点一',
  '',
  '| 拍 | 口播 | 画面 |',
  '| -: | :-: | :- |',
  '| 00:12-00:30 | 第一个论点 | 表格动画 |',
  '| 00:30-00:40 | 举例说明 | 实拍 |',
  '| | 空时间轴格视为分隔，跳过 | 忽略 |',
  '| 时间轴（秒） | 带前缀的表头也跳过 | 忽略 |',
].join('\n')

test('分节与三列表格行解析', () => {
  const { sections, rows } = parseScriptMd(FIXTURE)
  assert.deepEqual(sections.map(section => section.title), ['冷开场', '论点一'])
  assert.equal(sections[0].rows.length, 2)
  assert.equal(sections[1].rows.length, 2)
  assert.equal(rows.length, 4)
  assert.equal(rows[0].voice, '大家好，今天聊剪映')
  assert.equal(rows[0].visual, '字幕卡')
  assert.equal(rows[3].voice, '举例说明')
})

test('表头、分隔行、空首格行与早于分节的行全部跳过', () => {
  const { rows } = parseScriptMd(FIXTURE)
  assert.deepEqual(rows.map(row => row.voice), ['大家好，今天聊剪映', '先看这段成片', '第一个论点', '举例说明'])
  assert.ok(rows.every(row => row.voice !== '忽略' && row.voice !== '画面'))
})

test('Rxx 按出现顺序从 R01 起编号并贯穿分节', () => {
  const { rows } = parseScriptMd(FIXTURE)
  assert.deepEqual(rows.map(row => row.no), ['R01', 'R02', 'R03', 'R04'])
  assert.equal(rows[0].section, '冷开场')
  assert.equal(rows[2].section, '论点一')
})

test('BOM、CRLF 与多余竖线容忍；行内空白被裁掉', () => {
  const { rows } = parseScriptMd('\uFEFF## 分节\r\n|  1 |  2 | 3 |\r\n|  |  |  ||\r\n')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].no, 'R01')
  assert.equal(rows[0].voice, '2')
  assert.equal(rows[0].visual, '3')
})

test('两列以下行跳过', () => {
  const { rows } = parseScriptMd('## A\n| 只有 | 两列 |\n| 1 | 2 | 3 |')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].voice, '2')
})

test('第四列「分镜」可选捕获：三列口径 storyboard 为空串', () => {
  const four = parseScriptMd('## A\n\n| 时间轴 | 口播 | 画面 | 分镜 |\n| --- | --- | --- | --- |\n| 00:00 | 你好 | 字幕卡 | 推近logo |')
  assert.equal(four.rows.length, 1)
  assert.equal(four.rows[0].voice, '你好')
  assert.equal(four.rows[0].storyboard, '推近logo')
  const three = parseScriptMd('## A\n\n| 时间轴 | 口播 | 画面 |\n| --- | --- | --- |\n| 00:00 | 你好 | 字幕卡 |')
  assert.equal(three.rows[0].storyboard, '')
})

test('scriptBlocksFromRows：句号从 1 起、exact=句首 hash、prefix/suffix=邻句摘要', () => {
  const rows = parseScriptMd(FIXTURE).rows
  const blocks = scriptBlocksFromRows(rows, row => (row.no === 'R02' ? '成片录屏设计' : ''))
  assert.equal(blocks.length, 4)
  assert.deepEqual(blocks.map(block => block.start), [1, 2, 3, 4])
  assert.equal(blocks[0].rxx, 'R01')
  assert.equal(blocks[0].section, '冷开场')
  assert.equal(blocks[1].storyboard, '成片录屏设计', '分镜列由回调提供')
  assert.equal(blocks[0].exact, createHash('sha256').update('大家好，今天聊剪映', 'utf8').digest('hex').slice(0, 12))
  assert.equal(blocks[0].exact, voiceHashOf('大家好，今天聊剪映'))
  assert.equal(blocks[0].prefix, '')
  assert.equal(blocks[0].suffix, '先看这段成片')
  assert.equal(blocks[3].prefix, '第一个论点')
  assert.equal(blocks[3].suffix, '')
})

test('scriptBlocksFromRows：邻句摘要截断 24 字；空 rows 出空块', () => {
  const long = parseScriptMd(`## A\n\n| 时间轴 | 口播 | 画面 |\n| --- | --- | --- |\n| 00:00 | 一 | x |\n| 00:01 | ${'长'.repeat(30)} | y |`)
  const blocks = scriptBlocksFromRows(long.rows)
  assert.equal(blocks[0].suffix, '长'.repeat(24))
  assert.equal(blocks[0].suffix.length, 24)
  assert.deepEqual(scriptBlocksFromRows([]), [])
  assert.deepEqual(scriptBlocksFromRows(undefined), [])
})

test('scriptBlocksFromMd：md 全文直出句块（与 parseScriptMd 同口径）', () => {
  const blocks = scriptBlocksFromMd(FIXTURE)
  assert.equal(blocks.length, 4)
  assert.equal(blocks[2].rxx, 'R03')
  assert.equal(blocks[2].voice, '第一个论点')
  assert.equal(blocks[2].visual, '表格动画')
  assert.equal(blocks[2].storyboard, '')
})
