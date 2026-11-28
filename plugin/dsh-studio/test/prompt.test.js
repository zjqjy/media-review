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
