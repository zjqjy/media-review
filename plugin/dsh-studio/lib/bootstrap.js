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

/** 从逐字稿 md 初始化 .studio/：episode.json + canvas.json（仅当未初始化时允许）。 */
export async function bootstrapStudio(cwd, mdRelative) {
  if (typeof mdRelative !== 'string' || mdRelative.trim() === '') {
    throw new InputError('缺少 md 参数：请传逐字稿 md 相对路径（相对会话工作区 cwd）')
  }
  const mdAbsolute = resolve(cwd, mdRelative)
  const mdPath = relative(cwd, mdAbsolute).split(sep).join('/')
  if (mdPath === '' || mdPath.startsWith('..') || isAbsolute(mdPath)) {
    throw new InputError('md 必须是会话工作区内的相对路径')
  }
  const episodeFile = episodeFileOf(cwd)
  if (await fileExists(episodeFile)) {
    throw new ConflictError(`已初始化：${episodeFile} 已存在；如需重建请先删除 .studio 目录`)
  }
  let text
  try {
    text = await readFile(mdAbsolute, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') throw new NotFoundError(`逐字稿不存在：${mdPath}`)
    throw error
  }
  const { rows } = parseScriptMd(text)
  const episode = buildEpisode({
    title: basename(mdAbsolute).replace(/\.md$/i, ''),
    mdPath,
    sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
    rows,
  })
  const errors = validateEpisode(episode)
  if (errors.length > 0) throw new InputError(errors.join('\n'))
  await saveJson(episodeFile, episode)
  const canvasFile = canvasFileOf(cwd)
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
  return { episode, canvas, mdPath }
}
