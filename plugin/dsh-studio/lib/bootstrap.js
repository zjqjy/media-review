import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import {
  ConflictError, InputError, NotFoundError,
  canvasFileOf, defaultCanvas, episodeFileOf, saveJson, validateEpisode,
} from './episode.js'
import { parseScriptMd } from './script_md.js'

// promptTemplate 默认值与 requirements「数据契约」的示例一致。
export const DEFAULT_PROMPT_TEMPLATE = '给 R{no} 做画面设计…现有批注：{annotations}'
export const STAGE_KEYS = ['research', 'outline', 'script', 'voiceover', 'cards', 'storyboard', 'assets', 'compose', 'publish', 'review']

export function defaultStages() {
  // 逐字稿来自定稿 md（done），MVP 的脚本是当前工作面（active）。
  const stages = {}
  for (const key of STAGE_KEYS) stages[key] = key === 'script' ? 'done' : key === 'cards' ? 'active' : 'locked'
  return stages
}

export function buildEpisode({ title, mdPath, sha256, rows }) {
  return {
    version: 1,
    rev: 1,
    title,
    script: { mdPath, sha256, rows },
    cards: {},
    annotations: [],
    stages: defaultStages(),
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
  }
}

async function fileExists(file) {
  try {
    await stat(file)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

/** 初始化 .studio/：cwd 必须是已存在的目录；md 在 cwd 内记相对、cwd 外记绝对；title 缺省取 md 文件名。 */
async function initStudioCore({ workdir, mdPath, title, requireInside }) {
  if (typeof mdPath !== 'string' || mdPath.trim() === '') {
    throw new InputError('缺少 md 参数：请传逐字稿 md 路径')
  }
  if (typeof workdir !== 'string' || workdir.trim() === '') {
    throw new InputError('缺少项目目录 cwd')
  }
  const dir = workdir.trim()
  const dirStat = await stat(dir).catch(error => {
    if (error?.code === 'ENOENT') return null
    throw error
  })
  if (dirStat === null || !dirStat.isDirectory()) {
    throw new NotFoundError(`项目目录不存在：${dir}`)
  }
  const mdAbsolute = resolve(dir, mdPath.trim())
  const mdRelative = relative(dir, mdAbsolute).split(sep).join('/')
  const inside = mdRelative !== '' && !mdRelative.startsWith('..') && !isAbsolute(mdRelative)
  if (requireInside && !inside) {
    throw new InputError('md 必须是会话工作区内的相对路径')
  }
  const mdPathRecorded = inside ? mdRelative : mdAbsolute
  const episodeFile = episodeFileOf(dir)
  if (await fileExists(episodeFile)) {
    throw new ConflictError(`已初始化：${episodeFile} 已存在；如需重建请先删除 .studio 目录`)
  }
  let text
  try {
    text = await readFile(mdAbsolute, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') throw new NotFoundError(`逐字稿不存在：${mdPathRecorded}`)
    throw error
  }
  const { rows } = parseScriptMd(text)
  const finalTitle = typeof title === 'string' && title.trim() !== ''
    ? title.trim()
    : basename(mdAbsolute).replace(/\.md$/i, '')
  const episode = buildEpisode({
    title: finalTitle,
    mdPath: mdPathRecorded,
    sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
    rows,
  })
  const errors = validateEpisode(episode)
  if (errors.length > 0) throw new InputError(errors.join('\n'))
  await saveJson(episodeFile, episode)
  const canvasFile = canvasFileOf(dir)
  let canvas = defaultCanvas()
  if (await fileExists(canvasFile)) {
    // 布局是用户状态：episode 重建时已有 canvas 就原样保留，不覆盖。
    try {
      canvas = JSON.parse(await readFile(canvasFile, 'utf8'))
    } catch {
      canvas = defaultCanvas()
    }
  } else {
    await saveJson(canvasFile, canvas)
  }
  return { episode, canvas, mdPath: mdPathRecorded }
}

/** 工作台向导入口：md 允许 cwd 外绝对路径（如知识库逐字稿），title 可选。 */
export async function initStudio({ cwd, mdPath, title } = {}) {
  if (typeof cwd !== 'string' || cwd.trim() === '') {
    throw new InputError('缺少项目目录 cwd')
  }
  return initStudioCore({ workdir: cwd, mdPath, title, requireInside: false })
}

/** agent curl 兼容入口：md 限项目内相对路径，行为与旧版一致。 */
export async function bootstrapStudio(cwd, mdRelative) {
  return initStudioCore({ workdir: cwd, mdPath: mdRelative, title: undefined, requireInside: true })
}
