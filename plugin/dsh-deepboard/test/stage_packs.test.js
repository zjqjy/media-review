import test from 'node:test'
import assert from 'node:assert/strict'
import { STAGE_PACK_ORDER, STAGE_PACKS, GENERIC_STAGE_PACK, activeStageKeyOf, stagePackOf } from '../lib/stage_packs.js'

test('阶段资产包：五份包齐全（音轨 voiceover 已撤销无包），五件套字段非空', () => {
  assert.deepEqual(Object.keys(STAGE_PACKS).sort(), ['cards', 'compose', 'outline', 'research', 'script'])
  assert.equal('voiceover' in STAGE_PACKS, false, '音轨阶段已撤销不写包')
  assert.deepEqual(STAGE_PACK_ORDER, ['research', 'outline', 'script', 'cards', 'compose'])
  for (const key of STAGE_PACK_ORDER) {
    const pack = STAGE_PACKS[key]
    assert.equal(typeof pack.name, 'string')
    assert.ok(pack.name.trim() !== '', `${key}.name 不应为空`)
    for (const field of ['desc', 'glossary', 'artifactSpec', 'graphTips', 'pitfalls']) {
      assert.equal(typeof pack[field], 'string', `${key}.${field} 应是文本`)
      assert.ok(pack[field].trim() !== '', `${key}.${field} 不应为空`)
    }
  }
})

test('阶段资产包：产物规范写明该阶段的回写工具与格式', () => {
  assert.match(STAGE_PACKS.cards.artifactSpec, /studio_write_card/, '分镜包走 studio_write_card')
  assert.match(STAGE_PACKS.cards.artifactSpec, /no=Rxx/)
  assert.match(STAGE_PACKS.script.artifactSpec, /studio_import_script/, '逐字稿包走 studio_import_script')
  assert.match(STAGE_PACKS.research.artifactSpec, /studio_write_artifact/)
  assert.match(STAGE_PACKS.outline.artifactSpec, /sourceArtifactId/, '大纲包带谱系口径')
  assert.match(STAGE_PACKS.compose.artifactSpec, /path/, '成片包带文件绝对路径口径')
  assert.match(STAGE_PACKS.compose.artifactSpec, /studio_write_artifact/)
})

test('activeStageKeyOf：单活跃取该阶段；多活跃按流水线顺序取先；无 active/包外阶段回空串', () => {
  assert.equal(activeStageKeyOf({ research: 'active' }), 'research')
  assert.equal(activeStageKeyOf({ cards: 'active' }), 'cards')
  assert.equal(activeStageKeyOf({ compose: 'active' }), 'compose')
  assert.equal(activeStageKeyOf({ script: 'active', cards: 'active' }), 'script', '多活跃按流水线顺序取先')
  assert.equal(activeStageKeyOf({ cards: 'done', script: 'done' }), '', '无 active 回空串')
  assert.equal(activeStageKeyOf({ storyboard: 'active' }), '', '包外阶段（storyboard）不匹配')
  assert.equal(activeStageKeyOf({ voiceover: 'active' }), '', '音轨已撤销不匹配')
  assert.equal(activeStageKeyOf(null), '')
  assert.equal(activeStageKeyOf(undefined), '')
})

test('stagePackOf：活跃阶段取对应包；无匹配回通用包（只含回写定位与产物规范通用款）', () => {
  assert.equal(stagePackOf({ cards: 'active' }), STAGE_PACKS.cards)
  assert.equal(stagePackOf({ research: 'active', outline: 'locked' }), STAGE_PACKS.research)
  assert.equal(stagePackOf({ script: 'done', cards: 'active' }), STAGE_PACKS.cards)
  assert.equal(stagePackOf({}), GENERIC_STAGE_PACK, '无活跃阶段回通用包')
  assert.equal(stagePackOf(null), GENERIC_STAGE_PACK)
  assert.equal(stagePackOf({ voiceover: 'active' }), GENERIC_STAGE_PACK, '音轨活跃回通用包')
  assert.equal(stagePackOf({ publish: 'active' }), GENERIC_STAGE_PACK, '发布等暂无包的阶段回通用包')
  assert.match(GENERIC_STAGE_PACK.artifactSpec, /studio_write_artifact/)
  assert.match(GENERIC_STAGE_PACK.artifactSpec, /sourceArtifactId/)
  assert.equal(GENERIC_STAGE_PACK.glossary, undefined, '通用包不带术语表（通用款只含说明+产物规范）')
  assert.equal(GENERIC_STAGE_PACK.graphTips, undefined)
  assert.equal(GENERIC_STAGE_PACK.pitfalls, undefined)
})
