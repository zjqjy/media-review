// S16-B EM 只读适配器单测：lib/em_summary 解析（正常/缺账本/宽容）+ /deepboard-dev/api/em/summary
// 端点（fakeCtx 直调 prefix handler，GET + query 参数，不启 HTTP）+ em_project/em_step 卡种
// 注册表 round-trip + 可删集放行（只读映射卡可删）。fixture 全部临时目录，零个人路径。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { apply } from '../index.js'
import { emTitleOf, parseFeaturesReadme, parseStateMd, readEmSummary } from '../lib/em_summary.js'
import { NODE_TYPE_DEFS } from '../client/src/node-registry.js'
import { DELETABLE_TYPES, deriveFlow, flowToCanvas, selectDeletable } from '../client/src/graph.js'
import { fakeCtx, fakeRes } from './helpers.js'

// ── fixture：临时目录造 .em（仿 push-reply.test.js 的 makeProject 模式）──

const STATE_MD = `# state.md — 项目当前状态

## Meta
- **项目**: 测试项目
- **类型**: general
- **当前步骤**: **S24 ✅ 完成（评估验收通过）；S21/S22/S23 验证中挂账**
- **更新时间**: 2026-11-30

## 下一步动作
1. 一期实施
2. 等验收

## 最近 3 条关键决策
- [2026-11-27] 记账规则交给 emstate.py（步骤号、建步骤、推进、归档）
- [2026-11-30] S24 评估最终定调：能力编排画布
- [2026-11-30] S24 生态定调：三层能力包生态

## 阻塞项 / 待办
- [ ] 87 张旧快捕卡领域补齐（待用户点头）
- [x] 已解决的一条不进列表
- [ ] sync 脚本编码问题待修

## 详细资料指针
| 内容 | 文件 |
|------|------|
| 步骤全表 | \`features/README.md\` |
`

const FEATURES_MD = `# features — 步骤索引总表

| 步骤 | 名称 | 状态 | 目录 |
|------|------|------|------|
| S21 | distill-archive 知识蒸馏入库 | 🔄 验证中（待实战验收） | \`S21-distill-archive/\` |
| S22 | setup-onboarding 环境自检修复 | 🔄 验证中 | \`S22-setup-onboarding/\` |
| S23 | dual-core 双核重设计 | 🔄 验证中 | \`S23-dual-core-architecture/\` |
| S24 | canvas-core-eval 可行性评估 | ✅ 完成（报告验收通过） | \`S24-canvas-core-eval/\` |
`

async function makeEmProject(t, { withState = true, withFeatures = true, emptyState = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-em-summary-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  if (withState) {
    await mkdir(join(dir, '.em'), { recursive: true })
    await writeFile(join(dir, '.em', 'state.md'), emptyState ? '# state.md\n\n（空）' : STATE_MD, 'utf8')
  }
  if (withFeatures) {
    await mkdir(join(dir, '.em', 'features'), { recursive: true })
    await writeFile(join(dir, '.em', 'features', 'README.md'), FEATURES_MD, 'utf8')
  }
  return dir
}

// ── 端点基座：fakeCtx 直调 GET /deepboard-dev/api/em/summary（query 直传 emCwd）──
async function setupApi(t) {
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: t.tmp || tmpdir() } }] })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  return async url => {
    const res = fakeRes()
    await api({ method: 'GET', url }, res)
    return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
  }
}

// ── lib 解析层 ──

test('readEmSummary：正常解析（title/current/steps/blockers/decision 各字段）', async t => {
  const dir = await makeEmProject(t)
  const summary = await readEmSummary(dir)
  assert.equal(summary.title, basename(dir), 'title=emCwd 末段目录名')
  assert.match(summary.current, /^- \*\*当前步骤\*\*/, 'current 是行原文（含 - **当前步骤**: 前缀）')
  assert.ok(summary.current.includes('S24'), '原文含步骤内容')
  assert.deepEqual(summary.steps.map(step => step.id), ['S21', 'S22', 'S23', 'S24'], 'steps 按表格出现序')
  assert.equal(summary.steps[0].name, 'distill-archive 知识蒸馏入库')
  assert.equal(summary.steps[3].status, '✅ 完成（报告验收通过）')
  assert.equal(summary.blockers.length, 2, '只收未勾选项')
  assert.deepEqual(summary.blockers, ['87 张旧快捕卡领域补齐（待用户点头）', 'sync 脚本编码问题待修'])
  assert.match(summary.decision, /^- \[2026-11-27\]/, 'decision 是首条决策行原文')
})

test('readEmSummary：缺 state.md / 目录不存在 → notFound 错误；缺 features README → steps 空不炸', async t => {
  const noState = await makeEmProject(t, { withState: false })
  await assert.rejects(readEmSummary(noState), error => error.notFound === true)
  const missing = await readEmSummary(await makeEmProject(t, { withFeatures: false }))
  assert.deepEqual(missing.steps, [], 'features 索引缺失=空步骤表')
  assert.ok(missing.current.includes('当前步骤'), 'state.md 正常时字段照常解析')
  await assert.rejects(
    readEmSummary(join(tmpdir(), 'dsh-deepboard-dev-em-not-exist-xyz')),
    error => error.notFound === true,
    '目录不存在也 notFound',
  )
})

test('readEmSummary：参数校验（缺失/相对路径/非目录 → InputError 惯例）', async t => {
  await assert.rejects(readEmSummary(''), error => error.notFound === undefined, '缺失参数走 InputError')
  await assert.rejects(readEmSummary('relative/path'), error => error.notFound === undefined, '相对路径走 InputError')
  await assert.rejects(readEmSummary(undefined), error => error.notFound === undefined)
  await assert.rejects(readEmSummary(tmpdir()), error => error.notFound === true, '存在但无 .em/state.md 的目录走 notFound')
})

test('readEmSummary：宽容性——空 state/坏行/残缺表不炸给空值', async t => {
  const dir = await makeEmProject(t, { emptyState: true, withFeatures: true })
  const summary = await readEmSummary(dir)
  assert.equal(summary.current, '')
  assert.deepEqual(summary.blockers, [])
  assert.equal(summary.decision, '')
  assert.equal(summary.steps.length, 4, 'features 表照常解析')
  // 纯坏行输入
  const parsed = parseStateMd('随便写的东西\n没有段标题\n- [ ] 不在阻塞段的待办不算\n')
  assert.equal(parsed.current, '')
  assert.deepEqual(parsed.blockers, [])
  assert.equal(parsed.decision, '')
  assert.deepEqual(parseFeaturesReadme('| 残缺行 |\n| 不是表格 |'), [])
  assert.deepEqual(parseFeaturesReadme(''), [])
})

test('parseStateMd/parseFeaturesReadme：段名两种命名与杂行容错', () => {
  const alt = parseStateMd('## 最近关键决策\n- [2026-01-01] 另一种段名命名的决策\n## 阻塞项\n- [ ] 阻塞段短命名\n')
  assert.match(alt.decision, /\[2026-01-01\]/, '「最近关键决策」段也认')
  assert.deepEqual(alt.blockers, ['阻塞段短命名'], '「阻塞项」短段名也认')
  const steps = parseFeaturesReadme('| 步骤 | 名称 | 状态 | 目录 |\n|------|------|------|------|\n| S1 | 名 | 状态 | 目录 |')
  assert.deepEqual(steps, [{ id: 'S1', name: '名', status: '状态' }], '表头/分隔行跳过')
  assert.equal(emTitleOf('X:/work/某项目/'), '某项目')
  assert.equal(emTitleOf(''), '')
})

// ── host 端点：GET /deepboard-dev/api/em/summary?emCwd= ──

test('em/summary 端点：GET 200 {ok, summary}；参数缺失/相对路径 400；非 EM 项目 404', async t => {
  const dir = await makeEmProject(t)
  const call = await setupApi(t)
  const good = await call(`/deepboard-dev/api/em/summary?emCwd=${encodeURIComponent(dir)}`)
  assert.equal(good.status, 200)
  assert.equal(good.body.ok, true)
  assert.equal(good.body.summary.title, basename(dir))
  assert.equal(good.body.summary.steps.length, 4)

  const missing = await call('/deepboard-dev/api/em/summary')
  assert.equal(missing.status, 400, '缺 emCwd 参数 400')

  const relative = await call(`/deepboard-dev/api/em/summary?emCwd=${encodeURIComponent('relative/dir')}`)
  assert.equal(relative.status, 400, '相对路径 400')

  const noState = await makeEmProject(t, { withState: false })
  const notEm = await call(`/deepboard-dev/api/em/summary?emCwd=${encodeURIComponent(noState)}`)
  assert.equal(notEm.status, 404, '无 .em/state.md 404')

  const ghost = await call(`/deepboard-dev/api/em/summary?emCwd=${encodeURIComponent(join(tmpdir(), 'dsh-deepboard-dev-em-ghost-xyz'))}`)
  assert.equal(ghost.status, 404, '目录不存在 404')
})

// ── 卡种注册表：em_project/em_step 数据接缝 round-trip + 可删集 ──

const CAMERA = { x: 0, y: 0, zoom: 1 }

test('node-registry：em_project/em_step deriveFlow→flowToCanvas round-trip', () => {
  assert.deepEqual(NODE_TYPE_DEFS.em_project.kinds, ['em_project'])
  assert.deepEqual(NODE_TYPE_DEFS.em_step.kinds, ['em_step'])
  const doc = {
    nodes: {
      em1: { kind: 'em_project', emCwd: 'X:/proj/demo', x: 1, y: 2 },
      ems1: { kind: 'em_step', emCwd: 'X:/proj/demo', stepId: 'S21', x: 3, y: 4 },
    },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes } = deriveFlow(doc)
  const project = nodes.find(node => node.id === 'em1')
  assert.equal(project.type, 'em_project')
  assert.equal(project.data.emCwd, 'X:/proj/demo')
  const step = nodes.find(node => node.id === 'ems1')
  assert.equal(step.type, 'em_step')
  assert.deepEqual(step.data, { emCwd: 'X:/proj/demo', stepId: 'S21' })
  const back = flowToCanvas(nodes, [], CAMERA, {})
  assert.deepEqual(back.nodes.em1, { kind: 'em_project', emCwd: 'X:/proj/demo', x: 1, y: 2 })
  assert.deepEqual(back.nodes.ems1, { kind: 'em_step', emCwd: 'X:/proj/demo', stepId: 'S21', x: 3, y: 4 })
})

test('node-registry：em 卡缺字段缺省空串（宽容 round-trip 不炸）', () => {
  const { nodes } = deriveFlow({ nodes: { em1: { kind: 'em_project' }, ems1: { kind: 'em_step', stepId: 'S2' } }, edges: [], positions: {}, camera: CAMERA })
  assert.equal(nodes.find(node => node.id === 'em1').data.emCwd, '')
  const step = nodes.find(node => node.id === 'ems1')
  assert.equal(step.data.emCwd, '')
  assert.equal(step.data.stepId, 'S2')
})

test('DELETABLE_TYPES：em_project/em_step 放行（只读映射卡可删），deliverable 仍保护', () => {
  assert.equal(DELETABLE_TYPES.has('em_project'), true)
  assert.equal(DELETABLE_TYPES.has('em_step'), true)
  const nodes = [
    { id: 'em1', type: 'em_project', data: {} },
    { id: 'ems1', type: 'em_step', data: {} },
    { id: 'd1', type: 'deliverable', data: {} },
  ]
  assert.deepEqual(selectDeletable(nodes).map(node => node.id), ['em1', 'ems1'])
})
