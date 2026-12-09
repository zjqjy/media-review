import test from 'node:test'
import assert from 'node:assert/strict'
import { annotationsNoteOf, annotationsOfRxx, buildAiNodePrompt, buildCardPrompt, compactTextBody, formatAnnotation, INLINE_PREVIEW_CHARS, INLINE_TEXT_LIMIT, mergeWireNote, MAX_PROMPT, pendingAnnotationsOf, stageBoundarySectionOf } from '../client/src/bridge.js'
import { STAGE_PACKS, GENERIC_STAGE_PACK } from '../lib/stage_packs.js'

// ── B2 拼包瘦身：compactTextBody 阈值内联 ──
test('compactTextBody：短文原样返回（不添指路行）', () => {
  const small = '一句话要求：改一下标题'
  assert.equal(compactTextBody(small, '需要全文时读文件 x.md'), small)
  assert.equal(compactTextBody('', 'hint'), '')
  assert.equal(compactTextBody(null, 'hint'), null)
})

test('compactTextBody：超阈值转 240 字预览 + 字数 + 指路行', () => {
  const big = '甲'.repeat(2000)
  const out = compactTextBody(big, '需要全文时读产物文件 02_AI产出/t1/a1.md')
  assert.ok(out.startsWith('甲'.repeat(INLINE_PREVIEW_CHARS)), '预览取前 240 字')
  assert.ok(out.includes('…'), '预览带省略号')
  assert.ok(out.includes(`全文约 ${big.length} 字未内联`), '标注真实字数')
  assert.ok(out.includes('需要全文时读产物文件 02_AI产出/t1/a1.md'), '指路行原样带上')
  assert.ok(out.length < 500, `瘦身后远小于原文（${out.length} < 500）`)
  const boundary = '乙'.repeat(INLINE_TEXT_LIMIT)
  assert.equal(compactTextBody(boundary, 'hint'), boundary, `恰好 ${INLINE_TEXT_LIMIT} 字仍全文内联`)
})

test('buildCardPrompt：{cwd} token 与尾部项目目录行', () => {
  const episode = {
    promptTemplate: '给 R{no} 做画面设计，工作目录 {cwd}。批注：{annotations}',
    script: { rows: [{ no: 'R01', voice: '口播' }] },
  }
  const text = buildCardPrompt({
    episode,
    row: episode.script.rows[0],
    card: null,
    annotations: [],
    projectCwd: 'F:\\workspace\\emedai',
  })
  assert.ok(text.includes('工作目录 F:\\workspace\\emedai'), text)
  assert.ok(text.endsWith('\n项目目录：F:\\workspace\\emedai'), '尾部应为固定项目目录行')
  assert.ok(text.includes('请用 studio_write_card 工具回写 R01 的画面设计'))
})

test('buildCardPrompt：无 projectCwd 省略目录行；截断不吞目录行', () => {
  const episode = { promptTemplate: '长'.repeat(MAX_PROMPT + 100), script: { rows: [{ no: 'R01', voice: 'v' }] } }
  const without = buildCardPrompt({ episode, row: episode.script.rows[0], card: null, annotations: [], projectCwd: '' })
  assert.ok(!without.includes('项目目录：'))
  assert.ok(without.length <= MAX_PROMPT)
  const withCwd = buildCardPrompt({
    episode,
    row: episode.script.rows[0],
    card: null,
    annotations: [],
    projectCwd: 'F:\\emedai',
  })
  assert.ok(withCwd.length > MAX_PROMPT, '目录行豁免截断')
  assert.ok(withCwd.endsWith('\n项目目录：F:\\emedai'))
})

test('buildAiNodePrompt：素材清单与尾部项目目录行', () => {
  const text = buildAiNodePrompt({
    instruction: '剪成 15s',
    materials: ['[素材] a.mp4 · F:\\a.mp4'],
    skipped: 1,
    projectCwd: 'F:\\emedai',
  })
  assert.ok(text.includes('引用素材（按连线顺序）：\n1. [素材] a.mp4 · F:\\a.mp4'))
  assert.ok(text.includes('（未知节点已略过）'))
  assert.ok(text.endsWith('\n项目目录：F:\\emedai'))
})

test('buildAiNodePrompt：技能行注入素材清单之前', () => {
  const text = buildAiNodePrompt({
    instruction: '做三画幅封面',
    materials: ['[R01] 成品段'],
    skipped: 0,
    projectCwd: 'F:\\emedai',
    skill: { id: 'media:cover', hint: '成片三画幅封面直出（B站/竖屏/横屏）' },
  })
  const skillIndex = text.indexOf('【技能指令】处理本任务时使用技能 media:cover：成片三画幅封面直出（B站/竖屏/横屏）')
  const materialIndex = text.indexOf('引用素材（按连线顺序）')
  assert.ok(skillIndex > 0, '技能行应存在')
  assert.ok(skillIndex < materialIndex, '技能行应在素材清单之前')
})

test('buildAiNodePrompt：无 hint 只写 id；无 skill 不注入', () => {
  const withId = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0, skill: { id: 'media:cut' } })
  assert.ok(withId.includes('【技能指令】处理本任务时使用技能 media:cut'))
  assert.ok(!withId.includes('media:cut：'))
  const without = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0 })
  assert.ok(!without.includes('【技能指令】'))
})

test('buildAiNodePrompt：结构化 wires——【总要求】+每路输入块（本路要求有则写）', () => {
  const text = buildAiNodePrompt({
    instruction: '剪成 15s',
    materials: ['x'],
    wires: [
      { kind: '素材', title: 'a.mp4', body: '[素材] a.mp4 · F:\a.mp4', note: '只要前五秒' },
      { kind: '上轮输出', title: '宣传语', body: '[上轮输出] 宣传语 · 全文:\n第一版', note: '  ' },
    ],
    skipped: 0,
    projectCwd: 'F:\emedai',
  })
  assert.ok(text.startsWith('【总要求】剪成 15s'), '总要求段领头')
  assert.ok(text.includes('【输入1 · 素材 · a.mp4 · 本路要求:只要前五秒】\n[素材] a.mp4 · F:\a.mp4'))
  assert.ok(text.includes('【输入2 · 上轮输出 · 宣传语】\n[上轮输出]'), '空白本路要求不写小节')
  assert.ok(!text.includes('引用素材（按连线顺序）'), '结构化路径不走扁平行清单')
  assert.ok(text.endsWith('\n项目目录：F:\emedai'))
})

test('buildAiNodePrompt：既有产物——P37 瘦身为最近 5 个+统计+指路，列在【回写定位】之后', () => {
  const without = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0 })
  assert.ok(!without.includes('既有产物'), '无产物不生成该段')
  const older = Array.from({ length: 7 }, (_, index) => ({ id: `old${index + 1}`, title: `旧产物${index + 1}`, turn: `t${index + 1}` }))
  const text = buildAiNodePrompt({
    instruction: '改写',
    materials: [],
    skipped: 0,
    sourceNodeId: 'ai1',
    projectCwd: 'F:\emedai',
    artifacts: [
      ...older,
      { id: 'v1', title: '宣传语', turn: 't6' },
      { id: 'v2', title: '说人话版', turn: 't7' },
    ],
  })
  assert.ok(text.includes('既有产物：共 9 个，最近 5 个（改写/换说法/扩写传 sourceArtifactId=<其 id> 关联上游）：'), '统计+指路口径')
  assert.match(text, /v1 · 宣传语\(t6\)/m)
  assert.match(text, /v2 · 说人话版\(t7\)$/m)
  assert.ok(!text.includes('旧产物1'), '超窗的更早产物不逐条列（防包裹膨胀）')
  assert.match(text, /更早 4 个（id\/标题用 studio_get_episode 或 studio_get_canvas 查询）/m)
  assert.ok(text.indexOf('【回写定位】') < text.indexOf('既有产物'), '既有产物段在回写定位段之后')
  assert.ok(text.endsWith('\n项目目录：F:\emedai'))
})

// ── S11/M2 挂回自动带批注：产物批注清单 → 本路要求 ──

function annoOf(artifactId, start, type, value, resolved = false) {
  return {
    id: `a${start}${type}`,
    target: { artifactId, selector: { start, exact: '', prefix: '', suffix: '' } },
    body: { type, value, created: '2026-11-29T00:00:00.000Z', creator: 'human' },
    resolved,
  }
}

test('annotationsNoteOf：按句号升序组装「批注×N：S1✨…；S3💬…」，resolved 与异产物排除', () => {
  const annotations = [
    annoOf('v1', 3, '评', '表格停留加长到9s'),
    annoOf('v1', 1, '亮', '钩子保留'),
    annoOf('v1', 2, '删', '已过'),
    annoOf('v1', 4, '换', '换个说法', true), // 已解决不进摘要
    annoOf('v2', 5, '评', '别的产物的批注'), // 异产物不进摘要
  ]
  assert.equal(
    annotationsNoteOf(annotations, 'v1'),
    '批注×3：S1✨钩子保留；S2🗑已过；S3💬表格停留加长到9s',
  )
})

test('annotationsNoteOf：空值批注只留句号+图示；本期逐字稿（artifactId=\'\'）与空清单回空串', () => {
  assert.equal(annotationsNoteOf([annoOf('v1', 2, '删', '   ')], 'v1'), '批注×1：S2🗑', '空说明免值')
  assert.equal(annotationsNoteOf([annoOf('v1', 1, '未知类', 'x')], 'v1'), '批注×1：S1💬x', '未知类回评图示')
  assert.equal(annotationsNoteOf([annoOf('', 1, '评', '镜头卡批注')], ''), '', 'artifactId 空不组装（镜头卡批注走未决批注正文）')
  assert.equal(annotationsNoteOf([], 'v1'), '')
  assert.equal(annotationsNoteOf([annoOf('v1', 0, '评', '非法句号')], 'v1'), '', '非法句号过滤')
})

test('annotationsNoteOf：超长截断到 200 字（含省略号）', () => {
  const note = annotationsNoteOf([annoOf('v1', 1, '评', '长'.repeat(300))], 'v1')
  assert.equal(note.length, 200)
  assert.ok(note.endsWith('…'))
})

test('mergeWireNote：手写边注优先（编辑过即接管该路要求），空边注自动带批注清单', () => {
  assert.equal(mergeWireNote('剪快一点', '批注×2：S1✨…'), '剪快一点')
  assert.equal(mergeWireNote('   ', '批注×2：S1✨…'), '批注×2：S1✨…', '空白边注视为未编辑')
  assert.equal(mergeWireNote('剪快一点', ''), '剪快一点')
  assert.equal(mergeWireNote('', ''), '')
  assert.equal(mergeWireNote(undefined, '批注×1：S1✨…'), '批注×1：S1✨…')
})

test('buildAiNodePrompt：挂回批注清单走本路要求块头（自动带批注格式实拍）', () => {
  const text = buildAiNodePrompt({
    instruction: '',
    materials: [],
    wires: [{
      kind: '上轮输出',
      title: '逐字稿 v1',
      body: '[上轮输出] 逐字稿 v1 · 全文:\n（v1 全文内联）',
      note: '批注×3：S1✨钩子保留；S2🗑已过；S3💬表格停留加长到9s',
    }],
    skipped: 0,
    projectCwd: 'F:\\emedai',
  })
  assert.ok(text.includes('【输入1 · 上轮输出 · 逐字稿 v1 · 本路要求:批注×3：S1✨钩子保留；S2🗑已过；S3💬表格停留加长到9s】\n[上轮输出] 逐字稿 v1'))
})

// ── N1 ② 图卡段注入：发送前现拉的画布邻域快照 ──

const GRAPH_CARD_SNIPPET = '【图卡】链上位置：ai2 → ai1 → n1·宣传语\n1. 便签 · 记一笔 — 记一笔\n画布其余节点：（无）'

test('buildAiNodePrompt：图卡段在【总要求】前（结构化路径）', () => {
  const text = buildAiNodePrompt({
    instruction: '剪成 15s',
    materials: [],
    wires: [{ kind: '便签', title: '记一笔', body: '记一笔', note: '' }],
    skipped: 0,
    projectCwd: 'F:\\emedai',
    graphCard: GRAPH_CARD_SNIPPET,
  })
  const graphIndex = text.indexOf('【图卡】链上位置')
  const totalIndex = text.indexOf('【总要求】剪成 15s')
  assert.ok(graphIndex >= 0, '图卡段应存在')
  assert.ok(totalIndex > graphIndex, '图卡段应在【总要求】之前')
  assert.ok(text.includes('【输入1 · 便签 · 记一笔】\n记一笔'), '输入块不受图卡段影响')
  assert.ok(text.endsWith('\n项目目录：F:\\emedai'), '尾部项目目录行不吞')
})

test('buildAiNodePrompt：graphCard 缺省不注入【图卡】（既有行为不变）', () => {
  const text = buildAiNodePrompt({
    instruction: 'x',
    materials: [],
    wires: [{ kind: '便签', title: 'a', body: 'b', note: '' }],
    skipped: 0,
  })
  assert.ok(!text.includes('【图卡】'), '未传图卡段不生成')
})

test('buildAiNodePrompt：扁平路径图卡段置于指令文本之前', () => {
  const text = buildAiNodePrompt({
    instruction: '按素材出三版钩子',
    materials: ['[素材] a.mp4 · F:\\a.mp4'],
    skipped: 0,
    projectCwd: 'F:\\emedai',
    graphCard: GRAPH_CARD_SNIPPET,
  })
  const graphIndex = text.indexOf('【图卡】链上位置')
  assert.ok(graphIndex === 0, '扁平路径图卡段领头')
  assert.ok(text.indexOf('按素材出三版钩子') > graphIndex, '指令在图卡段之后')
  assert.ok(text.includes('引用素材（按连线顺序）：'), '扁平行清单保留')
})

// ── S12-N2 ② 阶段资产包注入 → S17-D/R0-8 压缩成指路行（B20：资产包退出 prompt 常驻位）──

test('buildAiNodePrompt：cards 包注入两行指路版【阶段资产包 · 分镜（镜头设计）】（全文 studio_get_episode 自取）', () => {
  const text = buildAiNodePrompt({
    instruction: '',
    materials: [],
    wires: [{ kind: '镜头', title: 'R01', body: '口播+设计', note: '' }],
    skipped: 0,
    projectCwd: 'F:\\emedai',
    stagePack: STAGE_PACKS.cards,
  })
  assert.ok(text.includes('【阶段资产包 · 分镜（镜头设计）】'), '段头带阶段名')
  assert.ok(text.includes('（产物规范/常见歧义全文用 studio_get_episode 查询 stagePack 字段'), '指路行=真实可用契约（host 响应带 stagePack）')
  assert.ok(text.includes('意图优先：用户指令或本路要求已明确任务时以其为准'), '意图优先原则压缩进括号行')
  assert.ok(text.includes('阶段说明：') === false, 'R0-8：逐行全文不再随包')
  assert.ok(text.includes('产物规范：') === false, 'R0-8：产物规范全文退出常驻位')
  assert.ok(text.includes('常见歧义：') === false, 'R0-8：常见歧义全文退出常驻位')
  assert.ok(text.includes('术语表：') === false, '术语表（教学段）维持不进包裹')
  // 两行指路版仍带阶段说明首句（阶段语境）
  assert.ok(text.includes('镜头设计期'), '首句保留阶段语境')
  const packIndex = text.indexOf('【阶段资产包')
  const inputIndex = text.indexOf('【输入1')
  assert.ok(packIndex > inputIndex, '资产包段在输入块之后（阶段指令尾部位置）')
  assert.ok(text.endsWith('\n项目目录：F:\\emedai'), '尾部项目目录行不吞')
})

test('buildAiNodePrompt：资产包段位于【回写定位】与既有产物之前', () => {
  const text = buildAiNodePrompt({
    instruction: '改写',
    materials: [],
    skipped: 0,
    projectCwd: 'F:\\emedai',
    stagePack: STAGE_PACKS.script,
    sourceNodeId: 'ai1',
    artifacts: [{ id: 'v1', title: '大纲 v1', turn: 't1' }],
  })
  const packIndex = text.indexOf('【阶段资产包 · 逐字稿】')
  const locateIndex = text.indexOf('【回写定位】')
  const listIndex = text.indexOf('既有产物')
  assert.ok(packIndex > 0 && locateIndex > packIndex && listIndex > locateIndex, '顺序：资产包 → 回写定位 → 既有产物')
})

test('buildAiNodePrompt：无 stagePack 不生成资产包段；通用包扁平路径同样注入', () => {
  const none = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0 })
  assert.ok(!none.includes('【阶段资产包'), '未传包不生成该段（旧行为兼容）')
  const flat = buildAiNodePrompt({
    instruction: '按素材出三版钩子',
    materials: ['[素材] a.mp4 · F:\\a.mp4'],
    skipped: 0,
    projectCwd: 'F:\\emedai',
    stagePack: GENERIC_STAGE_PACK,
  })
  assert.ok(flat.includes('【阶段资产包 · 通用】'), '扁平路径（无结构化连线）同样注入')
  assert.ok(flat.includes('studio_get_episode'), '通用包同样两行指路版')
})

test('buildAiNodePrompt：stageMode 旧二判断文案不再出现（S12-R0-3 删硬编码尾部）', () => {
  for (const stagePack of [STAGE_PACKS.cards, STAGE_PACKS.research, GENERIC_STAGE_PACK, null]) {
    const structured = buildAiNodePrompt({
      instruction: '',
      materials: [],
      wires: [{ kind: '便签', title: 'a', body: 'b', note: '' }],
      skipped: 0,
      stagePack,
    })
    const flat = buildAiNodePrompt({ instruction: '', materials: [], skipped: 0, stagePack })
    for (const text of [structured, flat]) {
      assert.ok(!text.includes('这是调研/创作任务'), '旧调研/创作任务文案已删')
      assert.ok(!text.includes('这是镜头设计任务'), '旧镜头设计任务文案已删')
      assert.ok(!text.includes('当前处于镜头设计期'), '旧镜头设计期文案已删')
      assert.ok(!text.includes('不要用 studio_write_card 造镜头卡'), '旧禁用文案已删（回写规矩归资产包产物规范管）')
    }
  }
})

// ── B14 阶段边界（软约束）→ S17-D 单行压缩版 ──
test('B14 stageBoundarySectionOf：包名=活跃阶段，单行话术；未传包不注入', () => {
  const cardsBoundary = stageBoundarySectionOf(STAGE_PACKS.cards)
  assert.ok(cardsBoundary.includes('【阶段边界】当前活跃阶段：分镜（镜头设计）'))
  assert.ok(cardsBoundary.includes('产出不越过该阶段'))
  assert.ok(cardsBoundary.includes('进入下一阶段'), '给用户侧栏推进的指路')
  assert.equal(cardsBoundary.split('\n').length, 1, 'S17-D/R0-8：边界压缩成单行')
  const generic = stageBoundarySectionOf(GENERIC_STAGE_PACK)
  assert.ok(generic.includes('【阶段边界】当前活跃阶段：通用'), '通用包同款单行（不再分通用/专用两套话术）')
  assert.equal(stageBoundarySectionOf(null), '', '未传包不注入')
})

test('B14 buildAiNodePrompt 注入阶段边界（资产包段之后、回写定位之前）', () => {
  const text = buildAiNodePrompt({
    instruction: '把 R01 的画面写一下',
    materials: ['[R01] 口播'],
    skipped: 0,
    stagePack: STAGE_PACKS.script,
    sourceNodeId: 'ai1',
  })
  const boundaryIndex = text.indexOf('【阶段边界】当前活跃阶段：逐字稿')
  const packIndex = text.indexOf('【阶段资产包 · 逐字稿】')
  const locateIndex = text.indexOf('【回写定位】')
  assert.ok(boundaryIndex > 0, '阶段边界段存在')
  assert.ok(boundaryIndex > packIndex, '边界在资产包之后')
  assert.ok(boundaryIndex < locateIndex, '边界在回写定位之前')
})

test('B14 buildCardPrompt 注入阶段边界（镜头卡路径同源）', () => {
  const episode = { promptTemplate: '给 R{no} 做画面设计', script: { rows: [{ no: 'R01', voice: 'v' }] } }
  const text = buildCardPrompt({
    episode, row: episode.script.rows[0], card: null, annotations: [],
    projectCwd: 'F:\\emedai', stagePack: STAGE_PACKS.script,
  })
  assert.ok(text.includes('【阶段边界】当前活跃阶段：逐字稿'), '镜头卡 prompt 同样带阶段边界')
  assert.ok(text.includes('产出不越过该阶段'))
  const without = buildCardPrompt({
    episode, row: episode.script.rows[0], card: null, annotations: [], projectCwd: 'F:\\emedai',
  })
  assert.ok(!without.includes('【阶段边界】'), '未传 stagePack 不注入（旧调用兼容）')
})

// ── B15 批注颗粒度：批注进 prompt 带引文 ──
test('B15 formatAnnotation：exact 引文一并给（压缩空白+截 40）', () => {
  const withQuote = formatAnnotation({
    target: { artifactId: '', rxx: 'R01', selector: { start: 1, exact: '三个对象   沿对角线\n分布', prefix: '', suffix: '' } },
    body: { type: '评', value: '有点突兀' },
  })
  assert.ok(withQuote.includes('[评] 有点突兀'), '说明在前')
  assert.ok(withQuote.includes('（针对：「三个对象 沿对角线 分布」）'), '引文压缩空白后带出')
  const longQuote = formatAnnotation({
    target: { artifactId: '', selector: { start: 1, exact: '甲'.repeat(80), prefix: '', suffix: '' } },
    body: { type: '评', value: '太长' },
  })
  assert.ok(longQuote.includes('甲'.repeat(39) + '…'), `超长引文截 40（实际：${longQuote}）`)
  assert.ok(longQuote.length < 80, '注入被压缩（B2 教训）')
  const noQuote = formatAnnotation({ body: { type: '删', value: '' } })
  assert.equal(noQuote, '[删] （无说明）', '无引文回到旧口径')
})

test('B15 annotationsNoteOf：产物批注摘要逐条带引文', () => {
  const note = annotationsNoteOf([
    { target: { artifactId: 'v1', selector: { start: 2, exact: '表格停留三秒', prefix: '', suffix: '' } }, body: { type: '评', value: '加长到五秒' } },
    { target: { artifactId: 'v1', selector: { start: 1, exact: '钩子三连问', prefix: '', suffix: '' } }, body: { type: '亮', value: '' } },
  ], 'v1')
  assert.ok(note.startsWith('批注×2：'))
  assert.ok(note.includes('S1✨（针对：「钩子三连问」）'), '按句号升序+亮类带引文')
  assert.ok(note.includes('S2💬加长到五秒（针对：「表格停留三秒」）'))
  const empty = annotationsNoteOf([{ target: { artifactId: 'v2', selector: { start: 1, exact: 'x', prefix: '', suffix: '' } }, body: { type: '评', value: 'y' } }], 'v1')
  assert.equal(empty, '', '非本产物的批注不进摘要')
})

test('B15 批注归属：设计引文批注（target.rxx）挂对应镜头卡，句号批注照旧映射', () => {
  const episode = {
    script: { rows: [{ no: 'R01', voice: '一' }, { no: 'R02', voice: '二' }] },
    annotations: [
      { id: 'a1', target: { artifactId: '', selector: { start: 1, exact: '', prefix: '', suffix: '' } }, body: { type: '评', value: '句号批注' }, resolved: false },
      { id: 'a2', target: { artifactId: '', rxx: 'R01', selector: { start: 1, exact: '主体居中', prefix: '', suffix: '' } }, body: { type: '评', value: '设计批注' }, resolved: false },
      { id: 'a3', target: { artifactId: '', rxx: 'R03', selector: { start: 1, exact: 'x', prefix: '', suffix: '' } }, body: { type: '评', value: '别卡' }, resolved: false },
      { id: 'a4', target: { artifactId: '', selector: { start: 2, exact: '', prefix: '', suffix: '' } }, body: { type: '评', value: '已解决' }, resolved: true },
    ],
  }
  const r01 = pendingAnnotationsOf(episode, 'R01')
  assert.deepEqual(r01.map(item => item.id), ['a1', 'a2'], 'R01=句号批注(start 1)+设计引文批注(rxx R01)')
  const r02 = pendingAnnotationsOf(episode, 'R02')
  assert.deepEqual(r02.map(item => item.id), [], 'R03 的设计批注不挂 R02')
  const listR01 = annotationsOfRxx(episode.annotations, 'R01', { R01: {}, R02: {} })
  assert.deepEqual(listR01.map(item => item.id), ['a1', 'a2'], '列表面板同源（含已解决由面板自行灰显）')
  const fmt = r01.map(formatAnnotation).join('\n')
  assert.ok(fmt.includes('（针对：「主体居中」）'), '进 prompt 的批注带设计引文')
})

// ── S17-D 剧本注入（playbook 最高优先级段，R0-3/R0-8）──

test('buildAiNodePrompt：playbook {skill} 注入最顶（图卡/总要求之前），全量不压缩', () => {
  const text = buildAiNodePrompt({
    instruction: '整理素材',
    materials: [],
    wires: [{ kind: '便签', title: 'a', body: 'b', note: '' }],
    skipped: 0,
    graphCard: '【图卡】链上位置：（无上游 AI） → ai1 → （无下游）\n1. 便签 · a — b\n画布其余节点：共 0 个（无）',
    playbook: { skill: 'em' },
    playbookName: 'EM 轻流程',
  })
  assert.ok(text.startsWith('【工作流剧本 · EM 轻流程】'), '剧本为最顶段（最高优先级）')
  assert.ok(text.includes('优先按技能 em 的流程执行'), 'skill 形态=引用技能剧本')
  assert.ok(text.includes('不要自创流程'), '防自创流程兜底话术')
  const pbIndex = text.indexOf('【工作流剧本')
  const graphIndex = text.indexOf('【图卡】')
  const totalIndex = text.indexOf('【总要求】')
  assert.ok(pbIndex < graphIndex && graphIndex < totalIndex, '顺序：剧本 → 图卡 → 总要求')
})

test('buildAiNodePrompt：playbook {inline} 全文注入；无 playbook 零注入（宁缺勿错）', () => {
  const inline = buildAiNodePrompt({
    instruction: 'x',
    materials: [],
    skipped: 0,
    playbook: { inline: '第一步：收集\n第二步：整理' },
    playbookName: '轻流程',
  })
  assert.ok(inline.includes('按以下剧本执行（项目绑定工作流包声明）：\n第一步：收集\n第二步：整理'), 'inline 原文全量进发送')
  const none = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0 })
  assert.ok(!none.includes('【工作流剧本'), '未绑/未声明不注入')
  const bad = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0, playbook: { skill: '  ' }, playbookName: 'x' })
  assert.ok(!bad.includes('【工作流剧本'), '空壳 playbook 不注入（宁缺勿错）')
})

test('buildCardPrompt：镜头卡路径同样注入剧本（最顶段）', () => {
  const episode = { promptTemplate: '给 R{no} 做画面设计', script: { rows: [{ no: 'R01', voice: 'v' }] } }
  const text = buildCardPrompt({
    episode, row: episode.script.rows[0], card: null, annotations: [], projectCwd: 'F:\\emedai',
    playbook: { skill: 'em' }, playbookName: 'EM 轻流程',
  })
  assert.ok(text.startsWith('【工作流剧本 · EM 轻流程】'), '镜头卡 prompt 剧本领头')
  const without = buildCardPrompt({
    episode, row: episode.script.rows[0], card: null, annotations: [], projectCwd: 'F:\\emedai',
  })
  assert.ok(!without.includes('【工作流剧本'), '未绑不注入（旧调用兼容）')
})

// ── S17-D/R0-8 图卡压缩：全貌→两行（链上位置+统计指路） ──

test('buildAiNodePrompt：graphCard 压缩成首末两行（输入明细在输入块里不重复搬运）', () => {
  const graphCard = '【图卡】链上位置：ai2 → ai1 → n1·宣传语\n1. 便签 · 记一笔 — 记一笔\n2. 素材 · b.mp4 — F:\\b.mp4\n画布其余节点：共 3 个（产物×2 · 文本×1）；全貌用 studio_get_canvas 查询，勿凭记忆猜'
  const text = buildAiNodePrompt({
    instruction: '剪成 15s',
    materials: [],
    wires: [{ kind: '便签', title: '记一笔', body: '记一笔', note: '' }],
    skipped: 0,
    projectCwd: 'F:\\emedai',
    graphCard,
  })
  assert.ok(text.includes('【图卡】链上位置：ai2 → ai1 → n1·宣传语'), '首行=链上位置保留')
  assert.ok(text.includes('画布其余节点：共 3 个'), '末行=统计+指路保留')
  assert.ok(text.includes('1. 便签 · 记一笔 — 记一笔') === false, '中间输入明细行退出发送（与【输入N】块重复）')
  assert.ok(text.includes('2. 素材 · b.mp4') === false)
})
