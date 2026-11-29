// 逐字稿 md → rows 的只读解析，正则口径照抄 skill/media/workbench/scripts/工作台.py 的 parse_md。
// S11/M1：新增第四列「分镜」可选捕获，及 scriptBlocks* 句块出口（阶段视图浮层的逐句数据源）。
import { createHash } from 'node:crypto'

const SEPARATOR = /^[-—: ]*$/

// 句首锚定 hash：sha256 前 12 位十六进制。host 出句块时算好，批注 selector.exact 与它同源，
// 稿子编辑后按 exact 引文回落重锚（位置+引文双 selector 的「引文」一半）。
export function voiceHashOf(voice) {
  return createHash('sha256').update(String(voice ?? ''), 'utf8').digest('hex').slice(0, 12)
}

// 锚定邻句摘要截断长度：prefix/suffix 只做消歧提示，不存全文。
const ANCHOR_NEIGHBOR_CHARS = 24

export function parseScriptMd(text) {
  const sections = []
  let current = null
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)
  for (const line of lines) {
    if (line.startsWith('## ')) {
      current = { title: line.slice(3).trim(), rows: [] }
      sections.push(current)
      continue
    }
    if (current === null || !line.trim().startsWith('|')) continue
    const cells = line.trim().replace(/^\|+/, '').replace(/\|+$/, '').split('|').map(cell => cell.trim())
    if (cells.length < 3) continue
    if (cells[0] === '时间轴' || cells[0] === '拍') continue
    if (SEPARATOR.test(cells[0])) continue
    if (cells[0].startsWith('时间轴') || cells[0].startsWith('拍')) continue
    current.rows.push({
      voice: cells[1],
      visual: cells.length > 2 ? cells[2] : '',
      // 第四列「分镜」可选：AI 改稿带分镜列时捕获，三列口径保持空串（形状统一）
      storyboard: cells.length > 3 ? cells[3] : '',
    })
  }
  const rows = []
  let no = 1
  for (const section of sections) {
    section.rows = section.rows.map(row => {
      const item = { no: `R${String(no).padStart(2, '0')}`, section: section.title, voice: row.voice, visual: row.visual, storyboard: row.storyboard }
      no += 1
      rows.push(item)
      return item
    })
  }
  return { sections, rows }
}

// rows → 句块数组（阶段视图浮层的逐句数据单元）。
// - start：句号（1 起的正整数，对应 Rxx 序号）
// - storyboard：分镜列，resolveStoryboard(row) 由调用方给（本期逐字稿=脚本卡 design，产物稿=md 第四列）
// - exact/prefix/suffix：锚定三件套——句首 hash + 邻句口播摘要，抗稿子编辑、锚不上走引文回落
export function scriptBlocksFromRows(rows, resolveStoryboard = () => '') {
  const list = Array.isArray(rows) ? rows : []
  return list.map((row, index) => {
    const voice = String(row?.voice ?? '')
    const prev = index > 0 ? String(list[index - 1]?.voice ?? '') : ''
    const next = index < list.length - 1 ? String(list[index + 1]?.voice ?? '') : ''
    return {
      start: index + 1,
      rxx: String(row?.no ?? ''),
      section: String(row?.section ?? ''),
      voice,
      visual: String(row?.visual ?? ''),
      storyboard: String(resolveStoryboard(row, index) ?? ''),
      exact: voiceHashOf(voice),
      prefix: prev.trim().slice(0, ANCHOR_NEIGHBOR_CHARS),
      suffix: next.trim().slice(0, ANCHOR_NEIGHBOR_CHARS),
    }
  })
}

// md 全文直出句块（产物稿路径：host 读文件后走这里，一行一句口径与 parseScriptMd 相同）。
export function scriptBlocksFromMd(text, resolveStoryboard = () => '') {
  return scriptBlocksFromRows(parseScriptMd(text).rows, resolveStoryboard)
}
