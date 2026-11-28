import test from 'node:test'
import assert from 'node:assert/strict'
import { collectAiMaterials } from '../client/src/bridge.js'

test('collectAiMaterials：便签/文本纳入素材，80 字截断与空便签占位', () => {
  const episode = { script: { rows: [] }, cards: {}, annotations: [] }
  const nodes = [
    { id: 'ai1', type: 'ai', data: {} },
    { id: 's1', type: 'sticky', data: { text: '记'.repeat(100) } },
    { id: 't1', type: 'text', data: { text: '  文本内容  ' } },
    { id: 's2', type: 'sticky', data: { text: '' } },
  ]
  const edges = [
    { source: 's1', target: 'ai1' },
    { source: 't1', target: 'ai1' },
    { source: 's2', target: 'ai1' },
  ]
  const { materials, skipped } = collectAiMaterials({ id: 'ai1', nodes, edges, episode })
  assert.equal(materials.length, 3)
  assert.equal(materials[0], `[便签] ${'记'.repeat(80)}`)
  assert.equal(materials[1], '[便签] 文本内容')
  assert.equal(materials[2], '[便签] （空）')
  assert.equal(skipped, 0)
})

test('collectAiMaterials：素材节点纳入清单（basename · 路径）', () => {
  const episode = { script: { rows: [] }, cards: {}, annotations: [] }
  const nodes = [
    { id: 'ai1', type: 'ai', data: {} },
    { id: 'asset1', type: 'asset', data: { path: 'F:\\素材库\\开场视频.mp4' } },
    { id: 'weird', type: 'unknown', data: {} },
  ]
  const edges = [
    { source: 'asset1', target: 'ai1' },
    { source: 'weird', target: 'ai1' },
  ]
  const { materials, skipped } = collectAiMaterials({ id: 'ai1', nodes, edges, episode })
  assert.deepEqual(materials, ['[素材] 开场视频.mp4 · F:\\素材库\\开场视频.mp4'])
  assert.equal(skipped, 1)
})

test('collectAiMaterials：容器展开成员并带标题前缀；直连成员也带前缀；图片素材附查看提示', () => {
  const episode = { script: { rows: [] }, cards: {}, annotations: [] }
  const nodes = [
    { id: 'g1', type: 'group', data: { title: '容器 1', members: ['s1', 't1'] } },
    { id: 's1', type: 'sticky', data: { text: '组内便签' }, parentId: 'g1' },
    { id: 't1', type: 'text', data: { text: '组内文本' }, parentId: 'g1' },
    { id: 'asset1', type: 'asset', data: { path: 'F:\\素材\\海报.png' }, parentId: 'g1' },
    { id: 'asset2', type: 'asset', data: { path: 'F:\\素材\\配音.mp3' } },
    { id: 'ai1', type: 'ai', data: {} },
  ]
  const edges = [
    { source: 'g1', target: 'ai1' },
    { source: 'asset2', target: 'ai1' },
  ]
  const { materials, skipped } = collectAiMaterials({ id: 'ai1', nodes, edges, episode })
  assert.deepEqual(materials, [
    '[容器 1] [便签] 组内便签',
    '[容器 1] [便签] 组内文本',
    '[素材] 配音.mp3 · F:\\素材\\配音.mp3',
  ])
  assert.equal(skipped, 0)

  const direct = collectAiMaterials({
    id: 'ai1',
    nodes,
    edges: [{ source: 'asset1', target: 'ai1' }],
    episode,
  })
  assert.deepEqual(direct.materials, ['[容器 1] [素材] 海报.png · F:\\素材\\海报.png（可用 Read 工具查看图片内容）'])
})

test('collectAiMaterials：镜头组/成品段/未知混合', () => {
  const episode = {
    script: { rows: [{ no: 'R01', voice: '口播词' }] },
    cards: { R01: { design: '设计稿' } },
    annotations: [{ id: 'a1', rxx: 'R01', kind: 'comment', quote: 'q', text: 't', resolved: false }],
  }
  const nodes = [
    { id: 'R01', type: 'shot', data: { rxx: 'R01' } },
    { id: 'd1', type: 'deliverable', data: { rxx: 'R01' } },
    { id: 'weird', type: 'unknown', data: {} },
    { id: 'ai1', type: 'ai', data: {} },
  ]
  const edges = [
    { source: 'R01', target: 'ai1' },
    { source: 'd1', target: 'ai1' },
    { source: 'weird', target: 'ai1' },
  ]
  const { materials, skipped } = collectAiMaterials({ id: 'ai1', nodes, edges, episode })
  assert.equal(materials.length, 2)
  assert.match(materials[0], /\[R01\] 口播：口播词/)
  assert.match(materials[0], /画面设计：设计稿/)
  assert.match(materials[0], /未决批注：\n\[评\] q → t/)
  assert.equal(materials[1], '[R01] 成品段')
  assert.equal(skipped, 1)
})
