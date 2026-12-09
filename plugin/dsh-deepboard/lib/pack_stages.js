// ── S17-C 阶段/元素随包渲染（纯层，node --test 可测，client bundle 可 import）──
// 侧栏阶段模型 + 工具条入口过滤的数据决策。R0-5「入口过滤不拖注册」：卡种注册表全量加载，
// 新建入口按绑定包 elements 过滤；R0-4「换绑只动三件事」：本模块只产出侧栏阶段显示与入口
// 开关，永不触碰画布数据。
import { brandOf } from './workflow_packs.js'
import { MEDIA_PACK_ID } from './pack_manifest.js'

// ── S17-E 侧栏品牌随包（R0-4）：绑包=包品牌、未绑=裸画布中性品牌 ──
// 纯转出：规则在 lib/workflow_packs.js brandOf（L1 声明兜底 + L2 包 brand 字段同一函数处理）。
export function brandModelOf(binding = null, packs = []) {
  return brandOf(binding, Array.isArray(packs) && packs.length > 0 ? packs : null)
}

// 包自管阶段初始态：声明序第一个 active、其余 locked（对齐 initStudio 无稿建账口径）。
export function initialStageStatesOf(declaredStages) {
  const rows = Array.isArray(declaredStages) ? declaredStages : []
  const states = {}
  let first = true
  for (const stage of rows) {
    const key = typeof stage === 'string' ? stage : stage?.key
    if (typeof key !== 'string' || key === '' || key in states) continue
    states[key] = first === true ? 'active' : 'locked'
    first = false
  }
  return states
}

// 包阶段推进（与 /api/stages/advance 媒体语义同款）：当前 active→done（或 skip→skipped），
// 声明序下一阶段→active；最后阶段推进/跳过后无 next（全终态）。无 active 可推 → 抛错由端点转 400。
// 返回新 states 对象（不改动传参）；declaredKeys 决定推进顺序（声明序=流水线序）。
export function advanceStageStates(states, declaredKeys, mode = 'advance') {
  const current = states !== null && typeof states === 'object' && Array.isArray(states) === false ? states : {}
  const keys = (Array.isArray(declaredKeys) ? declaredKeys : []).filter(key => typeof key === 'string' && key !== '')
  const activeKey = keys.find(key => current[key] === 'active')
  if (activeKey === undefined) throw new Error('没有活跃阶段：无可推进（全部完成或尚未开始）')
  const next = { ...current }
  next[activeKey] = mode === 'skip' ? 'skipped' : 'done'
  const index = keys.indexOf(activeKey)
  const nextKey = keys[index + 1]
  if (nextKey !== undefined) next[nextKey] = 'active'
  return next
}

// ── 侧栏阶段模型（Sidebar 渲染的唯一数据源）──
// 返回 { source, stages: [{key,label,state}], packId?, pending? }：
//   source='none'    未绑定 / 绑定包未声明 stages → 侧栏隐藏阶段列表（R0-6 裸画布）
//   source='episode' 绑定媒体包且有 episode → 状态读 episode.stages（现状，绑媒体=现状锚）
//   source='pack'    包自管阶段态（.deepboard/stages.json）；pending=态还在取（先全 locked 渲染不闪藏）
export function stagesModelOf({ binding = null, packs = [], episode = null, packStageState = null } = {}) {
  if (binding === null || typeof binding !== 'object' || binding.bound !== true) {
    return { source: 'none', stages: [] }
  }
  const pack = (Array.isArray(packs) ? packs : []).find(item => item !== null && typeof item === 'object' && item?.id === binding.packId)
  const declared = Array.isArray(pack?.stages) ? pack.stages : []
  if (declared.length === 0) return { source: 'none', stages: [] }
  const declaredKeys = declared
    .map(stage => (typeof stage === 'string' ? stage : stage?.key))
    .filter(key => typeof key === 'string' && key !== '')
  // 媒体包且有 episode：阶段态以 episode.stages 为准（现状不动）；媒体裸目录（无 episode）落到包自管
  if (pack.id === MEDIA_PACK_ID && episode !== null && episode.stages !== null && typeof episode.stages === 'object') {
    return {
      source: 'episode',
      packId: pack.id,
      stages: declaredKeys.map(key => ({ key, label: labelOfStage(declared, key), state: episode.stages[key] ?? 'locked' })),
    }
  }
  if (packStageState !== null && typeof packStageState === 'object'
    && packStageState.source === 'pack' && packStageState.packId === pack.id
    && packStageState.stages !== null && typeof packStageState.stages === 'object') {
    return {
      source: 'pack',
      packId: pack.id,
      stages: declaredKeys.map(key => ({ key, label: labelOfStage(declared, key), state: packStageState.stages[key] ?? 'locked' })),
    }
  }
  return {
    source: 'pack',
    packId: pack.id,
    pending: true,
    stages: declaredKeys.map(key => ({ key, label: labelOfStage(declared, key), state: 'locked' })),
  }
}

function labelOfStage(declared, key) {
  const row = declared.find(stage => (typeof stage === 'string' ? stage : stage?.key) === key)
  const label = typeof row === 'string' ? row : row?.label
  return typeof label === 'string' && label.trim() !== '' ? label.trim() : key
}

// ── 工具条/新建入口过滤（R0-5 管入口不管注册）──
// 返回绑定包 elements 声明的 kind 集合；未绑定=空集（裸画布只剩基础入口，由调用方硬编码白名单）。
// 基础元素（ai/sticky/text/link/容器操作）不经此表——它们属核心画布，永远在。
export function declaredElementKindsOf(binding = null, packs = []) {
  const kinds = new Set()
  if (binding === null || typeof binding !== 'object' || binding.bound !== true) return kinds
  const pack = (Array.isArray(packs) ? packs : []).find(item => item !== null && typeof item === 'object' && item?.id === binding.packId)
  const elements = Array.isArray(pack?.elements) ? pack.elements : []
  for (const element of elements) {
    const kind = typeof element === 'string' ? element : element?.kind
    if (typeof kind === 'string' && kind.trim() !== '') kinds.add(kind.trim())
  }
  return kinds
}

// ── S17-D 绑定包剧本（playbook）解析：AI 卡发起时注入的最高优先级段的数据源 ──
// 返回 { playbook: {skill}|{inline}, packName } | null（未绑/包无 playbook/形状坏一律 null——
// 剧本注入宁缺勿错）。playbook 形状在加载层已校验（lib/pack_manifest.js），这里只做宽容兜底。
export function boundPlaybookOf(binding = null, packs = []) {
  if (binding === null || typeof binding !== 'object' || binding.bound !== true) return null
  const pack = (Array.isArray(packs) ? packs : []).find(item => item !== null && typeof item === 'object' && item?.id === binding.packId)
  const playbook = pack?.playbook
  if (playbook === null || typeof playbook !== 'object') return null
  const skill = typeof playbook.skill === 'string' ? playbook.skill.trim() : ''
  const inline = typeof playbook.inline === 'string' ? playbook.inline.trim() : ''
  if (skill === '' && inline === '') return null
  const name = typeof pack?.name === 'string' && pack.name.trim() !== '' ? pack.name.trim() : binding.packId
  return { playbook: skill !== '' ? { skill } : { inline }, packName: name }
}
