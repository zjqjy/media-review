import { createHash } from 'node:crypto'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  ConflictError, InputError, NotFoundError,
  canvasFileOf, defaultCanvas, episodeFileOf, saveJson, validateEpisode,
} from './episode.js'
import { parseScriptMd } from './script_md.js'
// ── S17-E 工作流声明随包：媒体包的阶段序/目录树/初始阶段态/模板全部来自声明源 ──
// 本文件只留**脚手架逻辑**（建目录、写 episode/canvas、md 解析落盘）；媒体文案与阶段规矩
// 住在 lib/workflow_packs.js（媒体包声明）。以下导出名保持不变，存量 import 无需改动。
import {
  ARTIFACTS_ROOT, DEFAULT_PROMPT_TEMPLATE, MEDIA_STAGE_ORDER, MEDIA_WORKFLOW_PACK, PROJECT_TREE,
  mediaDefaultStageStates, mediaEmptyProjectStageStates,
} from './workflow_packs.js'

export { ARTIFACTS_ROOT, DEFAULT_PROMPT_TEMPLATE, PROJECT_TREE }
// 阶段流水线顺序（=声明源 MEDIA_STAGE_ORDER 的别名，S17-E 前是本文件常量）
export const STAGE_KEYS = MEDIA_STAGE_ORDER

// 有稿项目初始阶段态：逐字稿 done、脚本 active、其余 locked（声明源 mediaDefaultStageStates）
export function defaultStages() {
  return { ...MEDIA_WORKFLOW_PACK.workbench.defaultStageStates }
}

export function buildEpisode({ title, mdPath, sha256, rows }) {
  return {
    version: 1,
    rev: 1,
    title,
    script: { mdPath, sha256, rows },
    cards: {},
    annotations: [],
    artifacts: [],
    conversations: [],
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

/** cwd 必须是已存在的目录。 */
export async function assertProjectDir(cwd) {
  if (typeof cwd !== 'string' || cwd.trim() === '') {
    throw new InputError('缺少项目目录 cwd')
  }
  const dir = cwd.trim()
  const dirStat = await stat(dir).catch(error => {
    if (error?.code === 'ENOENT') return null
    throw error
  })
  if (dirStat === null || !dirStat.isDirectory()) {
    throw new NotFoundError(`项目目录不存在：${dir}`)
  }
  return dir
}

/** 脚手架全树：已存在的目录/文件一律不覆盖。 */
async function ensureProjectTree(dir) {
  for (const rel of PROJECT_TREE) {
    try {
      await mkdir(join(dir, rel), { recursive: true })
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
    }
  }
}

function recordedPathOf(dir, mdPath, requireInside) {
  const mdAbsolute = resolve(dir, mdPath.trim())
  const mdRelative = relative(dir, mdAbsolute).split(sep).join('/')
  const inside = mdRelative !== '' && !mdRelative.startsWith('..') && !isAbsolute(mdRelative)
  if (requireInside && !inside) {
    throw new InputError('md 必须是会话工作区内的相对路径')
  }
  return { mdAbsolute, mdPathRecorded: inside ? mdRelative : mdAbsolute }
}

async function readScriptText(mdAbsolute, mdPathRecorded) {
  try {
    return await readFile(mdAbsolute, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') throw new NotFoundError(`逐字稿不存在：${mdPathRecorded}`)
    throw error
  }
}

/** 读并解析逐字稿：md 在 cwd 内记相对、cwd 外记绝对。 */
export async function resolveScriptFile({ cwd, mdPath, requireInside = false }) {
  if (typeof mdPath !== 'string' || mdPath.trim() === '') {
    throw new InputError('缺少 md 参数：请传逐字稿 md 路径')
  }
  const dir = await assertProjectDir(cwd)
  const { mdAbsolute, mdPathRecorded } = recordedPathOf(dir, mdPath, requireInside)
  const text = await readScriptText(mdAbsolute, mdPathRecorded)
  const { rows } = parseScriptMd(text)
  return { dir, mdPathRecorded, rows, sha256: createHash('sha256').update(text, 'utf8').digest('hex') }
}

async function initStudioCore({ workdir, mdPath, title, requireInside, mdOptional }) {
  const hasMd = typeof mdPath === 'string' && mdPath.trim() !== ''
  if (!hasMd && !mdOptional) {
    throw new InputError('缺少 md 参数：请传逐字稿 md 相对路径（相对会话工作区 cwd）')
  }
  const dir = await assertProjectDir(workdir)
  let script = { mdPath: '', sha256: '', rows: [] }
  let mdStem = ''
  let recorded = null
  if (hasMd) recorded = recordedPathOf(dir, mdPath, requireInside)
  const episodeFile = episodeFileOf(dir)
  if (await fileExists(episodeFile)) {
    throw new ConflictError(`已初始化：${episodeFile} 已存在；如需重建请先删除 .studio 目录`)
  }
  if (hasMd) {
    const text = await readScriptText(recorded.mdAbsolute, recorded.mdPathRecorded)
    script = {
      mdPath: recorded.mdPathRecorded,
      sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
      rows: parseScriptMd(text).rows,
    }
    mdStem = basename(recorded.mdAbsolute).replace(/\.md$/i, '')
  }
  const finalTitle = typeof title === 'string' && title.trim() !== ''
    ? title.trim()
    : hasMd ? mdStem : basename(dir)
  const episode = buildEpisode({ title: finalTitle, ...script })
  if (!hasMd) {
    // 没稿先自由用画布：从调研阶段开工，逐字稿可后补（声明源 mediaEmptyProjectStageStates）。
    episode.stages = mediaEmptyProjectStageStates()
  }
  const errors = validateEpisode(episode)
  if (errors.length > 0) throw new InputError(errors.join('\n'))
  await saveJson(episodeFile, episode)
  await ensureProjectTree(dir)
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
  return { episode, canvas, mdPath: script.mdPath }
}

// initStudio：向导入口，md 可缺省（空稿建项目）或为 cwd 外绝对路径；bootstrapStudio：agent 兼容，md 必填限项目内相对。
export async function initStudio({ cwd, mdPath, title } = {}) {
  return initStudioCore({ workdir: cwd, mdPath, title, requireInside: false, mdOptional: true })
}

export async function bootstrapStudio(cwd, mdRelative) {
  if (typeof mdRelative !== 'string' || mdRelative.trim() === '') {
    throw new InputError('缺少 md 参数：请传逐字稿 md 相对路径（相对会话工作区 cwd）')
  }
  return initStudioCore({ workdir: cwd, mdPath: mdRelative, title: undefined, requireInside: true, mdOptional: false })
}
