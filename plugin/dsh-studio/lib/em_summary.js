// ── S16-B EM 只读适配器：EM 项目账本聚合摘要（.em/state.md + .em/features/README.md）──
// 只读红线：本模块绝不写 .em；解析宽容（markdown 结构变化给空值不炸），供画布 EM 卡活取。
// 聚合优先（S24 报告定调）：一张项目卡 = 当前步骤 + 步骤索引 chips + 阻塞徽章 + 最近决策，
// 禁止全量铺卡——步骤卡只能按需下钻（client addEmStepCard），这里只出摘要。
// 纯 JS 零 JSX，node --test 可独立加载；错误沿用 lib/episode.js 的 InputError/NotFoundError 惯例。
import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { InputError, NotFoundError } from './episode.js'

// emCwd 不存在 / 无 .em/state.md → NotFoundError 子类（notFound:true 供 client/测试按属性识别，
// host 端 catch 按 instanceof NotFoundError → 404，与其它端点同一报错惯例）。
export class EmNotFoundError extends NotFoundError {
  constructor(message) {
    super(message)
    this.name = 'EmNotFoundError'
    this.notFound = true
  }
}

// emCwd 末段目录名（Windows/Unix 分隔符都容；尾部斜杠剥掉）——卡标题用。
export function emTitleOf(emCwd) {
  return String(emCwd ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
}

// state.md 宽容行解析（S16-B）：逐行扫描，段标题开段，只认三类内容、其余行忽略——
// - 当前步骤：`- **当前步骤**: ...` 行原文（Meta 段惯例；宽容处理为全文任意处首条命中）
// - 未勾选待办：`- [ ] ...`，只收「阻塞项 / 待办」段（标题含 阻塞 或 待办）；已勾选 `[x]` 不收
// - 最近决策：标题含「决策」的段（「最近关键决策」/「最近 3 条关键决策」两种命名都容）首条列表行
// 段缺失/行残缺 → 对应字段空值，绝不抛错。
export function parseStateMd(text) {
  const lines = String(text ?? '').split(/\r\n|\r|\n/)
  let section = ''
  let current = ''
  let decision = ''
  const blockers = []
  for (const rawLine of lines) {
    const line = rawLine.trim()
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    if (heading !== null) { section = heading[1]; continue }
    if (line === '') continue
    // 当前步骤行原文（含 `- **当前步骤**:` 前缀整行收，卡面按原文展示）
    if (current === '') {
      const stepLine = /^-\s*\*\*当前步骤\*\*\s*[:：]/.exec(line)
      if (stepLine !== null) { current = line; continue }
    }
    const checkbox = /^\s*-\s*\[( |x|X)\]\s*(.*)$/.exec(rawLine)
    if (isBlockerSection(section)) {
      if (checkbox !== null && (checkbox[1] === ' ') && checkbox[2].trim() !== '') blockers.push(checkbox[2].trim())
      continue
    }
    // 决策段：首条非 checkbox 列表行的原文
    if (decision === '' && isDecisionSection(section) && checkbox === null) {
      const item = /^\s*-\s+(.+)$/.exec(rawLine)
      if (item !== null) decision = rawLine.trim()
    }
  }
  return { current, blockers, decision }
}

function isBlockerSection(title) {
  return typeof title === 'string' && (title.includes('阻塞') || title.includes('待办'))
}

function isDecisionSection(title) {
  return typeof title === 'string' && title.includes('决策')
}

// features/README.md 表格行解析：`| S<N> | 名称 | 状态 | 目录 |` → [{id, name, status}]（按出现序）。
// 表头/分隔行（|---|）及其它表格行一律跳过（首列必须 S+数字）；行残缺给空字段，不炸。
export function parseFeaturesReadme(text) {
  const steps = []
  for (const rawLine of String(text ?? '').split(/\r\n|\r|\n/)) {
    const line = rawLine.trim()
    if (line.startsWith('|') === false || line.endsWith('|') === false) continue
    const cells = line.slice(1, -1).split('|').map(cell => cell.trim())
    if (cells.length < 3) continue
    if (/^S\d+$/.test(cells[0]) === false) continue
    steps.push({ id: cells[0], name: cells[1] ?? '', status: cells[2] ?? '' })
  }
  return steps
}

// 聚合摘要：{ title, current, steps, blockers, decision }。
// - emCwd 缺失/非绝对路径 → InputError（400）；目录不存在/无 .em/state.md → EmNotFoundError（404）
// - state.md 在而 features/README.md 缺 → steps=[]（索引缺失不炸）；各段缺失 → 对应空值
export async function readEmSummary(emCwd) {
  const dir = typeof emCwd === 'string' ? emCwd.trim() : ''
  if (dir === '') throw new InputError('缺少 emCwd 参数（EM 项目目录绝对路径）')
  if (isAbsolute(dir) === false) throw new InputError(`emCwd 必须是绝对路径：${dir}`)
  const info = await stat(dir).catch(error => {
    if (error?.code === 'ENOENT') throw new EmNotFoundError(`EM 项目目录不存在：${dir}`)
    throw error
  })
  if (info.isDirectory() === false) throw new InputError(`emCwd 不是目录：${dir}`)
  const stateText = await readFile(join(dir, '.em', 'state.md'), 'utf8').catch(error => {
    if (error?.code === 'ENOENT') throw new EmNotFoundError(`不是 EM 项目目录（缺 .em/state.md）：${dir}`)
    throw error
  })
  const parsed = parseStateMd(stateText)
  const readmeText = await readFile(join(dir, '.em', 'features', 'README.md'), 'utf8').catch(() => '')
  return {
    title: emTitleOf(dir),
    current: parsed.current,
    steps: parseFeaturesReadme(readmeText),
    blockers: parsed.blockers,
    decision: parsed.decision,
  }
}
