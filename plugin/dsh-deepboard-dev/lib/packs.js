// ── S16-D 能力包清单（host 端扫描层）：官方包（随插件内置）+ 本地目录包扫描 ──
// /deepboard-dev/api/packs 端点与 palette 面板的数据源。三层能力包生态（S24 ⑧.1 定调）：
// L1 官方包=随插件内置（本清单硬编码）；L2 本地目录包=项目 .canvas-packs/*/pack.json +
// 全局 ~/.dsh/canvas-packs/*/pack.json（每包一个目录，含 pack.json 清单 {name, description, skill?}）；
// L3 市场发现不在本期。扫描全程宽容：目录不存在/读不了/坏 json/空文件/非对象清单一律跳过不炸。
// 纯 JS 可单测（node --test）；node 端专用（client bundle 不可 import——vite 对 node:fs externalize）。
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

// L1 官方包：媒体包=本插件自身能力域（media skill 全家桶）；EM 包=EM 适配器能力（S16-B 只读卡种）。
// dir 为空串=内置无目录；id 前缀 official: 与本地包（project:/global:）永不冲突。
// S16-E 阶段推荐：recommendStages=该包建议使用的阶段 key（episode.stages 活跃阶段命中即 ⭐）——
// 媒体包推荐调研（对标/调研）与分镜（镜头设计）两阶段；EM 包无阶段语义，空数组=暂不推荐。
const OFFICIAL_PACKS = Object.freeze([
  { id: 'official:media', name: '媒体能力包', description: '自媒体全流程：剪辑/封面/发布/复盘/对标/生图/录屏卡（本插件自带）', recommendStages: ['research', 'cards'] },
  { id: 'official:em', name: 'EM 能力包', description: 'EM 项目账本只读映射：项目卡/步骤卡/画布感知落卡', recommendStages: [] },
])

// 全局包约定根：~/.dsh/canvas-packs（通用约定路径，展开在调用时做，模块加载不碰 home）。
const GLOBAL_PACKS_ROOT = join('.dsh', 'canvas-packs')

// pack.json 原文 → 包条目。宽容规则：BOM/首尾空白先剥；解析失败=坏包；解析出非对象（数组/数字等）=
// 坏包；name 缺失或非字符串回退目录名；description 非字符串丢弃；skill 非空字符串才带（S16-E 阶段
// 推荐的声明位，本期原样透传不消费）。返回 null = 跳过该包。
function packOfManifest(dir, source, text, dirName) {
  const clean = String(text ?? '').replace(/^\uFEFF/, '').trim()
  if (clean === '') return null
  let manifest
  try {
    manifest = JSON.parse(clean)
  } catch {
    return null
  }
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) return null
  // S16-E 阶段推荐声明：recommendStages 数组滤非字符串项+trim，空结果/非数组一律省略（与不设同义，
  // 推荐匹配侧 recommendedPacksOf 对缺字段宽容）。
  const stages = Array.isArray(manifest.recommendStages)
    ? manifest.recommendStages
      .filter(item => typeof item === 'string' && item.trim() !== '')
      .map(item => item.trim())
    : []
  return {
    id: `${source}:${dirName}`,
    name: typeof manifest.name === 'string' && manifest.name.trim() !== '' ? manifest.name.trim() : dirName,
    description: typeof manifest.description === 'string' ? manifest.description.trim() : '',
    source,
    dir,
    ...(typeof manifest.skill === 'string' && manifest.skill.trim() !== '' ? { skill: manifest.skill.trim() } : {}),
    ...(stages.length > 0 ? { recommendStages: stages } : {}),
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
