// ── S17-B 工作流包绑定（项目级单包互斥，R0-1/R0-2/R0-7）──
// 绑定记录 = <项目>/.deepboard/pack.json（用户定名的中性命名空间，与媒体 .studio/ 平行）。
// R0-2：文件不存在 = 裸画布；解绑 = 删文件（绝不留半态）。
// R0-7：存量自动认领——首次打开无绑定文件且 .studio/episode.json 存在（媒体痕迹）→ 一次性写
// official:media 绑定（落盘显式文件为准；此后重启/换绑都不会被推断回去——不落文件的运行时
// 推断已否决，见 plan 难点 3）。
// 坏文件口径：绑定文件存在但解析不了 → 不自动改写、不自动认领（宁 bare 不冒进，覆盖用户文件
// 是大忌）；修复走显式端点（PUT 重新绑定 / DELETE 解绑）。
// 纯决策层（resolveBindingDecision）与 fs 层分离，node --test 可单测。
import { readFile, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { InputError, saveJson } from './episode.js'

export const BINDING_DIRNAME = '.deepboard'
export const BINDING_FILENAME = 'pack.json'
// R0-7 存量认领的目标包：官方媒体包（S17-E 包化后它升级为媒体工作流包，id 不变，向前兼容）
export const MEDIA_PACK_ID = 'official:media'

export function bindingFileOf(cwd) {
  return join(cwd, BINDING_DIRNAME, BINDING_FILENAME)
}

// 媒体痕迹指纹：.studio/episode.json 存在 = 媒体项目（R0-7 认领依据；只 stat 不读内容）
export function mediaTraceFileOf(cwd) {
  return join(cwd, '.studio', 'episode.json')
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

// 读绑定文件原文：不存在回 null；存在回字符串（可能是坏 JSON，解析交 parseBindingDoc）
export async function readBindingText(cwd) {
  try {
    return await readFile(bindingFileOf(cwd), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

export async function hasMediaTrace(cwd) {
  return fileExists(mediaTraceFileOf(cwd))
}

// 绑定文件内容 → { packId, boundAt } | null（坏 JSON/BOM 前剥后仍空/非对象/packId 非非空字符串
// 一律 null = 不可识别）。boundAt 缺省 ''（旧手写文件可能没有该字段，不因此拒认）。
export function parseBindingDoc(text) {
  if (typeof text !== 'string') return null
  const clean = text.replace(/^\uFEFF/, '').trim()
  if (clean === '') return null
  let doc
  try {
    doc = JSON.parse(clean)
  } catch {
    return null
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return null
  const packId = typeof doc.packId === 'string' ? doc.packId.trim() : ''
  if (packId === '') return null
  return { packId, boundAt: typeof doc.boundAt === 'string' ? doc.boundAt.trim() : '' }
}

// 绑定文档形状（v1）：{ version, packId, boundAt }——version 只作前向识别，校验层不消费
export function bindingDocOf(packId) {
  return { version: 1, packId, boundAt: new Date().toISOString() }
}

// ── 纯决策层：给定绑定原文与媒体痕迹，判定当前绑定态（fs 无关，单测主战场）──
// 返回：
//   { action: 'bound',   packId, source: 'file' }        文件声明生效
//   { action: 'bare',    packId: null, source: 'none' }  无文件无痕迹 = 裸画布
//   { action: 'bare',    packId: null, source: 'corrupt', corrupt: true } 文件在但坏（不自动改写）
//   { action: 'migrate', packId: MEDIA_PACK_ID, source: 'migrated' } 存量认领（调用方落盘）
export function resolveBindingDecision({ fileText = null, hasMediaTrace = false } = {}) {
  if (typeof fileText === 'string') {
    const doc = parseBindingDoc(fileText)
    if (doc !== null) return { action: 'bound', packId: doc.packId, source: 'file', corrupt: false }
    return { action: 'bare', packId: null, source: 'corrupt', corrupt: true }
  }
  if (hasMediaTrace === true) return { action: 'migrate', packId: MEDIA_PACK_ID, source: 'migrated', corrupt: false }
  return { action: 'bare', packId: null, source: 'none', corrupt: false }
}

// 写绑定（PUT 的落盘层）：{version:1, packId, boundAt} 原子写（saveJson tempfile+rename）。
// packId 必须非空字符串——合法性（包真实存在）由端点层对照清单校验，本层只管形状。
export async function writePackBinding(cwd, packId) {
  const id = typeof packId === 'string' ? packId.trim() : ''
  if (id === '') throw new InputError('packId 不能为空（要绑定的包 id，如 official:media）')
  const doc = bindingDocOf(id)
  const file = bindingFileOf(cwd)
  await saveJson(file, doc)
  return { packId: id, boundAt: doc.boundAt }
}

// 解绑 = 删绑定文件（R0-2：文件不存在 = 裸画布）。文件本来就不在回 false（幂等）。
export async function clearPackBinding(cwd) {
  try {
    await unlink(bindingFileOf(cwd))
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

// ── fs 编排层：GET 解析（含 R0-7 一次性认领落盘）──
// 返回端点层直用的形状：
//   { bound: true, packId, boundAt, source: 'file' | 'migrated' }
//   { bound: false, corrupt: false }   裸画布
//   { bound: false, corrupt: true }    绑定文件坏（修复走 PUT/DELETE 显式端点）
export async function resolvePackBinding(cwd) {
  const decision = resolveBindingDecision({ fileText: await readBindingText(cwd), hasMediaTrace: await hasMediaTrace(cwd) })
  if (decision.action === 'bound') {
    const doc = parseBindingDoc(await readBindingText(cwd))
    return { bound: true, packId: doc.packId, boundAt: doc.boundAt, source: decision.source, corrupt: false }
  }
  if (decision.action === 'migrate') {
    const written = await writePackBinding(cwd, decision.packId)
    return { bound: true, packId: written.packId, boundAt: written.boundAt, source: 'migrated', corrupt: false }
  }
  return { bound: false, corrupt: decision.corrupt === true }
}
