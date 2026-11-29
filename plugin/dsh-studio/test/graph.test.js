import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveFlow, flowToCanvas, lineageEdgeKeysToDrop, mergeCanvas, selectDeletable } from '../client/src/graph.js'

const CAMERA = { x: 0, y: 0, zoom: 1 }

test('selectDeletable：便签/文本/素材/AI 放行，镜头组与成品段保护', () => {
  const nodes = [
    { id: 'R01', type: 'shot', data: {} },
    { id: 'd1', type: 'deliverable', data: {} },
    { id: 'ai1', type: 'ai', data: {} },
    { id: 's1', type: 'sticky', data: {} },
    { id: 't1', type: 'text', data: {} },
    { id: 'a1', type: 'asset', data: {} },
  ]
  assert.deepEqual(selectDeletable(nodes).map(node => node.id), ['ai1', 's1', 't1', 'a1'])
  assert.deepEqual(selectDeletable(undefined), [])
})

test('graph：sticky/text 节点渲染为独立类型并透传 text', () => {
  const canvas = {
    nodes: {
      sticky1: { kind: 'sticky', text: '记一笔', x: 10, y: 20 },
      t1: { kind: 'text', text: '长文块', x: 30, y: 40 },
      R01: { kind: 'script_card', rxx: 'R01' },
    },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes } = deriveFlow(canvas)
  const sticky = nodes.find(node => node.id === 'sticky1')
  assert.equal(sticky.type, 'sticky')
  assert.equal(sticky.data.text, '记一笔')
  assert.deepEqual(sticky.position, { x: 10, y: 20 })
  const text = nodes.find(node => node.id === 't1')
  assert.equal(text.type, 'text')
  assert.equal(text.data.text, '长文块')
})

test('graph：sticky/text 缺 text 字段缺省空串', () => {
  const { nodes } = deriveFlow({
    nodes: { s1: { kind: 'sticky', x: 0, y: 0 }, t1: { kind: 'text' } },
    edges: [],
    positions: {},
    camera: CAMERA,
  })
  assert.equal(nodes.find(node => node.id === 's1').data.text, '')
  assert.equal(nodes.find(node => node.id === 't1').data.text, '')
})

test('graph：flowToCanvas 落盘 sticky/text 的 kind+text', () => {
  const doc = flowToCanvas([
    { id: 'sticky1', type: 'sticky', position: { x: 1, y: 2 }, data: { text: '便签' } },
    { id: 't1', type: 'text', position: { x: 3, y: 4 }, data: { text: '文本' } },
  ], [], CAMERA, {})
  assert.deepEqual(doc.nodes.sticky1, { kind: 'sticky', text: '便签', x: 1, y: 2 })
  assert.deepEqual(doc.nodes.t1, { kind: 'text', text: '文本', x: 3, y: 4 })
})

test('graph：sticky/text round-trip 保持内容与位置', () => {
  const canvas = {
    nodes: { s1: { kind: 'sticky', text: '琥珀便签', x: 5, y: 6 }, t1: { kind: 'text', text: '深灰', x: 7, y: 8 } },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const flow = deriveFlow(canvas)
  const back = flowToCanvas(flow.nodes, flow.edges, flow.camera, flow.rawNodes)
  assert.deepEqual(back.nodes.s1, { kind: 'sticky', text: '琥珀便签', x: 5, y: 6 })
  assert.deepEqual(back.nodes.t1, { kind: 'text', text: '深灰', x: 7, y: 8 })
})

test('graph：未知节点透传不受 sticky/text 影响', () => {
  const canvas = {
    nodes: { weird: { kind: 'weird', x: 1, y: 1 }, s1: { kind: 'sticky', text: 'x', x: 2, y: 2 } },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes, rawNodes } = deriveFlow(canvas)
  assert.equal(nodes.find(node => node.id === 'weird').type, 'unknown')
  assert.deepEqual(rawNodes.weird, { kind: 'weird', x: 1, y: 1 })
})

test('graph：asset 节点渲染路径并 round-trip 落盘', () => {
  const canvas = {
    nodes: { asset1: { kind: 'asset', path: 'F:\\素材\\clip.mp4', x: 9, y: 8 } },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes } = deriveFlow(canvas)
  const asset = nodes.find(node => node.id === 'asset1')
  assert.equal(asset.type, 'asset')
  assert.equal(asset.data.path, 'F:\\素材\\clip.mp4')
  const back = flowToCanvas(nodes, [], CAMERA, {})
  assert.deepEqual(back.nodes.asset1, { kind: 'asset', path: 'F:\\素材\\clip.mp4', x: 9, y: 8 })
})

test('graph：asset 素材备注 note round-trip（A2）', () => {
  const canvas = {
    nodes: {
      asset1: { kind: 'asset', path: 'D:\\proj\\01_素材\\外部导入\\海报.png', note: '色调偏冷，压暗一点', x: 1, y: 2 },
      asset2: { kind: 'asset', path: 'D:\\proj\\02.mp4', x: 3, y: 4 },
    },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes } = deriveFlow(canvas)
  const withNote = nodes.find(node => node.id === 'asset1')
  assert.equal(withNote.data.note, '色调偏冷，压暗一点')
  const withoutNote = nodes.find(node => node.id === 'asset2')
  assert.equal(withoutNote.data.note, '', '无 note 落卡时缺省空串')
  const back = flowToCanvas(nodes, [], CAMERA, {})
  assert.equal(back.nodes.asset1.note, '色调偏冷，压暗一点')
  assert.equal('note' in back.nodes.asset2, false, '清空/无备注不写 note 字段（落盘不残留）')
})

test('graph：容器 round-trip（group + 成员 parentId）', () => {
  const canvas = {
    nodes: {
      g1: { kind: 'group', title: '容器 1', members: ['s1', 't1'], width: 400, height: 300, x: 10, y: 20 },
      s1: { kind: 'sticky', text: 'a', x: 30, y: 40, parentId: 'g1' },
      t1: { kind: 'text', text: 'b', x: 60, y: 80, parentId: 'g1' },
    },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes } = deriveFlow(canvas)
  const group = nodes.find(node => node.id === 'g1')
  assert.equal(group.type, 'group')
  assert.deepEqual(group.data.members, ['s1', 't1'])
  assert.deepEqual(group.style, { width: 400, height: 300 })
  const sticky = nodes.find(node => node.id === 's1')
  assert.equal(sticky.parentId, 'g1')
  assert.equal(sticky.extent, 'parent')
  const back = flowToCanvas(nodes, [], CAMERA, {})
  assert.equal(back.nodes.g1.kind, 'group')
  assert.equal(back.nodes.g1.title, '容器 1')
  assert.deepEqual(back.nodes.g1.members, ['s1', 't1'])
  assert.equal(back.nodes.g1.width, 400)
  assert.deepEqual(back.nodes.s1, { kind: 'sticky', text: 'a', x: 30, y: 40, parentId: 'g1' })
})

test('graph：artifact 节点 round-trip', () => {
  const canvas = {
    nodes: { 'ai1:ar:1': { kind: 'artifact', art: 'image', title: '配图', rel: '02_AI产出/t1/img1.png', mime: 'image/png', x: 5, y: 6 } },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes } = deriveFlow(canvas)
  const artifact = nodes.find(node => node.id === 'ai1:ar:1')
  assert.equal(artifact.type, 'artifact')
  assert.equal(artifact.data.art, 'image')
  assert.equal(artifact.data.rel, '02_AI产出/t1/img1.png')
  const back = flowToCanvas(nodes, [], CAMERA, {})
  assert.deepEqual(back.nodes['ai1:ar:1'], {
    kind: 'artifact', art: 'image', title: '配图', rel: '02_AI产出/t1/img1.png', mime: 'image/png', x: 5, y: 6,
  })
})

test('mergeCanvas：host 新增节点/边并入', () => {
  const local = { nodes: { ai1: { kind: 'ai', x: 0, y: 0 } }, edges: [], camera: { x: 1, y: 2, zoom: 1.5 } }
  const remote = {
    nodes: { ai1: { kind: 'ai', x: 0, y: 0 }, 'ai1:ar:1': { kind: 'artifact', title: '配图', rel: '02_AI产出/t/a.png', x: 420, y: 0 } },
    edges: [{ from: 'ai1', to: 'ai1:ar:1', seq: 0 }],
    positions: {},
    camera: { x: 0, y: 0, zoom: 1 },
  }
  const merged = mergeCanvas(local, remote)
  assert.deepEqual(merged.nodes['ai1:ar:1'], remote.nodes['ai1:ar:1'], 'host 新增节点并入')
  assert.deepEqual(merged.edges, remote.edges, 'host 新增边并入')
  assert.deepEqual(merged.camera, local.camera, '相机以本地为准')
})

test('mergeCanvas：本地新增保留（未持久化拖拽不被抹）', () => {
  const local = { nodes: { s1: { kind: 'sticky', text: '刚贴的', x: 9, y: 9 } }, edges: [], camera: { x: 0, y: 0, zoom: 1 } }
  const remote = { nodes: {}, edges: [], positions: {}, camera: { x: 0, y: 0, zoom: 1 } }
  const merged = mergeCanvas(local, remote)
  assert.deepEqual(merged.nodes.s1, { kind: 'sticky', text: '刚贴的', x: 9, y: 9 })
  assert.deepEqual(merged.nodes, { s1: local.nodes.s1 })
})

test('mergeCanvas：同 id 本地优先', () => {
  const local = { nodes: { n1: { kind: 'sticky', text: '本地态', x: 1, y: 1 } }, edges: [], camera: { x: 0, y: 0, zoom: 1 } }
  const remote = { nodes: { n1: { kind: 'sticky', text: 'host 态', x: 2, y: 2 } }, edges: [], positions: {}, camera: { x: 9, y: 9, zoom: 9 } }
  const merged = mergeCanvas(local, remote)
  assert.deepEqual(merged.nodes.n1, { kind: 'sticky', text: '本地态', x: 1, y: 1 })
  assert.deepEqual(merged.camera, local.camera)
})

test('mergeCanvas：边集并集去重 + guideDismissed 任一为真', () => {
  const local = {
    nodes: {},
    edges: [{ from: 'a', to: 'b', seq: 0 }, { from: 'b', to: 'c', seq: 1 }],
    camera: { x: 0, y: 0, zoom: 1 },
  }
  const remote = {
    nodes: { d: { kind: 'sticky', text: '', x: 0, y: 0 } },
    edges: [{ from: 'a', to: 'b', seq: 0 }, { from: 'c', to: 'd', seq: 2 }],
    positions: {},
    camera: { x: 0, y: 0, zoom: 1 },
    guideDismissed: true,
  }
  const merged = mergeCanvas(local, remote)
  const pairs = merged.edges.map(edge => `${edge.from}->${edge.to}`).sort()
  assert.deepEqual(pairs, ['a->b', 'b->c', 'c->d'])
  assert.equal(merged.guideDismissed, true)
  assert.deepEqual(mergeCanvas({ nodes: {}, edges: [], camera: { x: 0, y: 0, zoom: 1 } }, remote).guideDismissed, true)
})

test('lineageEdgeKeysToDrop：只摘 AI→上游产物输出边，产物连回 AI 的输入边不碰', () => {
  const artifacts = [
    { id: 'v1', rel: '02_AI产出/t1/v1.md', origin: { nodeId: 'ai1' } },
    { id: 'v2', rel: '02_AI产出/t2/v2.md', derivedFrom: 'v1', origin: { nodeId: 'ai1' } },
  ]
  const nodes = [
    { id: 'ai1', type: 'ai', data: {} },
    { id: 'n1', type: 'artifact', data: { rel: '02_AI产出/t1/v1.md' } },
    { id: 'n2', type: 'artifact', data: { rel: '02_AI产出/t2/v2.md' } },
    { id: 's1', type: 'sticky', data: {} },
  ]
  const edges = [
    { id: 'e1', source: 'ai1', target: 'n1' },   // AI→旧版输出边：该摘
    { id: 'e2', source: 'ai1', target: 'n2' },   // AI→新版输出边：保留
    { id: 'e3', source: 'n1', target: 'ai1' },   // 用户手连输入边（产物连回 AI）：不碰
    { id: 'e4', source: 's1', target: 'n1' },    // 非 AI 来源（便签→旧产物）：不碰
  ]
  const drop = lineageEdgeKeysToDrop(artifacts, nodes, edges)
  assert.deepEqual([...drop], ['ai1->n1'])
})

test('lineageEdgeKeysToDrop：origin 缺省时取「连到新产物的 AI 节点」；无派生/节点缺失返回空集', () => {
  const artifacts = [
    { id: 'v1', rel: 'r1' },
    { id: 'v2', rel: 'r2', derivedFrom: 'v1' },
  ]
  const nodes = [
    { id: 'ai2', type: 'ai', data: {} },
    { id: 'n1', type: 'artifact', data: { rel: 'r1' } },
    { id: 'n2', type: 'artifact', data: { rel: 'r2' } },
  ]
  const edges = [{ id: 'e', source: 'ai2', target: 'n2' }]
  assert.deepEqual([...lineageEdgeKeysToDrop(artifacts, nodes, edges)], ['ai2->n1'])
  assert.equal(lineageEdgeKeysToDrop([{ id: 'v1', rel: 'r1' }], nodes, edges).size, 0, '无 derivedFrom 不摘')
  assert.equal(lineageEdgeKeysToDrop([], nodes, edges).size, 0, '空清单不摘')
  assert.equal(
    lineageEdgeKeysToDrop(artifacts, [{ id: 'ai2', type: 'ai', data: {} }], edges).size, 0,
    '产物节点不在画布上时不摘',
  )
})

test('graph：边注 note 在 deriveFlow/flowToCanvas 双向往返（C1.4）', () => {
  const canvas = {
    nodes: { s1: { kind: 'sticky', text: '', x: 0, y: 0 }, ai1: { kind: 'ai', x: 100, y: 100 } },
    edges: [{ from: 's1', to: 'ai1', seq: 0, note: '只要前五秒' }],
    positions: {},
    camera: CAMERA,
  }
  const { edges } = deriveFlow(canvas)
  assert.equal(edges[0].data.note, '只要前五秒')
  const doc = flowToCanvas(
    [{ id: 's1', type: 'sticky', position: { x: 0, y: 0 }, data: { text: '' } }],
    [{ id: 'e:s1->ai1', source: 's1', target: 'ai1', type: 'studio', data: { note: '剪辑快一点' } }],
    CAMERA,
    {},
  )
  assert.equal(doc.edges[0].note, '剪辑快一点')
  const plain = flowToCanvas(
    [{ id: 's1', type: 'sticky', position: { x: 0, y: 0 }, data: { text: '' } }],
    [{ id: 'e:s1->ai1', source: 's1', target: 'ai1', type: 'studio' }],
    CAMERA,
    {},
  )
  assert.equal('note' in plain.edges[0], false, '无 note 不写字段')
})
