// ── B12 画布镜头操作（新增/调序）数据层：纯函数零依赖，单测直接断言 ──
// 逐字稿行来自 md 导入（lib/script_md.js 按 md 行序分配 Rxx），episode.script.rows 持久化在
// .studio/episode.json；画布镜头卡（canvas 节点 id=rxx，kind='script_card'）、设计卡
// （episode.cards[Rxx]）、批注（W3C selector.start=句号；旧扁平 rxx 已在 loadEpisode 原位升级）
// 都按镜头编号关联。插入/上移/下移都是 rows 数组操作，操作可直接算出「旧 no → 新 no」的精确
// 映射，按映射一次性迁移 cards/annotations/画布卡——无指纹无歧义，批注/设计跟内容走。
//
// 口径说明：设计卡迁移用 remap（旧 Rxx→新 Rxx）；批注迁移用 startRemap（旧句号→新句号）——
// 现行 W3C 批注锚定的是句号（selector.start=rows 下标+1）不是 rxx 字段；remap 仍对旧扁平
// rxx 字段生效（防御性兜底，loadEpisode 后生产数据不再出现）。

const noOf = index => `R${String(index + 1).padStart(2, '0')}`

// 精确重排核心：placed = 位置操作后的行数组（对象身份即内容），统一按新下标重编 no，
// 同时产出旧→新的完整映射（unchanged 行是恒等项）。新插入行没有旧身份，不进映射。
function renumber(placed, oldRows) {
  const oldIndexOf = new Map(oldRows.map((row, index) => [row, index]))
  const rows = placed.map((row, index) => ({ ...row, no: noOf(index) }))
  const remap = new Map()
  const startRemap = new Map()
  for (const row of oldRows) {
    const newIndex = placed.indexOf(row)
    remap.set(row.no, noOf(newIndex))
    startRemap.set(oldIndexOf.get(row) + 1, newIndex + 1)
  }
  return { rows, remap, startRemap }
}

/**
 * 对逐字稿行执行一个镜头操作，返回 { rows, remap, startRemap }（insert 另带 createdNo）。
 * 边界走 { unchanged: true } / { error: '…' }（返回不 throw，便于单测与端点直转 4xx）。
 * @param {Array} rows 现有逐字稿行（[{no, section, voice, visual, storyboard?}]）
 * @param {{type:'insert-after', no:string, voice:string, visual?:string}|{type:'up'|'down', no:string}} op
 */
export function applyScriptOp(rows, op) {
  if (Array.isArray(rows) === false) return { error: 'rows 必须是数组' }
  if (op === null || typeof op !== 'object' || Array.isArray(op)) return { error: 'op 必须是对象' }
  const no = typeof op.no === 'string' ? op.no.trim() : ''
  if (no === '') return { error: '缺少 no：请传参照镜头编号（如 R05）' }
  const index = rows.findIndex(row => row?.no === no)
  if (index < 0) return { error: `镜头编号不存在：${no}` }
  if (op.type === 'insert-after') {
    const voice = typeof op.voice === 'string' ? op.voice.trim() : ''
    if (voice === '') return { error: '口播不能为空：插入镜头必须带口播文本' }
    const newRow = {
      no: '', // renumber 统一编号
      section: typeof rows[index].section === 'string' ? rows[index].section : '',
      voice,
      visual: typeof op.visual === 'string' ? op.visual.trim() : '',
      storyboard: '',
    }
    const placed = [...rows.slice(0, index + 1), newRow, ...rows.slice(index + 1)]
    const { rows: next, remap, startRemap } = renumber(placed, rows)
    return { rows: next, remap, startRemap, createdNo: noOf(index + 1) }
  }
  if (op.type === 'up') {
    if (index === 0) return { unchanged: true }
    const placed = [...rows]
    ;[placed[index - 1], placed[index]] = [placed[index], placed[index - 1]]
    return renumber(placed, rows)
  }
  if (op.type === 'down') {
    if (index === rows.length - 1) return { unchanged: true }
    const placed = [...rows]
    ;[placed[index], placed[index + 1]] = [placed[index + 1], placed[index]]
    return renumber(placed, rows)
  }
  return { error: `未知操作类型：${String(op.type)}` }
}

// 按精确映射迁移关联数据（不 mutate 入参，统一返回新对象）：
// - cards：键 Rxx 按 remap 换（映射本身无冲突；防御性兜底=后到覆盖先到）
// - annotations：
//   · W3C 本期逐字稿批注（target.artifactId===''）按 startRemap 换 selector.start（句号跟内容走）；
//     产物批注（artifactId 非空）锚定的是产物不是镜头，原样保留
//   · 旧扁平批注的 rxx 字段按 remap 换（loadEpisode 已原位升级，纯兜底口径）
export function migrateRemap(remap, { cards, annotations }, startRemap = null) {
  const nextCards = {}
  for (const [key, card] of Object.entries(cards ?? {})) {
    nextCards[remap instanceof Map && remap.has(key) ? remap.get(key) : key] = card
  }
  const nextAnnotations = (Array.isArray(annotations) ? annotations : []).map(item => {
    if (item === null || typeof item !== 'object') return item
    const next = { ...item }
    // 旧扁平形状：rxx 直换
    if (typeof next.rxx === 'string' && remap instanceof Map && remap.has(next.rxx)) {
      next.rxx = remap.get(next.rxx)
    }
    // W3C 形状：target/selector 逐层拷贝后换句号（仅限本期逐字稿批注）
    if (next.target !== null && typeof next.target === 'object') {
      const target = { ...next.target }
      if (target.artifactId === '' && target.selector !== null && typeof target.selector === 'object') {
        const selector = { ...target.selector }
        const start = selector.start
        if (Number.isSafeInteger(start) && startRemap instanceof Map && startRemap.has(start)) {
          selector.start = startRemap.get(start)
        }
        target.selector = selector
      }
      next.target = target
    }
    return next
  })
  return { cards: nextCards, annotations: nextAnnotations }
}
