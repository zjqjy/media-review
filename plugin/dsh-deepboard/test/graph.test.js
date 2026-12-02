import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveFlow, flowToCanvas, hangBackSourceOf, lineageEdgeKeysToDrop, mergeCanvas, planNodeRightOf, selectDeletable, dirtyAiIdsOf, canvasDiffOf, artifactAuthorIdsOf, annotationChangedNodeIds, edgeZoneOf } from '../client/src/graph.js'

const CAMERA = { x: 0, y: 0, zoom: 1 }

test('selectDeletable：便签/文本/素材/AI/产物/镜头放行，成品段保护（P30 产物/P32 镜头进可删集）', () => {
  const nodes = [
    { id: 'R01', type: 'shot', data: {} },
    { id: 'd1', type: 'deliverable', data: {} },
    { id: 'ai1', type: 'ai', data: {} },
    { id: 's1', type: 'sticky', data: {} },
    { id: 't1', type: 'text', data: {} },
    { id: 'a1', type: 'asset', data: {} },
    { id: 'ar1', type: 'artifact', data: {} },
    { id: 'g1', type: 'group', data: {} },
  ]
  assert.deepEqual(selectDeletable(nodes).map(node => node.id), ['R01', 'ai1', 's1', 't1', 'a1', 'ar1'])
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

test('graph：ai 节点 clonedFrom（挂回副本标记）round-trip', () => {
  const canvas = {
    nodes: {
      ai1: { kind: 'ai', instruction: '拆稿', conversation: 'conv1', clonedFrom: 'ai2', x: 1, y: 2 },
      ai2: { kind: 'ai', instruction: '', x: 3, y: 4 },
    },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes } = deriveFlow(canvas)
  assert.equal(nodes.find(node => node.id === 'ai1').data.clonedFrom, 'ai2')
  assert.equal(nodes.find(node => node.id === 'ai2').data.clonedFrom, undefined, '非副本无标记')
  const back = flowToCanvas(nodes, [], CAMERA, {})
  assert.equal(back.nodes.ai1.clonedFrom, 'ai2')
  assert.equal('clonedFrom' in back.nodes.ai2, false, '非副本落盘不残留')
})

test('hangBackSourceOf：origin.nodeId 主链路；原 AI 已删走连线兜底；全缺回空（置灰路径）', () => {
  const artifacts = [
    { id: 'v1', rel: '02_AI产出/t1/v1.md', origin: { nodeId: 'ai1', session: '' } },
    { id: 'v2', rel: '02_AI产出/t2/v2.md', origin: { nodeId: 'ai9', session: '' } }, // ai9 已删
    { id: 'v3', rel: '02_AI产出/t3/v3.md' }, // 无 origin 登记
  ]
  const nodes = [
    { id: 'ai1', type: 'ai', data: {} },
    { id: 'ai2', type: 'ai', data: {} },
    { id: 'n1', type: 'artifact', data: { rel: '02_AI产出/t1/v1.md' } },
    { id: 'n2', type: 'artifact', data: { rel: '02_AI产出/t2/v2.md' } },
    { id: 'n3', type: 'artifact', data: { rel: '02_AI产出/t3/v3.md' } },
  ]
  const edges = [
    { id: 'e1', source: 'ai1', target: 'n1' },
    { id: 'e2', source: 'ai2', target: 'n2' },
    { id: 'e3', source: 'n1', target: 'ai2' }, // 输入方向（产物→AI）不作为来源
  ]
  assert.equal(hangBackSourceOf(nodes[2], { artifacts, nodes, edges }), 'ai1', 'origin 命中现存 AI')
  assert.equal(hangBackSourceOf(nodes[3], { artifacts, nodes, edges }), 'ai2', 'origin AI 已删 → 画布连线兜底')
  assert.equal(hangBackSourceOf(nodes[4], { artifacts, nodes, edges }), '', '无 origin/连线 → 置灰路径')
  assert.equal(
    hangBackSourceOf(nodes[4], { artifacts, nodes, edges: [], lastSourceNodeId: 'ai1' }),
    'ai1',
    'last-source 登记兜底（host 内存链路）',
  )
  assert.equal(hangBackSourceOf(nodes[2], { artifacts, nodes, edges, lastSourceNodeId: 'ai2' }), 'ai1', 'origin 优先于 last-source')
})

test('hangBackSourceOf：origin 优先于连线与 last-source；非 AI 的 origin 不认', () => {
  const artifacts = [
    { id: 'v1', rel: 'r1', origin: { nodeId: 'ai1', session: '' } },
    { id: 'v2', rel: 'r2', origin: { nodeId: 'sticky1', session: '' } }, // origin 非 AI 结点
  ]
  const nodes = [
    { id: 'ai1', type: 'ai', data: {} },
    { id: 'ai2', type: 'ai', data: {} },
    { id: 'sticky1', type: 'sticky', data: {} },
    { id: 'n1', type: 'artifact', data: { rel: 'r1' } },
    { id: 'n2', type: 'artifact', data: { rel: 'r2' } },
  ]
  const edges = [{ id: 'e', source: 'ai2', target: 'n1' }]
  assert.equal(hangBackSourceOf(nodes[3], { artifacts, nodes, edges, lastSourceNodeId: 'ai2' }), 'ai1', 'origin 最优先')
  assert.equal(hangBackSourceOf(nodes[4], { artifacts, nodes, edges: [], lastSourceNodeId: 'ai1' }), 'ai1', 'origin 非 AI → last-source 兜底')
})

test('hangBackSourceOf：镜头卡无 rel 无 origin，走连线/last-source 两级', () => {
  const nodes = [
    { id: 'ai1', type: 'ai', data: {} },
    { id: 'R01', type: 'shot', data: { rxx: 'R01' } },
  ]
  assert.equal(hangBackSourceOf(nodes[1], { nodes, edges: [{ source: 'ai1', target: 'R01' }] }), 'ai1')
  assert.equal(hangBackSourceOf(nodes[1], { nodes, edges: [], lastSourceNodeId: 'ai1' }), 'ai1')
  assert.equal(hangBackSourceOf(nodes[1], { nodes, edges: [] }), '', '两级都缺 → 置灰')
})

test('planNodeRightOf：副本 AI 落产物右侧一列（输出列向右生长），碰撞 28px 下移', () => {
  const artifact = { id: 'n1', type: 'artifact', position: { x: 420, y: 100 } }
  assert.deepEqual(planNodeRightOf([artifact], artifact), { x: 740, y: 100 }, '产物右缘 260 + 列距 60，同行起')
  assert.deepEqual(planNodeRightOf([], artifact), { x: 740, y: 100 }, '空画布同口径')
  const blocker = { id: 'ai9', type: 'ai', position: { x: 740, y: 100 } }
  const planned = planNodeRightOf([artifact, blocker], artifact)
  assert.equal(planned.x, 740)
  assert.equal(planned.y > 100, true, '与既有节点同行碰撞则步进下移')
})

test('P19 planNodeRightOf：容器内产物按绝对坐标落位，副本不再软飞', () => {
  // 产物在容器内：position 是相对父组的（20,60），容器在 (900,500)
  const group = { id: 'g1', type: 'group', position: { x: 900, y: 500 } }
  const contained = { id: 'n1', type: 'artifact', position: { x: 20, y: 60 }, parentId: 'g1', data: {} }
  const planned = planNodeRightOf([group, contained], contained)
  // 绝对位 = (920, 560)；右侧一列 = 920 + artifact 宽 260 + 列距 60
  assert.deepEqual(planned, { x: 920 + 260 + 60, y: 560 })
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

test('graph：锁定/颜色标签/折叠 round-trip（S11/M3）——锁定不可拖且删除被挡', () => {
  const canvas = {
    nodes: {
      s1: { kind: 'sticky', text: '上锁', x: 1, y: 2, locked: true, tint: '#e05a5a', collapsed: true },
      s2: { kind: 'sticky', text: '自由', x: 3, y: 4 },
      ai1: { kind: 'ai', instruction: '', x: 5, y: 6, agentPreset: 'ptc' },
    },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes } = deriveFlow(canvas)
  const locked = nodes.find(node => node.id === 's1')
  assert.equal(locked.data.locked, true)
  assert.equal(locked.data.tint, '#e05a5a')
  assert.equal(locked.data.collapsed, true)
  assert.equal(locked.draggable, false, '锁定卡不可拖')
  const free = nodes.find(node => node.id === 's2')
  assert.equal('locked' in free.data, false, '非锁定不写字段')
  assert.equal(free.draggable, undefined, '未锁定不关拖动')
  const ai = nodes.find(node => node.id === 'ai1')
  assert.equal(ai.data.agentPreset, 'ptc', 'AI 预设上卡')
  const back = flowToCanvas(nodes, [], CAMERA, {})
  assert.equal(back.nodes.s1.locked, true)
  assert.equal(back.nodes.s1.tint, '#e05a5a')
  assert.equal(back.nodes.s1.collapsed, true)
  assert.equal(back.nodes.ai1.agentPreset, 'ptc')
  assert.equal('locked' in back.nodes.s2, false, '清空/无标记落盘不残留')
  assert.equal('agentPreset' in back.nodes.s2, false)
})

test('graph：cardWidth round-trip（P23 卡片缩放）——拉宽落盘、缺省不残留、容器尺寸走 style', () => {
  const canvas = {
    nodes: {
      s1: { kind: 'sticky', text: '拉宽', x: 1, y: 2, cardWidth: 480 },
      s2: { kind: 'sticky', text: '默认', x: 3, y: 4 },
      g1: { kind: 'group', title: '容器', x: 5, y: 6, width: 700, height: 420 },
    },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes } = deriveFlow(canvas)
  const widened = nodes.find(node => node.id === 's1')
  assert.equal(widened.data.cardWidth, 480, '拉宽卡宽上卡')
  const plain = nodes.find(node => node.id === 's2')
  assert.equal('cardWidth' in plain.data, false, '缺省不写字段')
  const group = nodes.find(node => node.id === 'g1')
  assert.equal(group.style.width, 700, '容器尺寸走 style（RF group 惯例）')
  assert.equal(group.style.height, 420)
  const back = flowToCanvas(nodes, [], CAMERA, {})
  assert.equal(back.nodes.s1.cardWidth, 480, '拉宽落盘')
  assert.equal('cardWidth' in back.nodes.s2, false, '缺省落盘不残留')
  assert.equal(back.nodes.g1.width, 700, '容器宽往返')
  assert.equal(back.nodes.g1.height, 420, '容器高往返')
})

test('selectDeletable：锁定卡挡回（S11/M3 锁定=不可拖不可删）', () => {
  const nodes = [
    { id: 's1', type: 'sticky', data: { locked: true } },
    { id: 's2', type: 'sticky', data: {} },
    { id: 'ai1', type: 'ai', data: { locked: true } },
    { id: 'ai2', type: 'ai', data: {} },
  ]
  assert.deepEqual(selectDeletable(nodes).map(node => node.id), ['s2', 'ai2'])
})

// ── N1 ① 脏标记：画布变更 → 受影响 AI 卡 ──

const DIRTY_NODES = [
  { id: 'ai1', type: 'ai', data: {} },
  { id: 'ai2', type: 'ai', data: {} },
  { id: 's1', type: 'sticky', data: {} },
  { id: 't1', type: 'text', data: {} },
  { id: 'n1', type: 'artifact', data: { rel: 'r1' } },
  { id: 'R01', type: 'shot', data: { rxx: 'R01' } },
]
const DIRTY_EDGES = [
  { id: 'e1', source: 's1', target: 'ai1' }, // 便签→ai1（入边）
  { id: 'e2', source: 'ai1', target: 'n1' }, // ai1→产物（出边）
  { id: 'e3', source: 'n1', target: 'ai2' }, // 产物→ai2（ai2 的入边）
  { id: 'e4', source: 't1', target: 'n1' },  // 文本→产物（不关联任何 AI）
]

test('dirtyAiIdsOf：出入边都算——改便签点亮下游 AI，改产物点亮两端 AI', () => {
  assert.deepEqual([...dirtyAiIdsOf(['s1'], DIRTY_NODES, DIRTY_EDGES)].sort(), ['ai1'], '改便签 → 它喂的 ai1 亮')
  assert.deepEqual([...dirtyAiIdsOf(['n1'], DIRTY_NODES, DIRTY_EDGES)].sort(), ['ai1', 'ai2'], '改产物 → 上游 ai1（出边）与下游 ai2（入边）都亮')
  assert.deepEqual([...dirtyAiIdsOf(['t1'], DIRTY_NODES, DIRTY_EDGES)], [], '变更元素没连任何 AI → 不亮')
  assert.deepEqual([...dirtyAiIdsOf(['ai1'], DIRTY_NODES, DIRTY_EDGES)], [], '变更元素是 AI 卡自己 → 不点亮自己')
  assert.deepEqual([...dirtyAiIdsOf([], DIRTY_NODES, DIRTY_EDGES)], [], '空变更集合 → 空集')
})

test('dirtyAiIdsOf：边变更传两端 id；删除要配「删除前」的图', () => {
  // 边注改/连线增删：两端都进 changedIds → 两端 AI 卡都亮
  assert.deepEqual([...dirtyAiIdsOf(['s1', 'ai1'], DIRTY_NODES, DIRTY_EDGES)].sort(), ['ai1'])
  // 删除场景：删除前的图还带着 s1→ai1 边 → 算得出关联
  assert.deepEqual([...dirtyAiIdsOf(['s1'], DIRTY_NODES, DIRTY_EDGES)], ['ai1'])
  // 删除落地后的图：边已不在 → 算不出（所以 UI 挂点要在删除前调）
  const afterEdges = DIRTY_EDGES.filter(edge => edge.id !== 'e1')
  assert.deepEqual([...dirtyAiIdsOf(['s1'], DIRTY_NODES, afterEdges)], [])
  // 非 AI 端点过滤：产物/镜头卡不进脏集合
  assert.deepEqual([...dirtyAiIdsOf(['R01'], DIRTY_NODES, [{ id: 'e', source: 'R01', target: 'ai2' }])], ['ai2'])
})

test('canvasDiffOf：节点增删/内容改/边增删/边注改都算变更，位置与选中态不算', () => {
  const prevNodes = [
    { id: 'ai1', type: 'ai', position: { x: 0, y: 0 }, data: { instruction: 'a' } },
    { id: 's1', type: 'sticky', position: { x: 1, y: 1 }, data: { text: '旧' } },
    { id: 'gone', type: 'sticky', position: { x: 2, y: 2 }, data: { text: '将被删' } },
  ]
  const prevEdges = [
    { id: 'e1', source: 's1', target: 'ai1', data: { note: '' } },
    { id: 'e2', source: 'ai1', target: 'n1' },
  ]
  const nextNodes = [
    { id: 'ai1', type: 'ai', position: { x: 99, y: 99 }, selected: true, data: { instruction: 'a' } }, // 只挪位置+选中：不算
    { id: 's1', type: 'sticky', position: { x: 1, y: 1 }, data: { text: '新' } }, // 内容改：算
    { id: 'fresh', type: 'artifact', position: { x: 3, y: 3 }, data: { rel: 'r2' } }, // 新产物：算且归入 addedArtifactIds
  ]
  const nextEdges = [
    { id: 'e1', source: 's1', target: 'ai1', data: { note: '只要前五秒' } }, // 边注改：两端算
    // e2 被删：两端进 removedIds
    { id: 'e3', source: 'ai1', target: 's2' }, // 新增边：两端算
  ]
  const diff = canvasDiffOf(prevNodes, prevEdges, nextNodes, nextEdges)
  assert.equal(diff.changedIds.has('s1'), true, '内容改节点')
  assert.equal(diff.changedIds.has('ai1'), true, 'ai1 位置挪动不算，但边注改/新增边两端把它带进变更')
  assert.equal(diff.changedIds.has('fresh'), true, '新增节点')
  assert.deepEqual([...diff.addedArtifactIds], ['fresh'], '新增产物节点单独归类')
  assert.equal(diff.removedIds.has('gone'), true, '消失节点')
  assert.equal(diff.removedIds.has('n1'), true, '被删边端点进 removedIds')
  assert.equal(diff.removedIds.has('ai1'), true)
  // 纯位置/选中态变化：无任何变更
  const quiet = canvasDiffOf(
    [{ id: 'ai1', type: 'ai', position: { x: 0, y: 0 }, data: { instruction: 'a' } }],
    [],
    [{ id: 'ai1', type: 'ai', position: { x: 5, y: 5 }, selected: true, data: { instruction: 'a' } }],
    [],
  )
  assert.equal(quiet.changedIds.size, 0)
  assert.equal(quiet.removedIds.size, 0)
  assert.equal(quiet.addedArtifactIds.size, 0)
})

test('artifactAuthorIdsOf：origin.nodeId 优先，回退连入边 AI source；空集直通', () => {
  const artifacts = [
    { id: 'v1', rel: 'r1', origin: { nodeId: 'ai1', session: '' } },
    { id: 'v2', rel: 'r2' }, // 无 origin 登记
  ]
  const nodes = [
    { id: 'ai1', type: 'ai', data: {} },
    { id: 'ai2', type: 'ai', data: {} },
    { id: 'fresh1', type: 'artifact', data: { rel: 'r1' } },
    { id: 'fresh2', type: 'artifact', data: { rel: 'r2' } },
  ]
  const edges = [
    { id: 'e1', source: 'ai1', target: 'fresh1' },
    { id: 'e2', source: 'ai2', target: 'fresh2' },
  ]
  const authors = artifactAuthorIdsOf(new Set(['fresh1', 'fresh2']), nodes, artifacts, edges)
  assert.equal(authors.has('ai1'), true, 'origin.nodeId 命中')
  assert.equal(authors.has('ai2'), true, '无 origin 回退连入边 AI source')
  assert.equal(artifactAuthorIdsOf([], nodes, artifacts, edges).size, 0, '空新增集 → 空作者集')
  assert.equal(
    artifactAuthorIdsOf(new Set(['fresh1']), nodes, [{ id: 'v1', rel: 'r1', origin: { nodeId: 'ai9', session: '' } }], edges).has('ai1'),
    true,
    'origin 指向已删 AI → 回退连入边',
  )
})

test('annotationChangedNodeIds：产物批注映射产物卡、逐字稿批注映射镜头卡，删/解决也算', () => {
  const anno = (id, artifactId, start, value, resolved = false) => ({
    id,
    target: { artifactId, selector: { start, exact: '', prefix: '', suffix: '' } },
    body: { type: '评', value, created: 'x', creator: 'human' },
    resolved,
  })
  const episode = {
    script: { rows: [{ no: 'R01' }, { no: 'R02' }] },
    artifacts: [{ id: 'v1', rel: 'r1' }],
  }
  const nodes = [
    { id: 'n1', type: 'artifact', data: { rel: 'r1' } },
    { id: 'R01', type: 'shot', data: { rxx: 'R01' } },
  ]
  const prev = [anno('a1', 'v1', 1, '旧文案'), anno('a2', '', 1, '镜头批注')]
  // 新增产物批注 + 逐字稿批注换句号
  const next = [anno('a1', 'v1', 2, '旧文案'), anno('a2', '', 1, '镜头批注'), anno('a3', 'v1', 3, '新批注')]
  const ids = annotationChangedNodeIds(prev, next, episode, nodes)
  assert.equal(ids.has('n1'), true, '产物批注增/改 → 产物卡')
  // 解决翻转：旧态消失 + 新态出现 → 同一节点
  const resolved = annotationChangedNodeIds([anno('a1', 'v1', 1, 'x')], [anno('a1', 'v1', 1, 'x', true)], episode, nodes)
  assert.deepEqual([...resolved], ['n1'])
  // 删除批注：旧态指纹消失 → 节点亮
  const removed = annotationChangedNodeIds([anno('a2', '', 1, '镜头批注')], [], episode, nodes)
  assert.deepEqual([...removed], ['R01'], '逐字稿批注删 → 镜头卡 R01')
  // 无变化 → 空集；越界句号/未登记产物 → 过滤
  assert.equal(annotationChangedNodeIds(prev, prev, episode, nodes).size, 0)
  const filtered = annotationChangedNodeIds([], [anno('a9', '', 99, '越界'), anno('a8', 'ghost', 1, '未登记产物')], episode, nodes)
  assert.equal(filtered.size, 0)
})

// ── B15 画面设计引文批注：target.rxx 直指镜头卡 ──
test('annotationChangedNodeIds：设计引文批注（target.rxx）直映镜头卡', () => {
  const annoRxx = (id, rxx, value) => ({
    id,
    target: { artifactId: '', rxx, selector: { start: 1, exact: '主体居中', prefix: '', suffix: '' } },
    body: { type: '评', value, created: 'x', creator: 'human' },
    resolved: false,
  })
  const episode = { script: { rows: [{ no: 'R01' }] }, artifacts: [] }
  const nodes = [{ id: 'R01', type: 'shot', data: { rxx: 'R01' } }]
  const ids = annotationChangedNodeIds([], [annoRxx('ad1', 'R01', '有点突兀')], episode, nodes)
  assert.deepEqual([...ids], ['R01'], '设计批注增 → 镜头卡 R01 亮脏点')
})

// ── B4 两轴缩放：cardHeight 全链路往返 ──
test('B4 cardHeight：deriveFlow 上卡 + flowToCanvas 落盘往返；未拖高度保持自适应（不残留）', () => {
  const canvas = {
    nodes: {
      ar1: { kind: 'artifact', art: 'text', title: 'A', rel: 'r1', x: 0, y: 0, cardWidth: 420, cardHeight: 300 },
      t1: { kind: 'text', text: 'x', x: 500, y: 0, cardWidth: 260 },
    },
    edges: [], positions: {}, camera: CAMERA,
  }
  const { nodes } = deriveFlow(canvas)
  const ar = nodes.find(node => node.id === 'ar1')
  assert.equal(ar.data.cardWidth, 420)
  assert.equal(ar.data.cardHeight, 300, 'cardHeight 上卡')
  const t = nodes.find(node => node.id === 't1')
  assert.equal(t.data.cardHeight, undefined, '未拖高度的卡无 cardHeight（内容自适应）')
  const doc = flowToCanvas(nodes, [], CAMERA, {})
  assert.equal(doc.nodes.ar1.cardWidth, 420)
  assert.equal(doc.nodes.ar1.cardHeight, 300, 'cardHeight 落盘往返')
  assert.equal(doc.nodes.t1.cardHeight, undefined, '无 cardHeight 不落盘（round-trip 不残留）')
})

// ── B9 边渲染分组：edgeZoneOf 纯函数 ──
test('B9 edgeZoneOf：同容器=inside、恰好一端在容器=cross、都在容器外=outside', () => {
  const nodes = [
    { id: 'g1', type: 'group', data: {} },
    { id: 'm1', type: 'artifact', parentId: 'g1', data: {} },
    { id: 'm2', type: 'artifact', parentId: 'g1', data: {} },
    { id: 'free1', type: 'ai', data: {} },
  ]
  assert.equal(edgeZoneOf({ source: 'm1', target: 'm2' }, nodes), 'inside', '两端同容器')
  assert.equal(edgeZoneOf({ source: 'free1', target: 'm1' }, nodes), 'cross', '跨容器（外→内）')
  assert.equal(edgeZoneOf({ source: 'm2', target: 'free1' }, nodes), 'cross', '跨容器（内→外）')
  assert.equal(edgeZoneOf({ source: 'free1', target: 'free1' }, nodes), 'outside')
  assert.equal(edgeZoneOf(null, nodes), 'outside', '空边不炸')
  // deriveFlow 给跨容器边降透明（视觉降噪），同容器/外部边不带样式覆盖
  const canvas = {
    nodes: {
      g1: { kind: 'group', title: '容器', members: ['m1', 'm2'], x: 0, y: 0, width: 600, height: 400 },
      m1: { kind: 'artifact', art: 'text', title: 'A', rel: 'r1', parentId: 'g1', x: 40, y: 40 },
      free1: { kind: 'ai', instruction: '', x: 800, y: 0 },
    },
    edges: [
      { from: 'free1', to: 'm1', seq: 0 },
      { from: 'm1', to: 'free1', seq: 1 },
    ],
    positions: {}, camera: CAMERA,
  }
  const flow = deriveFlow(canvas)
  const cross = flow.edges.find(edge => edge.id === 'e:free1->m1')
  assert.equal(cross.style.opacity, 0.5, '跨容器边降透明（xyflow 边层在节点层下，容器体实色后只露头尾）')
  const back = flow.edges.find(edge => edge.id === 'e:m1->free1')
  assert.equal(back.style.opacity, 0.5, '反方向跨容器边同样降透明')
})

// ── B10 软飞：落位护栏与悬空 parentId ──
test('B10 planNodeRightOf：NaN/undefined 坐标归零、超限坐标钳回 COORD_LIMIT（不甩出极远）', () => {
  const nodes = [
    { id: 'src', type: 'artifact', position: { x: Number.NaN, y: Number.NaN }, data: {} },
    { id: 'far', type: 'artifact', position: { x: 9e9, y: -9e9 }, data: {} },
  ]
  const plan = planNodeRightOf(nodes, nodes[0])
  assert.equal(Number.isFinite(plan.x), true, 'NaN 源不产出 NaN 坐标')
  assert.equal(Number.isFinite(plan.y), true)
  const planFar = planNodeRightOf(nodes, nodes[1])
  assert.ok(Math.abs(planFar.x) <= 100000 + 400, `超限被钳回合理域（实际 ${planFar.x}）`)
  assert.ok(Math.abs(planFar.y) <= 100000 + 6000, `超限 y 被钳回（实际 ${planFar.y}）`)
})

test('B10 deriveFlow：悬空 parentId 不上卡（父容器已删=成员按根节点渲染，不再位置错乱）', () => {
  const canvas = {
    nodes: {
      g1: { kind: 'group', title: '容器', members: ['m1'], x: 100, y: 100, width: 400, height: 300 },
      m1: { kind: 'sticky', text: '成员', parentId: 'g1', x: 40, y: 40 },
      orphan: { kind: 'sticky', text: '孤儿', parentId: 'ghost-group', x: 40, y: 40 },
    },
    edges: [], positions: {}, camera: CAMERA,
  }
  const { nodes } = deriveFlow(canvas)
  const member = nodes.find(node => node.id === 'm1')
  assert.equal(member.parentId, 'g1', '父容器存在时照常挂 parentId')
  const orphan = nodes.find(node => node.id === 'orphan')
  assert.equal(orphan.parentId, undefined, '父容器不存在=悬空引用不上卡')
  assert.equal(orphan.extent, undefined)
})
