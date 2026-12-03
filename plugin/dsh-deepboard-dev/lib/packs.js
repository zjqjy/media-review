// ── S16-D 能力包清单（host 端扫描层）→ S17-A 工作流包 manifest v2 声明包加载器 ──
// /deepboard-dev/api/packs 端点与 palette 面板的数据源。三层能力包生态（S24 ⑧.1 定调）：
// L1 官方包=随插件内置（声明源=lib/workflow_packs.js，本文件只做形状适配）；
// L2 本地目录包=项目 .canvas-packs/*/pack.json + 全局 ~/.dsh/canvas-packs/*/pack.json
//（每包一个目录，pack.json 清单见 docs/PACK-MANIFEST.zh.md：v1 {name, description, skill?,
// recommendStages?} 仍合法；v2 加四件套 stages/elements/capabilities/playbook + theme + brand，
// 校验在 lib/pack_manifest.js）；
// L3 市场发现不在本期。扫描全程宽容：目录不存在/读不了/坏 json/空文件/非对象清单一律跳过不炸。
// 纯 JS 可单测（node --test）；node 端专用（client bundle 不可 import——vite 对 node:fs externalize）。
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
// S17-A manifest v2 四件套校验（纯层）：stages/elements/capabilities/playbook/theme
import { validatePackManifest } from './pack_manifest.js'
// S17-E L1 官方包声明（唯一声明源）：工作流包=阶段/元素/能力/剧本/品牌 的声明数据
import { WORKFLOW_PACKS } from './workflow_packs.js'

// L1 官方包：声明源在 lib/workflow_packs.js（S17-E 起媒体/EM 的文案与四件套不再散落本文件），
// 这里只把声明整理成清单条目形状（加 source/dir 两个扫描层字段，保持与 L2 包同构）。
// dir 为空串=内置无目录；id 前缀 official: 与本地包（project:/global:）永不冲突。
// R0-5：声明=开新建入口，卡种注册表仍全量加载。
const OFFICIAL_PACKS = Object.freeze(WORKFLOW_PACKS.map(pack => ({
  ...pack,
  source: 'official',
  dir: '',
})))

// 全局包约定根：~/.dsh/canvas-packs（通用约定路径，展开在调用时做，模块加载不碰 home）。
const GLOBAL_PACKS_ROOT = join('.dsh', 'canvas-packs')

// pack.json 原文 → 包条目。宽容规则：BOM/首尾空白先剥；解析失败=坏包；解析出非对象（数组/数字等）=
// 坏包；字段级校验与四件套（stages/elements/capabilities/playbook，S17-A manifest v2）收进
// lib/pack_manifest.js 的 validatePackManifest——坏项逐条丢弃、非致命问题以 warnings 随包带出
// （S17-B 绑定 UI 诊断用），name 缺失或非字符串回退目录名。返回 null = 跳过该包。
function packOfManifest(dir, source, text, dirName) {
  const clean = String(text ?? '').replace(/^\uFEFF/, '').trim()
  if (clean === '') return null
  let manifest
  try {
    manifest = JSON.parse(clean)
  } catch {
    return null
  }
  const { pack, errors } = validatePackManifest(manifest, { dirName })
  if (pack === null) return null
  return {
    id: `${source}:${dirName}`,
    ...pack,
    source,
    dir,
    ...(errors.length > 0 ? { warnings: errors } : {}),
  }
}

// 扫一个包根目录下的 */pack.json。root 不存在/读不了 → 空数组（=没这类包，不是错误）；
// 非目录项与点开头隐藏目录跳过；包按 id 排序保证输出稳定。
async function scanPackRoot(root, source) {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const out = []
  for (const entry of entries) {
    if (entry.isDirectory() === false) continue
    if (entry.name.startsWith('.')) continue
    const dir = join(root, entry.name)
    const text = await readFile(join(dir, 'pack.json'), 'utf8').catch(() => null)
    if (text === null) continue
    const pack = packOfManifest(dir, source, text, entry.name)
    if (pack !== null) out.push(pack)
  }
  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return out
}

// 能力包全量清单：官方恒在 → 项目级（<projectCwd>/.canvas-packs）→ 全局级（~/.dsh/canvas-packs）。
// projectCwd 宽容：缺失/相对路径/目录不存在 → 项目级静默缺省（端点不 400——扫描层自容错）。
// globalRoot 仅测试接缝：缺省按 home 展开（生产路径不经过此参数）。
export async function listPacks({ projectCwd = '', globalRoot = '' } = {}) {
  const packs = OFFICIAL_PACKS.map(pack => ({ ...pack, source: 'official', dir: '' }))
  const wantedProject = typeof projectCwd === 'string' ? projectCwd.trim() : ''
  if (wantedProject !== '' && isAbsolute(wantedProject)) {
    packs.push(...await scanPackRoot(join(wantedProject, '.canvas-packs'), 'project'))
  }
  const wantedGlobal = typeof globalRoot === 'string' && globalRoot.trim() !== ''
    ? globalRoot.trim()
    : join(homedir(), GLOBAL_PACKS_ROOT)
  packs.push(...await scanPackRoot(wantedGlobal, 'global'))
  return packs
}
