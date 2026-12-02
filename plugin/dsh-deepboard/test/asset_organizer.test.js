import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assetLayerOf, DELIVERABLE_ROOTS, INTERMEDIATE_ROOT,
  isAllowedPromoteDest, organizeTargetCategoryOf, promoteDestWhitelist,
  RAW_ASSET_CATEGORIES, RAW_ASSETS_ROOT,
} from '../lib/asset_organizer.js'
import { ARTIFACTS_ROOT } from '../lib/bootstrap.js'

// ── S13-T3 素材三层身份约定（纯函数单测） ──

test('三层身份判定：原始/中间/成品/约定外', () => {
  assert.equal(assetLayerOf('01_素材/口播/a.mp4'), 'raw')
  assert.equal(assetLayerOf('01_素材\\外部导入\\图.png'), 'raw', 'Windows 反斜杠折算')
  assert.equal(assetLayerOf('01_素材'), 'raw')
  assert.equal(assetLayerOf('02_AI产出/t1/a.md'), 'intermediate')
  assert.equal(assetLayerOf('03_草稿/定稿.md'), 'deliverable')
  assert.equal(assetLayerOf('04_成片/整片.mp4'), 'deliverable')
  assert.equal(assetLayerOf('04_成片/分段_R01/整段.mp4'), 'deliverable')
  assert.equal(assetLayerOf('99_杂/其它.md'), '', '约定外层位回空')
  assert.equal(assetLayerOf(''), '')
})

test('层位常量：中间层与 bootstrap.ARTIFACTS_ROOT 一致（防两处口径漂移）；三类/白名单实拍', () => {
  assert.equal(INTERMEDIATE_ROOT, ARTIFACTS_ROOT)
  assert.equal(RAW_ASSETS_ROOT, '01_素材')
  assert.deepEqual(RAW_ASSET_CATEGORIES, ['口播', '参考', '外部导入'])
  assert.deepEqual(DELIVERABLE_ROOTS, ['03_草稿', '04_成片'])
})

test('整理目标校验：只收 01_素材/<单级类别>', () => {
  assert.equal(organizeTargetCategoryOf('01_素材/口播'), '口播')
  assert.equal(organizeTargetCategoryOf('01_素材/外部导入/'), '外部导入', '尾斜杠归一')
  assert.equal(organizeTargetCategoryOf('01_素材\\参考'), '参考', 'Windows 反斜杠折算')
  assert.equal(organizeTargetCategoryOf('01_素材/字幕卡'), '字幕卡', '任意单级类别都是合法归类目标')
  assert.equal(organizeTargetCategoryOf('04_成片'), null, '成品目录不是归类目标')
  assert.equal(organizeTargetCategoryOf('03_草稿'), null, '成品目录不是归类目标')
  assert.equal(organizeTargetCategoryOf('02_AI产出/t1'), null, '中间层不是归类目标')
  assert.equal(organizeTargetCategoryOf('01_素材/口播/子'), null, '多级嵌套不收')
  assert.equal(organizeTargetCategoryOf('01_素材'), null, '缺类别不收')
  assert.equal(organizeTargetCategoryOf('01_素材/..'), null, '越界目标不收')
  assert.equal(organizeTargetCategoryOf('D:/elsewhere'), null, '绝对路径不是归类目标')
  assert.equal(organizeTargetCategoryOf(''), null)
})

test('晋升白名单：按类型定成品目录（text/transcript→03_草稿，媒体/文件→04_成片）', () => {
  assert.deepEqual(promoteDestWhitelist('transcript'), ['03_草稿'])
  assert.deepEqual(promoteDestWhitelist('text'), ['03_草稿'])
  assert.deepEqual(promoteDestWhitelist('video'), ['04_成片'])
  assert.deepEqual(promoteDestWhitelist('audio'), ['04_成片'])
  assert.deepEqual(promoteDestWhitelist('image'), ['04_成片'])
  assert.deepEqual(promoteDestWhitelist('file'), ['04_成片'])
  assert.equal(isAllowedPromoteDest('transcript', '03_草稿'), true)
  assert.equal(isAllowedPromoteDest('transcript', '04_成片'), false, '逐字稿不进 04_成片')
  assert.equal(isAllowedPromoteDest('video', '04_成片'), true)
  assert.equal(isAllowedPromoteDest('video', '03_草稿'), false, '成片不进 03_草稿')
  assert.equal(isAllowedPromoteDest('video', ''), false)
})
