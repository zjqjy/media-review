// ── S16-C kb 知识卡只读适配器（host 端文件 IO）：vault 发现 + 最近卡列表 + 单卡读取 ──
// node 端专用（import node:fs/node:os/node:path + episode.js 错误惯例）；client bundle 只取
// lib/kb_cards.js 纯解析层，本文件不可被 client import。vault 只读红线：本模块绝不写 vault。
// vault 发现（对齐 kb config.py find_vault 的可用子集）：URL 参数 > KB_VAULT 环境变量 >
// 用户配置（KB_CONFIG 可指位，缺省 ~/.kb/config.toml 的 vault = "…" 键）；全都没有 →
// KbNotConfiguredError（400「kb 未配置」，端点报错不炸）。单卡 file 围栏：realpath 后必须
// 落在 vault 内，防路径穿越。
import { readdir, readFile, stat, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { InputError, NotFoundError } from './episode.js'
import {
  KB_CARD_BODY_LIMIT, KB_CONFIG_FILE, KB_DEFAULT_CARDS_DIR, KB_DEFAULT_HISTORY_DIRS,
  KB_INBOX_DIR, KB_RECENT_LIMIT, canonicalStatusOf, parseFrontmatterText, parseKbConfigText,
  titleOfBody,
} from './kb_cards.js'
// 收件箱相对路径前缀：'.kb/inbox/'——file 落在收件箱里就按「提议」展示（kb store.status_of 同口径）
const KB_INBOX_PREFIX = `${KB_INBOX_DIR}/`

// kb 未配置（vault 三路发现全空）→ 400；client 感知轮询按此静默跳过。
export class KbNotConfiguredError extends InputError {
  constructor(message) {
    super(message)
    this.name = 'KbNotConfiguredError'
  }
}

// vault 侧资源不存在 → 404（notFound:true 供 client/测试按属性识别，与 EmNotFoundError 同惯例）。
export class KbNotFoundError extends NotFoundError {
  constructor(message) {
    super(message)
    this.name = 'KbNotFoundError'
    this.notFound = true
  }
}

// 目录校验：ENOENT → NotFoundError（404），非目录 → InputError（400），与 em_summary 同惯例。
async function statDirOf(dir, label) {
  const info = await stat(dir).catch(error => {
    if (error?.code === 'ENOENT') throw new KbNotFoundError(`${label} 目录不存在：${dir}`)
    throw error
  })
  if (info.isDirectory() === false) throw new InputError(`${label} 不是目录：${dir}`)
  return dir
}

// 用户配置里的 vault = "…" 键（最小 toml 行解析；kb config.py 同款键名）
function vaultOfUserConfig(text) {
  for (const rawLine of String(text ?? '').split(/\r\n|\r|\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const pair = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line)
    if (pair === null || pair[1] !== 'vault') continue
    const value = pair[2].trim()
    const quoted = /^"(.*)"$/.exec(value) ?? /^'(.*)'$/.exec(value)
    return quoted !== null ? quoted[1] : value
  }
  return ''
}

// vault 根路径发现：显式参数 > KB_VAULT 环境变量 > 用户配置；返回已校验存在的绝对路径。
export async function resolveKbVault(explicit = '') {
  const wanted = typeof explicit === 'string' ? explicit.trim() : ''
  if (wanted !== '') {
    if (isAbsolute(wanted) === false) throw new InputError(`vault 必须是绝对路径：${wanted}`)
    return statDirOf(wanted, 'vault')
  }
  const envVault = (process.env.KB_VAULT ?? '').trim()
  if (envVault !== '') return statDirOf(envVault, 'KB_VAULT')
  const configPath = (process.env.KB_CONFIG ?? '').trim() || join(homedir(), '.kb', 'config.toml')
  const text = await readFile(configPath, 'utf8').catch(error => {
    if (error?.code === 'ENOENT') return null
    throw error
  })
  if (text !== null) {
    const vault = vaultOfUserConfig(text).trim()
    if (vault !== '') {
      const expanded = vault.startsWith('~') ? join(homedir(), vault.slice(1)) : vault
      if (isAbsolute(expanded) === false) throw new InputError(`用户配置里的 vault 必须是绝对路径：${configPath}`)
      return statDirOf(expanded, '用户配置 vault')
    }
  }
  throw new KbNotConfiguredError('kb 未配置：设置 KB_VAULT 环境变量，或在 ~/.kb/config.toml 写 vault = "…"（KB_CONFIG 可指位），或在请求里传 vault 参数')
}

// vault/.kb/config.toml → { cardsDir, historyDirs }；配置缺失/读不懂 → kb 默认值（宽容不炸）。
async function readKbConfig(vaultRoot) {
  const text = await readFile(join(vaultRoot, KB_CONFIG_FILE), 'utf8').catch(error => {
    if (error?.code === 'ENOENT') return null
    throw error
  })
  if (text === null) return { cardsDir: KB_DEFAULT_CARDS_DIR, historyDirs: [...KB_DEFAULT_HISTORY_DIRS] }
  return parseKbConfigText(text)
}

// 目录下的 markdown 卡文件（递归可选；隐藏目录/隐藏文件跳过——.kb、.obsidian 一类不进列表）。
async function mdFilesUnder(rootDir, recursive) {
  const entries = await readdir(rootDir, { withFileTypes: true, recursive: recursive === true })
  const out = []
  for (const entry of entries) {
    if (entry.isFile() === false) continue
    if (/\.(md|markdown)$/i.test(entry.name) === false) continue
    const parent = typeof entry.parentPath === 'string' ? entry.parentPath : entry.path
    const rel = relative(rootDir, join(parent, entry.name))
    if (rel.split(sep).some(part => part.startsWith('.'))) continue
    out.push(join(parent, entry.name))
  }
  return out
}

// ── 最近修改卡列表：[{ file, title, status, origin, mtime }]（mtime 升序，KB_RECENT_LIMIT 截断）──
// 扫描布局（只读）：提议收件箱 .kb/inbox（不递归，kb store.pending 同口径）+ 卡片目录 +
// 冻结区（cards_dir/history_dirs 递归，目录取 vault/.kb/config.toml，缺省 09_知识卡/08_快捕）。
// since>0 时只回 mtime > since 的卡（画布感知轮询的增量检查点）。解析宽容：坏文件跳过不炸。
export async function listKbCards(vaultRoot, { since = 0 } = {}) {
  const root = typeof vaultRoot === 'string' ? vaultRoot.trim() : ''
  if (root === '') throw new InputError('缺少 vault 参数（kb vault 根目录绝对路径）')
  if (isAbsolute(root) === false) throw new InputError(`vault 必须是绝对路径：${root}`)
  await statDirOf(root, 'vault')
  const config = await readKbConfig(root)
  const sinceMs = Number.isFinite(since) && since > 0 ? since : 0
  const sources = [
    { dir: join(root, '.kb', 'inbox'), recursive: false, inbox: true },
    { dir: join(root, config.cardsDir), recursive: true, inbox: false },
    ...config.historyDirs.map(name => ({ dir: join(root, name), recursive: true, inbox: false })),
  ]
  const cards = []
  for (const source of sources) {
    const info = await stat(source.dir).catch(() => null)
    if (info === null || info.isDirectory() === false) continue // 目录没建过=没这类卡，跳过
    let files = []
    try {
      files = await mdFilesUnder(source.dir, source.recursive)
    } catch { /* 目录读不了（权限等）：跳过不炸 */ }
    for (const file of files) {
      const mtimeMs = await stat(file).then(info => info.mtimeMs).catch(() => 0)
      if (mtimeMs === 0) continue
      if (sinceMs > 0 && mtimeMs <= sinceMs) continue
      const text = await readFile(file, 'utf8').catch(() => null)
      if (text === null) continue
      const { meta, body } = parseFrontmatterText(text)
      const rel = relative(root, file).split(sep).join('/')
      cards.push({
        file: rel,
        title: titleOfBody(body, basename(file).replace(/\.(md|markdown)$/i, '')),
        status: canonicalStatusOf(meta.status, { inbox: source.inbox }),
        origin: meta.origin ?? '',
        mtime: Math.round(mtimeMs),
      })
    }
  }
  cards.sort((a, b) => a.mtime - b.mtime)
  return cards.length > KB_RECENT_LIMIT ? cards.slice(cards.length - KB_RECENT_LIMIT) : cards
}

// ── 单卡读取：{ file, title, status, origin, kind, domain, body(截断), mtime } ──
// file 围栏（防穿越）：只收 vault 内相对路径（禁绝对路径与 .. 段），realpath 后必须落在
// realpath(vault) 内——符号链接跳出 vault 的路也一并堵死。
export async function readKbCard(vaultRoot, file) {
  const root = typeof vaultRoot === 'string' ? vaultRoot.trim() : ''
  if (root === '') throw new InputError('缺少 vault 参数（kb vault 根目录绝对路径）')
  if (isAbsolute(root) === false) throw new InputError(`vault 必须是绝对路径：${root}`)
  const wanted = typeof file === 'string' ? file.trim() : ''
  if (wanted === '') throw new InputError('缺少 file 参数（卡文件的 vault 相对路径）')
  const posix = wanted.replace(/\\/g, '/')
  if (isAbsolute(wanted) || posix.startsWith('/') || /^[A-Za-z]:/.test(posix)) {
    throw new InputError(`file 必须是 vault 内相对路径：${wanted}`)
  }
  if (posix.split('/').some(part => part === '' || part === '.' || part === '..')) {
    throw new InputError(`file 路径越界：${wanted}`)
  }
  if (/\.(md|markdown)$/i.test(posix) === false) throw new InputError(`不是 markdown 卡文件：${wanted}`)
  const rootReal = await realpath(root).catch(error => {
    if (error?.code === 'ENOENT') throw new KbNotFoundError(`vault 目录不存在：${root}`)
    throw error
  })
  const abs = resolve(root, posix)
  const fileReal = await realpath(abs).catch(error => {
    if (error?.code === 'ENOENT') throw new KbNotFoundError(`卡文件不存在：${posix}`)
    throw error
  })
  const relReal = relative(rootReal, fileReal)
  if (relReal === '' || relReal.startsWith('..') || isAbsolute(relReal)) {
    throw new InputError(`file 路径越界：必须落在 vault 内：${wanted}`)
  }
  const info = await stat(fileReal)
  if (info.isFile() === false) throw new InputError(`不是文件：${posix}`)
  const text = await readFile(fileReal, 'utf8')
  const { meta, body } = parseFrontmatterText(text)
  const rel = relReal.split(sep).join('/')
  let cardBody = body.trim()
  if (cardBody.length > KB_CARD_BODY_LIMIT) cardBody = `${cardBody.slice(0, KB_CARD_BODY_LIMIT)}…`
  return {
    file: rel,
    title: titleOfBody(body, basename(fileReal).replace(/\.(md|markdown)$/i, '')),
    status: canonicalStatusOf(meta.status, { inbox: rel.startsWith(KB_INBOX_PREFIX) }),
    origin: meta.origin ?? '',
    kind: meta.kind ?? '',
    domain: meta.domain ?? '',
    body: cardBody,
    mtime: Math.round(info.mtimeMs),
  }
}
