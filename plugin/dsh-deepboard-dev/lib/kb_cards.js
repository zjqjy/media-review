// ── S16-C kb 知识卡纯解析层：frontmatter 宽容解析 + origin 解析 + 感知落卡规划 ──
// 纯 JS 零 import：client bundle 直用（canvas.jsx 感知落卡取 planKbLandings/parseOrigin，
// KbCardNode 卡面取 parseOrigin）——所以本文件绝不能 import node:fs/node:path 等 node 内建模块
//（vite 对浏览器构建会把它们 externalize，运行时炸）；文件 IO 与 vault 发现（listKbCards/
// readKbCard/resolveKbVault）在 lib/kb_vault.js（node 端专用，client 不可 import）。
// 解析宽容对齐 kb 的 frontmatter.py / em_summary.js：读不懂的行跳过不炸，空值兜底。
// vault 只读红线：本层只有纯函数，不碰任何文件。

// kb 卡状态集与旧状态映射（镜像 kb config.py 的 CARD_STATES/DEFAULT_LEGACY_STATUS 口径；
// 「沉淀/成熟」等旧状态是人工整理过的长文，展示时按 kb 同款规则归一到新状态）。
export const KB_CARD_STATES = new Set(['候选', '生效中', '存疑', '历史'])
export const KB_LEGACY_STATUS = Object.freeze({
  沉淀: '生效中',
  成熟: '生效中',
  已反哺: '生效中',
  在学: '候选',
  快捕: '候选',
  待确认: '候选',
  已归档: '历史',
})

// vault 内的固定布局（kb config.py 同款默认值；实际目录以 vault/.kb/config.toml 为准）
export const KB_INBOX_DIR = '.kb/inbox' // 提议收件箱（状态=提议）
export const KB_CONFIG_FILE = '.kb/config.toml'
export const KB_DEFAULT_CARDS_DIR = '09_知识卡'
export const KB_DEFAULT_HISTORY_DIRS = Object.freeze(['08_快捕'])

// 感知落卡节奏：检查挂 2s 画布轮询链路但 30s 节流；刷新后重查的「最近窗口」（检查点存内存）。
export const KB_CHECK_INTERVAL_MS = 30000
export const KB_RESCAN_WINDOW_MS = 30 * 60 * 1000
// 单卡正文截断（/deepboard-dev/api/kb/card 返回的 body 上限；列表端点不带正文）
export const KB_CARD_BODY_LIMIT = 1200
// 最近卡列表单次返回上限（防 vault 异常时一次吐几千张卡刷屏）
export const KB_RECENT_LIMIT = 200

// emCwd 末段目录名（Windows/Unix 分隔符都容；尾部斜杠剥掉）——与 lib/em_summary.js emTitleOf
// 同口径。client 侧匹配 origin.project 用（nodes.jsx 就地一份，这里导出给纯函数复用）。
export function lastSegmentOf(value) {
  return String(value ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
}

// 行内注释剥离（引号感知）：`status: 候选  # 备注` → `候选`。引号内的 # 不算注释。
function stripInlineComment(value) {
  let quote = null
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    if (quote !== null) {
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '#' && (i === 0 || value[i - 1] === ' ' || value[i - 1] === '\t')) {
      return value.slice(0, i).trimEnd()
    }
  }
  return value
}

// 成对引号剥离：`"候选"` → `候选`（非成对或无引号原样返回）
function unquote(value) {
  const text = String(value).trim()
  if (text.length >= 2) {
    const head = text[0]
    if ((head === '"' || head === "'") && text[text.length - 1] === head) return text.slice(1, -1)
  }
  return text
}

// ── frontmatter 宽容解析：--- 块的 key: value 行（最小化，不追求完整 YAML）──
// 支持：行内注释、成对引号值、跳过块列表行（`- x`）与读不懂的行；值统一按字符串返回
//（本层只消费 title/status/origin 等展示字段，不做数字/布尔转换）。无前言块 → meta={} body=原文。
const FRONT_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|\Z)/

export function parseFrontmatterText(rawText) {
  const text = String(rawText ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const match = FRONT_RE.exec(text)
  if (match === null) return { meta: {}, body: text }
  const meta = {}
  for (const rawLine of match[1].split('\n')) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    if (line.startsWith('- ')) continue // 块列表续行：本层没有「待挂键」语义，直接跳过
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    if (key === '' || /\s/.test(key)) continue
    meta[key] = unquote(stripInlineComment(line.slice(idx + 1).trim()))
  }
  return { meta, body: text.slice(match[0].length) }
}

// 正文一级标题提取（kb card.py 的 TITLE_RE 同款）；无标题回退文件名主干
export function titleOfBody(body, stem = '') {
  const match = /^#[ \t]+(.+?)[ \t]*$/m.exec(String(body ?? ''))
  return match !== null ? match[1].trim() : String(stem ?? '')
}

// 卡状态归一：收件箱文件一律「提议」；frontmatter status 在新状态集 → 原样；旧状态 → 映射；
// 认不出（缺写/乱写/是提议却躺在别处）→ 「候选」（kb card.py canonical_status 同口径）。
export function canonicalStatusOf(rawStatus, { inbox = false } = {}) {
  if (inbox === true) return '提议'
  const raw = String(rawStatus ?? '').trim()
  if (KB_CARD_STATES.has(raw)) return raw
  const mapped = KB_LEGACY_STATUS[raw]
  return mapped !== undefined ? mapped : '候选'
}

// ── origin 解析：把 origin 字段的各种形态解析成 { project, step, raw } ──
// kb 卡里的 origin 是一层小字典，落盘常见两种写法（frontmatter.py render 的内联字典）：
//   origin: {project: media-review, step: S10}   ← 经 parseFrontmatterText 后是原样字符串
//   origin: project=media-review,step=S10        ← 手写的 k=v 风格
// 也宽容接受：已是对象（上游自己解过）、整串带 "origin=" 前缀、引号包值、多余键（原样忽略）。
// project/step 认不出给空串，绝不抛错。
export function parseOrigin(value) {
  const out = { project: '', step: '', raw: '' }
  if (value === null || value === undefined) return out
  if (typeof value === 'object') {
    out.project = unquote(value.project ?? '')
    out.step = unquote(value.step ?? '')
    return out
  }
  let text = String(value).trim()
  if (text === '') return out
  out.raw = text
  text = text.replace(/^\{/, '').replace(/\}$/, '').trim()
  text = text.replace(/^origin\s*[:=]\s*/i, '') // 整串 "origin=project=…" 形态剥前缀
  for (const token of text.split(/[,;，；]/)) {
    const pair = /^\s*([^:=]+)\s*[:=]\s*(.*)$/.exec(token)
    if (pair === null) continue
    const key = pair[1].trim().toLowerCase()
    const val = unquote(pair[2])
    if (key === 'project' && out.project === '') out.project = val
    if (key === 'step' && out.step === '') out.step = val
  }
  return out
}

// ── vault/.kb/config.toml 最小解析：只认 cards_dir（字符串）与 history_dirs（字符串数组）──
// 目录值校验沿用 kb config.py _norm_dir 的红线（vault 内相对目录、不以点开头、无 .. 段、
// 拒绝绝对路径/盘符），不合法的值丢弃回默认——宽容读，不炸。
function normDirValue(value) {
  const raw = unquote(value).trim()
  if (/^[A-Za-z]:/.test(raw) || raw.startsWith('/') || raw.startsWith('\\')) return null // 绝对路径丢弃
  const text = raw.replace(/\\+/g, '/').replace(/^\/+|\/+$/g, '')
  if (text === '' || text.startsWith('.')) return null
  const parts = text.split('/')
  if (parts.some(part => part === '' || part === '..')) return null
  return parts.join('/')
}

export function parseKbConfigText(rawText) {
  const config = { cardsDir: KB_DEFAULT_CARDS_DIR, historyDirs: [...KB_DEFAULT_HISTORY_DIRS] }
  const seenDirs = new Set()
  let sawHistoryKey = false
  for (const rawLine of String(rawText ?? '').split(/\r\n|\r|\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const pair = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line)
    if (pair === null) continue
    const key = pair[1]
    const value = pair[2].trim()
    if (key === 'cards_dir') {
      const dir = normDirValue(value)
      if (dir !== null) config.cardsDir = dir
    } else if (key === 'history_dirs') {
      const inner = value.replace(/^\[/, '').replace(/\]$/, '').trim()
      if (inner === '' && value.startsWith('[') === false) continue // 读不懂的形态不碰默认值
      const dirs = inner === '' ? [] : inner.split(',').map(item => normDirValue(item)).filter(item => item !== null)
      sawHistoryKey = true
      for (const dir of dirs) seenDirs.add(dir)
    }
  }
  if (sawHistoryKey === true) config.historyDirs = [...seenDirs]
  return config
}

// ── 感知落卡规划（纯函数）：新卡 + origin.project 命中画布 em_project 卡才落 ──
// 返回 [{ card, vault, projectId, stepId }]：projectId=命中的 em_project 节点 id（落位锚点），
// stepId=origin.step 命中的同项目 em_step 节点 id（回链目标；没命中为 null → 连项目卡）。
// 无 origin / project 不命中 / 同 file 已落过卡（幂等）的卡都不进结果——调用方（canvas.jsx）
// 只管照单落卡，噪音过滤全部收口在这里。
export function planKbLandings({ cards, vault = '', nodes = [] } = {}) {
  const list = Array.isArray(cards) ? cards.filter(card => card !== null && typeof card === 'object') : []
  const rfNodes = Array.isArray(nodes) ? nodes : []
  const vaultKey = String(vault ?? '')
  const emProjects = rfNodes.filter(node =>
    node?.type === 'em_project' && typeof node.data?.emCwd === 'string' && node.data.emCwd !== '')
  if (emProjects.length === 0) return []
  const landedFiles = new Set(rfNodes
    .filter(node => node?.type === 'kb_card' && typeof node.data?.file === 'string')
    .filter(node => vaultKey === '' || node.data.vault === vaultKey)
    .map(node => String(node.data.file).replace(/\\/g, '/')))
  const emSteps = rfNodes.filter(node =>
    node?.type === 'em_step' && typeof node.data?.stepId === 'string' && node.data.stepId !== '')
  const landings = []
  const seenFiles = new Set()
  for (const card of list) {
    const fileKey = String(card?.file ?? '').replace(/\\/g, '/')
    if (fileKey === '' || seenFiles.has(fileKey)) continue
    seenFiles.add(fileKey)
    const origin = parseOrigin(card.origin)
    if (origin.project === '') continue // 无 origin 命中的新卡不自动落（防噪音，本期口径）
    if (landedFiles.has(fileKey)) continue // 幂等：同 file 已有卡则跳过
    const source = emProjects.find(node => lastSegmentOf(node.data.emCwd) === origin.project)
    if (source === undefined) continue // origin 不命中画布任何 em_project 卡 → 不落
    const stepNode = origin.step === ''
      ? undefined
      : emSteps.find(node => node.data.stepId === origin.step
        && lastSegmentOf(node.data?.emCwd ?? '') === origin.project)
    landings.push({ card, vault: vaultKey, projectId: source.id, stepId: stepNode === undefined ? null : stepNode.id })
  }
  return landings
}
