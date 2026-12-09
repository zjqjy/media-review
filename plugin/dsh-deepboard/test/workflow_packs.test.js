// S17-E 工作流包声明注册表单测：L1 声明完整性（媒体/EM）、声明与历史的等价性（零行为变化）、
// 品牌随包（绑媒体=Studio/自媒体工作台、绑 EM=EM/项目账本工作台、未绑=中性画布）、
// 消费者改读声明（bootstrap/stage_packs/packs 的导出名与值均不变）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BARE_BRAND, DEFAULT_WORKFLOW_PACK_ID, EM_WORKFLOW_PACK, MEDIA_STAGE_ORDER, MEDIA_STAGES,
  MEDIA_WORKFLOW_PACK, WORKFLOW_PACKS, brandOf, workflowPackOf,
} from '../lib/workflow_packs.js'
import { defaultStages, PROJECT_TREE, STAGE_KEYS } from '../lib/bootstrap.js'
import { GENERIC_STAGE_PACK, MEDIA_STAGES as STAGE_PACKS_MEDIA_STAGES, STAGE_PACKS, stagePackOf, activeStageKeyOf } from '../lib/stage_packs.js'
import { brandModelOf } from '../lib/pack_stages.js'
import { listPacks } from '../lib/packs.js'

// ── L1 声明完整性 ──

test('声明注册表：两个 L1 官方包，id 稳定（official:media / official:em）', () => {
  assert.deepEqual(WORKFLOW_PACKS.map(pack => pack.id), ['official:media', 'official:em'])
  assert.equal(workflowPackOf('official:media'), MEDIA_WORKFLOW_PACK)
  assert.equal(workflowPackOf(' official:em '), EM_WORKFLOW_PACK, 'id 容忍空白')
  assert.equal(workflowPackOf('official:nope'), null)
  assert.equal(workflowPackOf(''), null)
  assert.equal(workflowPackOf(null), null)
  assert.equal(DEFAULT_WORKFLOW_PACK_ID, 'official:media', '存量认领目标不变')
})

test('媒体包声明：十阶段/目录树/阶段规矩/模板/元素入口齐全且与历史值逐一等价', () => {
  assert.deepEqual(MEDIA_WORKFLOW_PACK.stages, MEDIA_STAGES)
  assert.equal(MEDIA_WORKFLOW_PACK.stages.length, 10)
  const wb = MEDIA_WORKFLOW_PACK.workbench
  assert.deepEqual(wb.stageOrder, MEDIA_STAGE_ORDER, '阶段序=流水线序')
  assert.deepEqual(wb.projectTree, PROJECT_TREE)
  assert.equal(wb.artifactsRoot, '02_AI产出')
  assert.deepEqual(wb.stageRules, STAGE_PACKS, '阶段规矩引用同一份数据')
  assert.deepEqual(wb.stageRulesOrder, ['research', 'outline', 'script', 'cards', 'compose'])
  assert.equal(wb.genericStageRules, GENERIC_STAGE_PACK)
  assert.equal(wb.promptTemplate, '给 R{no} 做画面设计…现有批注：{annotations}')
  assert.equal(wb.hasEpisode, true, '媒体项目用 .studio/episode.json 记账')
  assert.deepEqual(MEDIA_WORKFLOW_PACK.elements.map(item => item.kind), ['asset', 'script'])
  assert.equal('playbook' in MEDIA_WORKFLOW_PACK, false, '媒体包不声明剧本（现状：AI 按 media 技能+阶段规矩走）')
})

test('媒体包初始阶段态：有稿=script done/cards active；无稿=research active 其余 locked', () => {
  const withScript = MEDIA_WORKFLOW_PACK.workbench.defaultStageStates
  assert.equal(withScript.script, 'done')
  assert.equal(withScript.cards, 'active')
  assert.deepEqual(Object.keys(withScript), STAGE_KEYS, '键序=阶段序')
  const empty = MEDIA_WORKFLOW_PACK.workbench.emptyProjectStageStates
  assert.equal(empty.research, 'active')
  assert.equal(empty.script, 'locked')
  assert.deepEqual(Object.keys(empty), STAGE_KEYS)
})

test('EM 包声明：无 stages（侧栏阶段段隐藏）、声明 EM 元素入口 + playbook 引用 /em 技能', () => {
  assert.equal('stages' in EM_WORKFLOW_PACK, false, 'EM 无阶段流水线语义')
  assert.equal(EM_WORKFLOW_PACK.workbench.hasEpisode, false)
  assert.deepEqual(EM_WORKFLOW_PACK.elements.map(item => item.kind), ['em_project', 'em_step'])
  assert.deepEqual(EM_WORKFLOW_PACK.playbook, { skill: 'em' }, 'R0-3：剧本引用现成技能，不重造流程')
  assert.equal(EM_WORKFLOW_PACK.capabilities.length, 1)
  assert.equal(EM_WORKFLOW_PACK.capabilities[0].skill, '/em')
})

// ── 消费者改读声明：导出名与值不变（零行为变化）──

test('消费者等价：bootstrap 的 STAGE_KEYS/PROJECT_TREE/defaultStages 与声明一致', () => {
  assert.equal(STAGE_KEYS, MEDIA_STAGE_ORDER, 'STAGE_KEYS 是声明阶段序的别名')
  assert.deepEqual(PROJECT_TREE, MEDIA_WORKFLOW_PACK.workbench.projectTree)
  assert.deepEqual(defaultStages(), MEDIA_WORKFLOW_PACK.workbench.defaultStageStates)
  assert.notEqual(defaultStages(), MEDIA_WORKFLOW_PACK.workbench.defaultStageStates, '返回副本（调用方可安全改写）')
  const mut = defaultStages(); mut.cards = 'done'
  assert.equal(MEDIA_WORKFLOW_PACK.workbench.defaultStageStates.cards, 'active', '改副本不污染声明')
})

test('消费者等价：stage_packs 再导出的声明与注册表同一份（无二份数据）', () => {
  assert.equal(STAGE_PACKS_MEDIA_STAGES, MEDIA_STAGES)
  assert.equal(STAGE_PACKS, MEDIA_WORKFLOW_PACK.workbench.stageRules)
  assert.equal(stagePackOf({ cards: 'active' }).name, '分镜（镜头设计）')
  assert.equal(activeStageKeyOf({ research: 'active', outline: 'active' }), 'research', '多 active 取先者')
})

test('消费者等价：listPacks 官方包条目=声明（含 brand 字段透传，四件套形状不变）', async () => {
  const packs = await listPacks({})
  const media = packs.find(pack => pack.id === 'official:media')
  assert.equal(media.name, '媒体能力包')
  assert.deepEqual(media.stages, MEDIA_STAGES)
  assert.deepEqual(media.elements.map(item => item.kind), ['asset', 'script'])
  assert.deepEqual(media.brand, { name: 'Studio', sub: '自媒体工作台' })
  assert.equal(media.source, 'official')
  assert.equal(media.dir, '')
  const em = packs.find(pack => pack.id === 'official:em')
  assert.deepEqual(em.playbook, { skill: 'em' })
  assert.deepEqual(em.brand, { name: 'EM', sub: '项目账本工作台' })
})

// ── 品牌随包（R0-4 可见面）：用户反馈点「这里不能是这个了」──

test('brandOf：绑媒体=Studio/自媒体工作台；绑 EM=EM/项目账本工作台；未绑=中性画布', () => {
  assert.deepEqual(brandOf({ bound: true, packId: 'official:media' }), { name: 'Studio', sub: '自媒体工作台', packId: 'official:media' })
  assert.deepEqual(brandOf({ bound: true, packId: 'official:em' }), { name: 'EM', sub: '项目账本工作台', packId: 'official:em' })
  assert.deepEqual(brandOf(null), { name: '画布', sub: '未绑定工作流包', packId: '' })
  assert.deepEqual(brandOf({ bound: false }), { name: '画布', sub: '未绑定工作流包', packId: '' })
  assert.equal(BARE_BRAND.name, '画布')
})

test('brandOf：L2 声明包可自带 brand；未声明品牌回包名（不掉回裸画布品牌）', () => {
  const packs = [
    { id: 'project:lite', name: '轻流程', brand: { name: '轻流程', sub: '两步走' } },
    { id: 'project:nobrand', name: '无品牌包' },
  ]
  assert.deepEqual(brandOf({ bound: true, packId: 'project:lite' }, packs), { name: '轻流程', sub: '两步走', packId: 'project:lite' })
  assert.deepEqual(brandOf({ bound: true, packId: 'project:nobrand' }, packs), { name: '无品牌包', sub: '', packId: 'project:nobrand' })
  // 清单里找不到该包（包目录已删）：回干净裸品牌，不崩
  assert.deepEqual(brandOf({ bound: true, packId: 'project:ghost' }, packs), { name: 'project:ghost', sub: '', packId: 'project:ghost' })
})

test('brandModelOf（client 侧）：空清单时用 L1 声明兜底（首帧未拉到 packs 也能显示对）', () => {
  assert.deepEqual(brandModelOf({ bound: true, packId: 'official:media' }, []), { name: 'Studio', sub: '自媒体工作台', packId: 'official:media' })
  assert.deepEqual(brandModelOf({ bound: true, packId: 'official:em' }, []), { name: 'EM', sub: '项目账本工作台', packId: 'official:em' })
  assert.deepEqual(brandModelOf(null, []), { name: '画布', sub: '未绑定工作流包', packId: '' })
})