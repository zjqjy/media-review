// 逐字稿 md → rows 的只读解析，正则口径照抄 skill/media/workbench/scripts/工作台.py 的 parse_md。
const SEPARATOR = /^[-—: ]*$/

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
    current.rows.push({ voice: cells[1], visual: cells.length > 2 ? cells[2] : '' })
  }
  const rows = []
  let no = 1
  for (const section of sections) {
    section.rows = section.rows.map(row => {
      const item = { no: `R${String(no).padStart(2, '0')}`, section: section.title, voice: row.voice, visual: row.visual }
      no += 1
      rows.push(item)
      return item
    })
  }
  return { sections, rows }
}
