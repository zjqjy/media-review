import test from 'node:test'
import assert from 'node:assert/strict'
import { buildGraphCard, collectAiMaterials, lineageChainOf, relPathUnder } from '../client/src/bridge.js'

test('collectAiMaterials：便签/文本纳入素材（类型徽章前缀），80 字截断与空便签占位', async () => {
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
  const { perInput, promptMaterials, skipped } = await collectAiMaterials({ id: 'ai1', nodes, edges, episode })
  assert.equal(promptMaterials.length, 3)
  assert.equal(promptMaterials[0], `[便签] ${'记'.repeat(80)}`)
  assert.equal(promptMaterials[1], '[文本] 文本内容')
  assert.equal(promptMaterials[2], '[便签] （空）')
  assert.equal(skipped, 0)
  // 输入全貌 perInput：便签/文本浮层给全文（prompt 行保持 80 字截断）
  assert.equal(perInput[1].kind, '文本')
  assert.equal(perInput[1].body, '文本内容')
})

test('collectAiMaterials：媒体素材路径行带类型说明', async () => {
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
  const { perInput, promptMaterials, skipped } = await collectAiMaterials({ id: 'ai1', nodes, edges, episode })
  assert.deepEqual(promptMaterials, ['[素材] 开场视频.mp4 · F:\\素材库\\开场视频.mp4（视频素材：AI 收到的是路径，无法直接读取画面内容）'])
  assert.equal(skipped, 1)
  assert.equal(perInput[0].isMedia, true)
})

test('collectAiMaterials：容器展开成员并带标题前缀；直连成员也带前缀；图片素材附查看提示', async () => {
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
  const { promptMaterials, skipped } = await collectAiMaterials({ id: 'ai1', nodes, edges, episode })
  assert.deepEqual(promptMaterials, [
    '[容器 1] [便签] 组内便签',
    '[容器 1] [文本] 组内文本',
    '[素材] 配音.mp3 · F:\\素材\\配音.mp3（音频素材：内容未内联。若需理解内容，先用 media skill 的转录工具（whisper）得到文字再看，不要凭路径猜内容）',
  ])
  assert.equal(skipped, 0)

  const direct = await collectAiMaterials({
    id: 'ai1',
    nodes,
    edges: [{ source: 'asset1', target: 'ai1' }],
    episode,
  })
  assert.deepEqual(direct.promptMaterials, ['[容器 1] [素材] 海报.png · F:\\素材\\海报.png（图片素材：AI 收到的是路径，可用 Read 工具查看图片内容）'])
})

test('collectAiMaterials：镜头组/成品段/未知混合', async () => {
  const episode = {
    script: { rows: [{ no: 'R01', voice: '口播词' }] },
    cards: { R01: { design: '设计稿' } },
    // S11/M1 W3C 形状：artifactId=''=本期逐字稿，start=1 映射回 R01
    annotations: [{
      id: 'a1',
      target: { artifactId: '', selector: { start: 1, exact: 'q', prefix: '', suffix: '' } },
      body: { type: '评', value: 't', created: '2026-11-28T00:00:00.000Z', creator: 'human' },
      resolved: false,
    }],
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
  const { promptMaterials, skipped } = await collectAiMaterials({ id: 'ai1', nodes, edges, episode })
  assert.equal(promptMaterials.length, 2)
  assert.match(promptMaterials[0], /\[R01\] 口播：口播词/)
  assert.match(promptMaterials[0], /画面设计：设计稿/)
  assert.match(promptMaterials[0], /未决批注：\n\[评\] t/)
  assert.equal(promptMaterials[1], '[R01] 成品段')
  assert.equal(skipped, 1)
})

test('collectAiMaterials：项目内 .md 文本素材全文内联（prompt 行与 perInput 同源）', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, text: async () => '这是全文' })
  try {
    const { perInput, promptMaterials } = await collectAiMaterials({
      id: 'ai1',
      nodes: [
        { id: 'ai1', type: 'ai', data: {} },
        { id: 'a1', type: 'asset', data: { path: 'D:\\proj\\docs\\笔记.md' } },
      ],
      edges: [{ source: 'a1', target: 'ai1' }],
      episode: { script: { rows: [] }, cards: {}, annotations: [] },
      cwd: 'D:\\proj',
    })
    assert.equal(promptMaterials[0], '[素材] 笔记.md · 全文:\n这是全文')
    assert.equal(perInput[0].kind, '素材')
    assert.equal(perInput[0].body, '这是全文')
    assert.equal(perInput[0].isMedia, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('collectAiMaterials：文本素材不在项目下/读取失败回退路径行', async () => {
  const episode = { script: { rows: [] }, cards: {}, annotations: [] }
  const nodes = [
    { id: 'ai1', type: 'ai', data: {} },
    { id: 'a1', type: 'asset', data: { path: 'F:\\素材库\\笔记.md' } },
  ]
  const edges = [{ source: 'a1', target: 'ai1' }]
  const { perInput, promptMaterials } = await collectAiMaterials({ id: 'ai1', nodes, edges, episode, cwd: 'D:\\proj' })
  assert.match(promptMaterials[0], /^\[素材\] 笔记\.md · F:\\素材库\\笔记\.md（读取失败，仅路径）$/)
  assert.equal(perInput[0].body, 'F:\\素材库\\笔记.md')
  assert.equal(perInput[0].isMedia, false)
})

test('collectAiMaterials：产物连回 AI 作输入——文本产物全文内联（上轮输出徽章），不再 skip', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, text: async () => '上一轮的宣传语全文' })
  try {
    const { perInput, promptMaterials, skipped } = await collectAiMaterials({
      id: 'ai1',
      nodes: [
        { id: 'ai1', type: 'ai', data: {} },
        { id: 'n1', type: 'artifact', data: { art: 'text', title: '宣传语', rel: '02_AI产出/t1/v1.md' } },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'ai1' }],
      episode: { script: { rows: [] }, cards: {}, annotations: [] },
      cwd: 'D:\proj',
    })
    assert.equal(skipped, 0, 'artifact 路不再 skip')
    assert.equal(promptMaterials[0], '[上轮输出] 宣传语 · 全文:\n上一轮的宣传语全文')
    assert.equal(perInput[0].kind, '上轮输出')
    assert.equal(perInput[0].title, '宣传语')
    assert.equal(perInput[0].body, '上一轮的宣传语全文')
    assert.equal(perInput[0].isMedia, false)
    assert.equal(perInput[0].edgeId, 'e1', 'perInput 带边 id（per-wire 本路要求对齐用）')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('collectAiMaterials：媒体产物作输入给路径行带类型说明；读取失败回退路径', async () => {
  const episode = { script: { rows: [] }, cards: {}, annotations: [] }
  const nodes = [
    { id: 'ai1', type: 'ai', data: {} },
    { id: 'n1', type: 'artifact', data: { art: 'video', title: '宣传片', rel: '02_AI产出/t1/v1.mp4' } },
    { id: 'n2', type: 'artifact', data: { art: 'text', title: '旧文案', rel: '02_AI产出/t2/v2.md' } },
  ]
  const edges = [
    { source: 'n1', target: 'ai1' },
    { source: 'n2', target: 'ai1' },
  ]
  const { perInput, promptMaterials } = await collectAiMaterials({ id: 'ai1', nodes, edges, episode, cwd: 'D:\proj' })
  assert.equal(promptMaterials[0], '[上轮输出] 宣传片 · 02_AI产出/t1/v1.mp4（视频素材：AI 收到的是路径，无法直接读取画面内容）')
  assert.equal(perInput[0].isMedia, true)
  assert.match(promptMaterials[1], /^\[上轮输出\] 旧文案 · 02_AI产出\/t2\/v2\.md（读取失败，仅路径）$/, '文本产物读失败回退路径行')
  assert.equal(perInput[1].isMedia, false)
})

test('collectAiMaterials：产物批注自动变本路要求（annoNote 挂 perInput，S11/M2 挂回自动带）', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, text: async () => 'v1 全文' })
  try {
    const episode = {
      script: { rows: [] },
      cards: {},
      artifacts: [
        { id: 'v1', kind: 'text', title: '逐字稿 v1', rel: '02_AI产出/t1/v1.md', turn: 't1', origin: { nodeId: 'ai1', session: '' }, createdAt: 'x' },
      ],
      annotations: [
        { id: 'a1', target: { artifactId: 'v1', selector: { start: 1, exact: '', prefix: '', suffix: '' } }, body: { type: '亮', value: '钩子保留', created: 'x', creator: 'human' }, resolved: false },
        { id: 'a2', target: { artifactId: 'v1', selector: { start: 3, exact: '', prefix: '', suffix: '' } }, body: { type: '换', value: '表格停留加长到9s', created: 'x', creator: 'human' }, resolved: true },
        { id: 'a3', target: { artifactId: 'other', selector: { start: 2, exact: '', prefix: '', suffix: '' } }, body: { type: '评', value: '别的产物', created: 'x', creator: 'human' }, resolved: false },
      ],
    }
    const { perInput } = await collectAiMaterials({
      id: 'ai1',
      nodes: [
        { id: 'ai1', type: 'ai', data: {} },
        { id: 'n1', type: 'artifact', data: { art: 'text', title: '逐字稿 v1', rel: '02_AI产出/t1/v1.md' } },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'ai1' }],
      episode,
      cwd: 'D:\\proj',
    })
    assert.equal(perInput[0].annoNote, '批注×1：S1✨钩子保留', 'resolved/异产物批注不进摘要，按句号排序')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('collectAiMaterials：产物无批注时 annoNote 为空串（不占本路要求）', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, text: async () => 'v1 全文' })
  try {
    const { perInput } = await collectAiMaterials({
      id: 'ai1',
      nodes: [
        { id: 'ai1', type: 'ai', data: {} },
        { id: 'n1', type: 'artifact', data: { art: 'text', title: '宣传语', rel: '02_AI产出/t1/v1.md' } },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'ai1' }],
      episode: { script: { rows: [] }, cards: {}, artifacts: [], annotations: [] },
      cwd: 'D:\\proj',
    })
    assert.equal(perInput[0].annoNote, '')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('relPathUnder：项目内绝对路径（两种分隔符/大小写）归一为相对路径，项目外回 null', () => {
  assert.equal(relPathUnder('D:\\proj', 'D:\\proj\\01_素材\\a.mp4'), '01_素材/a.mp4')
  assert.equal(relPathUnder('D:\\proj\\', 'D:/proj/01_素材/a.mp4'), '01_素材/a.mp4')
  assert.equal(relPathUnder('D:\\Proj', 'd:\\proj\\b.md'), 'b.md', 'Windows 盘符大小写不敏感')
  assert.equal(relPathUnder('D:\\proj', 'E:\\other\\a.mp4'), null)
  assert.equal(relPathUnder('D:\\proj', 'D:\\project\\a.mp4'), null, '前缀目录名部分重合不算在内')
  assert.equal(relPathUnder('D:\\proj', '01_素材/a.mp4'), '01_素材/a.mp4', '已相对路径直接透传')
  assert.equal(relPathUnder('', 'D:\\proj\\a.mp4'), null)
  assert.equal(relPathUnder('D:\\proj', ''), null)
})

test('collectAiMaterials：素材备注（A2）拼进媒体素材路末尾，输入全貌浮层同源可见', async () => {
  const episode = { script: { rows: [] }, cards: {}, annotations: [] }
  const nodes = [
    { id: 'ai1', type: 'ai', data: {} },
    { id: 'a1', type: 'asset', data: { path: 'F:\\素材\\开场视频.mp4', note: ' 前 3 秒要压暗  ' } },
    { id: 'a2', type: 'asset', data: { path: 'F:\\素材\\配音.mp3' } },
  ]
  const edges = [
    { source: 'a1', target: 'ai1' },
    { source: 'a2', target: 'ai1' },
  ]
  const { perInput, promptMaterials } = await collectAiMaterials({ id: 'ai1', nodes, edges, episode })
  assert.equal(
    promptMaterials[0],
    '[素材] 开场视频.mp4 · F:\\素材\\开场视频.mp4（视频素材：AI 收到的是路径，无法直接读取画面内容）\n素材备注：前 3 秒要压暗',
    '备注 trim 后拼在行末',
  )
  assert.equal(promptMaterials[1].includes('素材备注'), false, '空备注不拼段')
  assert.equal(perInput[0].body.endsWith('\n素材备注：前 3 秒要压暗'), true, '浮层卡 body 末尾同源')
  assert.equal(perInput[1].body.includes('素材备注'), false)
})

test('collectAiMaterials：文本素材全文内联时备注拼在全文后（不吞正文）', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, text: async () => '调研笔记正文' })
  try {
    const { perInput, promptMaterials } = await collectAiMaterials({
      id: 'ai1',
      nodes: [
        { id: 'ai1', type: 'ai', data: {} },
        { id: 'a1', type: 'asset', data: { path: 'D:\\proj\\docs\\笔记.md', note: '重点看第三节' } },
      ],
      edges: [{ source: 'a1', target: 'ai1' }],
      episode: { script: { rows: [] }, cards: {}, annotations: [] },
      cwd: 'D:\\proj',
    })
    assert.equal(promptMaterials[0], '[素材] 笔记.md · 全文:\n调研笔记正文\n素材备注：重点看第三节')
    assert.equal(perInput[0].body, '调研笔记正文\n素材备注：重点看第三节')
    assert.equal(perInput[0].isMedia, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

// ── N1 ② 图卡段：发送前现拉的画布邻域快照 ──

test('lineageChainOf：derivedFrom 链上溯成「v3←v2←v1」；未登记/无派生回空串', () => {
  const artifacts = [
    { id: 'v1', rel: 'r1' },
    { id: 'v2', rel: 'r2', derivedFrom: 'v1' },
    { id: 'v3', rel: 'r3', derivedFrom: 'v2' },
  ]
  assert.equal(lineageChainOf('r3', artifacts), 'v3←v2←v1')
  assert.equal(lineageChainOf('r1', artifacts), 'v1', '首版只有自己')
  assert.equal(lineageChainOf('r9', artifacts), '', '未登记的 rel')
  assert.equal(lineageChainOf('', artifacts), '')
  assert.equal(lineageChainOf('r1', []), '')
})

test('buildGraphCard：链上位置（上游 AI→本卡→下游一行）+每路输入摘要+谱系+其余节点清单', () => {
  const nodes = [
    { id: 'ai2', type: 'ai', data: { instruction: '润色' } },
    { id: 'ai1', type: 'ai', data: { instruction: '拆钩子' } },
    { id: 's1', type: 'sticky', data: { text: '记一笔' } },
    { id: 'n1', type: 'artifact', data: { art: 'text', title: '宣传语', rel: '02_AI产出/t1/v2.md' } },
    { id: 'n2', type: 'artifact', data: { art: 'text', title: '逐字稿 v2', rel: '02_AI产出/t2/v2.md' } },
    { id: 'asset1', type: 'asset', data: { path: 'F:\\素材\\海报.png' } },
    { id: 'R01', type: 'shot', data: { rxx: 'R01' } },
    { id: 'g1', type: 'group', data: { title: '容器 1', members: ['s1'] } },
  ]
  const edges = [
    { id: 'e1', source: 's1', target: 'ai1' },
    { id: 'e2', source: 'ai2', target: 'ai1' },
    { id: 'e3', source: 'ai1', target: 'n1' },
    { id: 'e4', source: 'ai1', target: 'n2' },
  ]
  const perInput = [
    { edgeId: 'e1', kind: '便签', title: '记一笔', body: '记一笔', isMedia: false, sourceId: 's1', lineage: '' },
    {
      edgeId: 'e2',
      kind: '上轮输出',
      title: '润色稿',
      body: '上一轮的润色全文',
      isMedia: false,
      sourceId: 'ai2',
      lineage: '',
    },
  ]
  const artifacts = [
    { id: 'v1', rel: '02_AI产出/t1/v1.md' },
    { id: 'v2', rel: '02_AI产出/t1/v2.md', derivedFrom: 'v1' },
  ]
  const text = buildGraphCard({ nodeId: 'ai1', nodes, edges, perInput, artifacts })
  assert.match(text, /^【图卡】链上位置：ai2 → ai1 → n1·宣传语、n2·逐字稿 v2$/m, '位置行：上游 AI→本卡→下游（一行）')
  assert.match(text, /^1\. 便签 · 记一笔 — 记一笔$/m, '输入行：kind+标题+摘要')
  assert.match(text, /^2\. 上轮输出 · 润色稿 — 上一轮的润色全文$/m)
  assert.match(text, /^画布其余节点：共 3 个（素材×1 · 镜头×1 · 容器×1）；全貌用 studio_get_canvas 查询，勿凭记忆猜$/m, '其余节点：P37 瘦身为类型统计+指路（排除本卡与输入路/上下游）')
})

test('buildGraphCard：产物输入行带谱系链；无派生产物不写谱系', () => {
  const nodes = [
    { id: 'ai1', type: 'ai', data: {} },
    { id: 'n1', type: 'artifact', data: { art: 'text', title: '逐字稿', rel: 'r3' } },
    { id: 'n2', type: 'artifact', data: { art: 'text', title: '首版产物', rel: 'r1' } },
  ]
  const edges = [{ id: 'e1', source: 'n1', target: 'ai1' }, { id: 'e2', source: 'n2', target: 'ai1' }]
  const perInput = [
    { edgeId: 'e1', kind: '上轮输出', title: '逐字稿', body: '全文', isMedia: false, sourceId: 'n1', lineage: 'v3←v2←v1' },
    { edgeId: 'e2', kind: '上轮输出', title: '首版产物', body: 'F:\\x.mp4 路径行', isMedia: true, sourceId: 'n2', lineage: '' },
  ]
  const artifacts = [
    { id: 'v1', rel: 'r1' },
    { id: 'v2', rel: 'r2', derivedFrom: 'v1' },
    { id: 'v3', rel: 'r3', derivedFrom: 'v2' },
  ]
  const text = buildGraphCard({ nodeId: 'ai1', nodes, edges, perInput, artifacts })
  assert.match(text, /1\. 上轮输出 · 逐字稿 — 全文 — 谱系：v3←v2←v1$/m, '谱系链随路展示')
  assert.equal(text.includes('2. 上轮输出 · 首版产物 — F:\\x.mp4 路径行 — 谱系'), false, '空谱系不写谱系小节')
  assert.match(text, /2\. 上轮输出 · 首版产物 — F:\\x\.mp4 路径行$/m)
})

test('buildGraphCard：输入摘要 200 字截断带省略号；无输入写「（无）」；下游为空写「（无下游）」', () => {
  const nodes = [{ id: 'ai1', type: 'ai', data: {} }]
  const perInput = [{ edgeId: 'e', kind: '便签', title: '长便签', body: '记'.repeat(300), isMedia: false, sourceId: 's1', lineage: '' }]
  const text = buildGraphCard({ nodeId: 'ai1', nodes, edges: [], perInput, artifacts: [] })
  assert.ok(text.includes(`${'记'.repeat(199)}…`), '文本摘要 200 字截断（199+省略号）')
  assert.equal(text.includes('画布其余节点'), true)
  const noInput = buildGraphCard({ nodeId: 'ai1', nodes, edges: [], perInput: [], artifacts: [] })
  assert.match(noInput, /^【图卡】链上位置：（无上游 AI） → ai1 → （无下游）$/m)
  assert.match(noInput, /^连线输入：（无）$/m)
})

test('buildGraphCard：空画布边界——本卡不在画布回空串（组装链跳过该段）；其余节点统计计数', () => {
  assert.equal(buildGraphCard({ nodeId: 'ai1', nodes: [], edges: [], perInput: [], artifacts: [] }), '')
  assert.equal(buildGraphCard({ nodeId: 'ghost', nodes: [{ id: 'ai1', type: 'ai', data: {} }], edges: [], perInput: [], artifacts: [] }), '')
  // P37 其余节点改统计口径：不逐个列标题，给总数+类型分布
  const many = Array.from({ length: 25 }, (_, index) => ({ id: `s${index + 1}`, type: 'sticky', data: { text: `便签${index + 1}` } }))
  const text = buildGraphCard({ nodeId: 'ai1', nodes: [{ id: 'ai1', type: 'ai', data: {} }, ...many], edges: [], perInput: [], artifacts: [] })
  assert.match(text, /画布其余节点：共 25 个（便签×25）；全貌用 studio_get_canvas 查询，勿凭记忆猜$/m)
  assert.equal((text.match(/便签\d+/g) ?? []).length, 0, '不再逐个列标题（防包裹膨胀）')
})

test('collectAiMaterials：回传 graphCard（邻域快照随组装链）且 perInput 带 sourceId/lineage', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, text: async () => '上一轮全文' })
  try {
    const episode = {
      script: { rows: [] },
      cards: {},
      annotations: [],
      artifacts: [
        { id: 'v1', kind: 'text', title: '宣传语 v1', rel: '02_AI产出/t1/v1.md', turn: 't1', origin: { nodeId: 'ai1', session: '' }, createdAt: 'x' },
        { id: 'v2', kind: 'text', title: '宣传语 v2', rel: '02_AI产出/t2/v2.md', turn: 't2', derivedFrom: 'v1', origin: { nodeId: 'ai1', session: '' }, createdAt: 'y' },
      ],
    }
    const nodes = [
      { id: 'ai1', type: 'ai', data: {} },
      { id: 's1', type: 'sticky', data: { text: '记一笔' } },
      { id: 'n1', type: 'artifact', data: { art: 'text', title: '宣传语 v2', rel: '02_AI产出/t2/v2.md' } },
      { id: 'asset1', type: 'asset', data: { path: 'F:\\素材\\海报.png' } },
    ]
    const edges = [
      { id: 'e1', source: 's1', target: 'ai1' },
      { id: 'e2', source: 'n1', target: 'ai1' },
      { id: 'e3', source: 'ai1', target: 'n1' },
    ]
    const { graphCard, perInput } = await collectAiMaterials({ id: 'ai1', nodes, edges, episode, cwd: 'D:\\proj' })
    assert.equal(typeof graphCard, 'string')
    assert.match(graphCard, /^【图卡】链上位置：（无上游 AI） → ai1 → n1·宣传语 v2$/m, '现拉的下游含本卡产物')
    assert.match(graphCard, /2\. 上轮输出 · 宣传语 v2 — 上一轮全文 — 谱系：v2←v1$/m, '产物路带谱系链')
    assert.match(graphCard, /画布其余节点：共 1 个（素材×1）；全貌用 studio_get_canvas 查询，勿凭记忆猜$/m, '其余统计排除直连输入路（便签/产物）')
    assert.equal(perInput[0].sourceId, 's1', 'perInput 带 sourceId')
    assert.equal(perInput[0].lineage, '', '非产物路谱系为空串')
    assert.equal(perInput[1].sourceId, 'n1')
    assert.equal(perInput[1].lineage, 'v2←v1', '产物路谱系链随 perInput')
  } finally {
    globalThis.fetch = originalFetch
  }
})
