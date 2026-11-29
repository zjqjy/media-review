import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAiNodePrompt, buildCardPrompt, MAX_PROMPT } from '../client/src/bridge.js'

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

test('buildAiNodePrompt：既有产物清单——有产物才生成且列在【回写定位】之后', () => {
  const without = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0 })
  assert.ok(!without.includes('既有产物清单'), '清单为空不生成该段')
  const text = buildAiNodePrompt({
    instruction: '改写',
    materials: [],
    skipped: 0,
    sourceNodeId: 'ai1',
    projectCwd: 'F:\emedai',
    artifacts: [
      { id: 'v1', title: '宣传语', turn: 't1' },
      { id: 'v2', title: '说人话版', turn: 't2' },
    ],
  })
  assert.ok(text.includes('既有产物清单（若本轮是改写/换说法/扩写其中之一，传 sourceArtifactId=<其 id>）：\n1. v1 · 宣传语(t1)\n2. v2 · 说人话版(t2)'))
  assert.ok(text.indexOf('【回写定位】') < text.indexOf('既有产物清单'), '清单在回写定位段之后')
  assert.ok(text.endsWith('\n项目目录：F:\emedai'))
})
