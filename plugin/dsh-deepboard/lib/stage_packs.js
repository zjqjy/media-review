// ── 阶段规矩与阶段推进（S17-E 起数据源=lib/workflow_packs.js 的媒体包声明）──
// 本文件只剩**逻辑**（活跃阶段判断/取包/推荐匹配），阶段规矩数据（STAGE_PACKS/GENERIC_STAGE_PACK/
// MEDIA_STAGES/STAGE_PACK_ORDER）住在工作流包声明里——核心不再散落媒体文案。
// 设计原则（S12 plan.md N2）：不硬编码任务类型——包只带五件套字段；意图优先原则不进包，由组装段
// 统一追加（client/src/bridge.js stagePackSectionOf）；音轨阶段已撤销不写包。
import { GENERIC_STAGE_PACK, MEDIA_STAGES, STAGE_PACK_ORDER, STAGE_PACKS } from './workflow_packs.js'

// 兼容再导出：既有 import 点（index.js / packs.js / bridge.js / 测试）无需改动。
export { GENERIC_STAGE_PACK, MEDIA_STAGES, STAGE_PACK_ORDER, STAGE_PACKS }

// 当前活跃阶段 key：按流水线顺序取第一个 active 的阶段；没有 active 或活跃阶段不在包序（如音轨）回 ''。
export function activeStageKeyOf(stages) {
  const rows = stages !== null && typeof stages === 'object' && Array.isArray(stages) === false ? stages : {}
  for (const key of STAGE_PACK_ORDER) {
    if (rows[key] === 'active') return key
  }
  return ''
}

// 组装取包：活跃阶段有包给对应包，否则给通用包（canvas.jsx 按 episode.stages 调用后传 buildAiNodePrompt）。
export function stagePackOf(stages) {
  const key = activeStageKeyOf(stages)
  return key !== '' ? STAGE_PACKS[key] : GENERIC_STAGE_PACK
}

// ── S16-E 阶段推荐 v1：能力包 recommendStages 命中当前活跃阶段 → 推荐该项 ──
// 数据侧：官方包清单与本地 pack.json 都可声明 recommendStages（lib/packs.js 透传）。
// 本函数=匹配纯函数（client bundle 可 import——本文件零 node 内建依赖），palette ⭐ 徽章共用一个口径。
// 注：S17-D/R0-8 起该匹配**不再进 prompt**（【阶段推荐】行已退役），仅服务 palette 视觉推荐。
// packs 条目坏形（null/非对象/无 recommendStages/非数组）一律跳过；stageKey 空串=无活跃阶段恒空；
// 返回命中条目、保持传入顺序（组内「推荐排最前」由渲染侧稳定排序实现）。
export function recommendedPacksOf(packs, stageKey) {
  if (typeof stageKey !== 'string' || stageKey === '') return []
  return (Array.isArray(packs) ? packs : []).filter(pack =>
    pack !== null && typeof pack === 'object'
    && Array.isArray(pack.recommendStages)
    && pack.recommendStages.includes(stageKey))
}