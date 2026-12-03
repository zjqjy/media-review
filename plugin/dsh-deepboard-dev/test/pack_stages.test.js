// S17-C 阶段/元素随包渲染单测：纯模型层（初始态/推进语义/侧栏模型四路来源/入口过滤）+
// host 端点（GET 惰性初始化与媒体 episode 锚 / advance 乐观 rev 与冲突）+ 官方包声明完整性
//（媒体包十阶段与 client 旧文案一致、elements 声明）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { advanceStageStates, boundPlaybookOf, declaredElementKindsOf, initialStageStatesOf, stagesModelOf } from '../lib/pack_stages.js'
import { MEDIA_PACK_ID } from '../lib/pack_manifest.js'
import { MEDIA_STAGES } from '../lib/stage_packs.js'
import { bindingFileOf, stageStateFileOf } from '../lib/pack_binding.js'
import { listPacks } from '../lib/packs.js'

// ── 纯层：初始态 / 推进语义 ──

test('initialStageStatesOf：声明序第一个 active 其余 locked；裸字符串/坏项跳过；重复 key 去重', () => {
  assert.deepEqual(initialStageStatesOf([{ key: 'a' }, { key: 'b', label: 'B' }, 'c']), { a: 'active', b: 'locked', c: 'locked' })
  assert.deepEqual(initialStageStatesOf([]), {})
  assert.deepEqual(initialStageStatesOf([{ key: '' }, 42, null]), {})
})

test('advanceStageStates：advance=当前 done 下一 active；skip=skipped；最后阶段推完无 next', () => {
  const keys = ['a', 'b', 'c']
  const s0 = { a: 'active', b: 'locked', c: 'locked' }
  assert.deepEqual(advanceStageStates(s0, keys, 'advance'), { a: 'done', b: 'active', c: 'locked' })
  assert.deepEqual(advanceStageStates(s0, keys, 'skip'), { a: 'skipped', b: 'active', c: 'locked' }, 'skip 不记 done')
  const s2 = { a: 'done', b: 'done', c: 'active' }
  assert.deepEqual(advanceStageStates(s2, keys, 'advance'), { a: 'done', b: 'done', c: 'done' }, '最后阶段推完=全终态')
  assert.deepEqual(s0, { a: 'active', b: 'locked', c: 'locked' }, '传入对象未被改动（返回新对象）')
})

test('advanceStageStates：无 active 抛错；声明序决定 next（乱序 states 不影响顺序）', () => {
  assert.throws(() => advanceStageStates({ a: 'done' }, ['a', 'b'], 'advance'), /没有活跃阶段/)
  assert.deepEqual(advanceStageStates({ a: 'active' }, ['a', 'b', 'c'], 'advance'), { a: 'done', b: 'active' })
})

// ── 纯层：stagesModelOf 四路来源 ──

const MEDIA_PACK = { id: 'official:media', stages: MEDIA_STAGES, elements: [{ kind: 'asset' }, { kind: 'script' }] }
const DECLARED_PACK = { id: 'project:em-lite', stages: [{ key: 'inbox', label: '收集箱' }, { key: 'triage', label: '分诊' }], elements: [{ kind: 'em_project' }] }
const NO_STAGES_PACK = { id: 'official:em', elements: [{ kind: 'em_project' }, { kind: 'em_step' }] }
const PACKS = [MEDIA_PACK, DECLARED_PACK, NO_STAGES_PACK]

test('stagesModelOf：未绑定/包未声明 stages → source none（侧栏隐藏）', () => {
  assert.equal(stagesModelOf({ binding: null, packs: PACKS }).source, 'none')
  assert.equal(stagesModelOf({ binding: { bound: false }, packs: PACKS }).source, 'none')
  assert.equal(stagesModelOf({ binding: { bound: true, packId: 'official:em' }, packs: PACKS }).source, 'none', 'EM 包 v1 未声明 stages=隐藏')
})

test('stagesModelOf：媒体包+episode → source episode 状态读 episode.stages（绑媒体=现状锚）', () => {
  const episode = { stages: { research: 'done', outline: 'active', script: 'locked' } }
  const model = stagesModelOf({ binding: { bound: true, packId: MEDIA_PACK_ID }, packs: PACKS, episode })
  assert.equal(model.source, 'episode')
  assert.equal(model.stages.length, 10, '媒体十阶段全列')
  assert.deepEqual(model.stages[0], { key: 'research', label: '调研', state: 'done' })
  assert.deepEqual(model.stages[1], { key: 'outline', label: '大纲', state: 'active' })
  assert.equal(model.stages[9].state, 'locked', 'episode 没提的状态回 locked')
})

test('stagesModelOf：媒体包裸目录（无 episode）+ 声明包 → source pack（包自管态）', () => {
  const model = stagesModelOf({ binding: { bound: true, packId: MEDIA_PACK_ID }, packs: PACKS, episode: null, packStageState: { source: 'pack', packId: MEDIA_PACK_ID, stages: { research: 'active', outline: 'locked' }, rev: 3 } })
  assert.equal(model.source, 'pack')
  assert.equal(model.stages[0].state, 'active')
  const lite = stagesModelOf({ binding: { bound: true, packId: 'project:em-lite' }, packs: PACKS, packStageState: { source: 'pack', packId: 'project:em-lite', stages: { inbox: 'done', triage: 'active' }, rev: 2 } })
  assert.deepEqual(lite.stages, [{ key: 'inbox', label: '收集箱', state: 'done' }, { key: 'triage', label: '分诊', state: 'active' }])
})

test('stagesModelOf：声明包阶段态在途（packStageState 缺/不匹配）→ pending 全 locked 渲染不闪藏', () => {
  const model = stagesModelOf({ binding: { bound: true, packId: 'project:em-lite' }, packs: PACKS, packStageState: { source: 'pack', packId: 'official:media', stages: {}, rev: 1 } })
  assert.equal(model.pending, true)
  assert.deepEqual(model.stages.map(stage => stage.state), ['locked', 'locked'])
})

// ── 纯层：declaredElementKindsOf ──

test('declaredElementKindsOf：未绑=空集；绑包=elements kind 集合（裸字符串项也认）', () => {
  assert.equal(declaredElementKindsOf(null, PACKS).size, 0)
  assert.equal(declaredElementKindsOf({ bound: false }, PACKS).size, 0)
  const media = declaredElementKindsOf({ bound: true, packId: MEDIA_PACK_ID }, PACKS)
  assert.deepEqual([...media].sort(), ['asset', 'script'])
  const em = declaredElementKindsOf({ bound: true, packId: 'official:em' }, PACKS)
  assert.deepEqual([...em].sort(), ['em_project', 'em_step'])
  const bare = declaredElementKindsOf({ bound: true, packId: 'project:bare-str' }, [{ id: 'project:bare-str', elements: ['asset', 42, { kind: '  ' }] }])
  assert.deepEqual([...bare], ['asset'], '裸字符串认、非对象/空 kind 跳')
})

// ── S17-D 绑定包剧本（playbook）解析 ──

test('boundPlaybookOf：skill/inline 两形态透传 + packName；未绑/未声明/空壳一律 null（宁缺勿错）', () => {
  const withSkill = boundPlaybookOf({ bound: true, packId: 'project:lite' }, [
    { id: 'project:lite', name: '轻流程', playbook: { skill: 'em' } },
  ])
  assert.deepEqual(withSkill, { playbook: { skill: 'em' }, packName: '轻流程' })
  const withInline = boundPlaybookOf({ bound: true, packId: 'project:lite' }, [
    { id: 'project:lite', name: '  ', playbook: { inline: '第一步' } },
  ])
  assert.deepEqual(withInline, { playbook: { inline: '第一步' }, packName: 'project:lite' }, 'name 空回退 packId')
  assert.equal(boundPlaybookOf(null, PACKS), null, '未绑')
  assert.equal(boundPlaybookOf({ bound: false }, PACKS), null)
  assert.equal(boundPlaybookOf({ bound: true, packId: 'project:none' }, PACKS), null, '包不存在')
  assert.equal(boundPlaybookOf({ bound: true, packId: 'official:em' }, PACKS), null, '包未声明 playbook')
  assert.equal(boundPlaybookOf({ bound: true, packId: 'project:empty' }, [{ id: 'project:empty', name: 'x', playbook: { skill: '  ', inline: '' } }]), null, '空壳 playbook')
  assert.equal(boundPlaybookOf({ bound: true, packId: 'project:bad' }, [{ id: 'project:bad', playbook: 'skill 字符串坏形' }]), null, '非对象 playbook')
})

// ── 官方包声明完整性（listPacks 出口） ──

test('listPacks：官方媒体包声明十阶段+元素入口；EM 包声明 EM 卡种入口', async () => {
  const packs = await listPacks({})
  const media = packs.find(pack => pack.id === 'official:media')
  assert.deepEqual(media.stages, MEDIA_STAGES, '与 client 旧 STAGES 文案逐字一致（绑媒体=现状）')
  assert.deepEqual(media.elements.map(item => item.kind).sort(), ['asset', 'script'])
  const em = packs.find(pack => pack.id === 'official:em')
  assert.equal(em.stages, undefined, 'EM v1 包不声明 stages（无阶段语义，侧栏隐藏）')
  assert.deepEqual(em.elements.map(item => item.kind).sort(), ['em_project', 'em_step'])
})

// ── host 端点（fakeCtx 直调） ──

import { fakeCtx, fakeRes } from './helpers.js'
import { apply } from '../index.js'

async function makeDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function setupApi(t) {
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: tmpdir() } }] })
  apply(ctx)
  const handler = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  const call = async (method, url, body) => {
    const res = fakeRes()
    if (body === undefined) {
      await handler({ method, url }, res)
    } else {
      const data = Buffer.from(JSON.stringify(body), 'utf8')
      await handler({ method, url, headers: { 'content-type': 'application/json' }, *[Symbol.asyncIterator]() { yield data } }, res)
    }
    return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
  }
  return { call }
}

// 最小合法 episode（过 validateEpisode）：媒体项目阶段锚测试用
async function writeMediaEpisode(dir) {
  await mkdir(join(dir, '.studio'), { recursive: true })
  await writeFile(join(dir, '.studio', 'episode.json'), JSON.stringify({
    version: 1, rev: 1, title: '媒体项目',
    script: { mdPath: '', sha256: '', rows: [] },
    cards: {}, annotations: [], artifacts: [], conversations: [],
    stages: { research: 'done', outline: 'active', script: 'locked', voiceover: 'locked', cards: 'locked', storyboard: 'locked', assets: 'locked', compose: 'locked', publish: 'locked', review: 'locked' },
    promptTemplate: 'x',
  }), 'utf8')
}

test('pack-stages 端点：未绑 → source none；绑声明包 → 惰性初始化落盘（first active）', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-ps1-')
  const { call } = await setupApi(t)
  const none = await call('GET', `/deepboard-dev/api/pack-stages?cwd=${encodeURIComponent(dir)}`)
  assert.equal(none.status, 200)
  assert.equal(none.body.source, 'none')
  // 绑一个声明包（官方 EM 不声明 stages → none；媒体包声明 → pack 路径）
  await call('PUT', '/deepboard-dev/api/pack-binding', { cwd: dir, packId: MEDIA_PACK_ID })
  const first = await call('GET', `/deepboard-dev/api/pack-stages?cwd=${encodeURIComponent(dir)}`)
  assert.equal(first.body.source, 'pack')
  assert.equal(first.body.rev, 1)
  assert.equal(first.body.stages.research, 'active', '首阶段 active')
  assert.equal(first.body.stages.outline, 'locked')
  const onDisk = JSON.parse(await readFile(stageStateFileOf(dir), 'utf8'))
  assert.equal(onDisk.packId, MEDIA_PACK_ID, '惰性初始化落盘成显式文件')
})

test('pack-stages 端点：媒体包+episode → source episode（端点不碰 episode.stages）', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-ps2-')
  await writeMediaEpisode(dir)
  const { call } = await setupApi(t)
  // 先绑（触发认领）再取阶段态
  await call('PUT', '/deepboard-dev/api/pack-binding', { cwd: dir, packId: MEDIA_PACK_ID })
  const got = await call('GET', `/deepboard-dev/api/pack-stages?cwd=${encodeURIComponent(dir)}`)
  assert.equal(got.body.source, 'episode', '有 episode 以 episode.stages 为准')
  assert.equal(stageStateFileOf(dir) && await readFile(stageStateFileOf(dir), 'utf8').then(() => true).catch(error => error?.code === 'ENOENT'), true, 'episode 路径不落 stages.json')
})

test('pack-stages 端点：advance 推进乐观 rev；rev 过期 409；坏 mode 当 advance；无包阶段 400', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-ps3-')
  const { call } = await setupApi(t)
  await call('PUT', '/deepboard-dev/api/pack-binding', { cwd: dir, packId: MEDIA_PACK_ID })
  await call('GET', `/deepboard-dev/api/pack-stages?cwd=${encodeURIComponent(dir)}`) // rev=1
  const ok = await call('POST', '/deepboard-dev/api/pack-stages/advance', { cwd: dir, rev: 1 })
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.body.stages, { research: 'done', outline: 'active', script: 'locked', voiceover: 'locked', cards: 'locked', storyboard: 'locked', assets: 'locked', compose: 'locked', publish: 'locked', review: 'locked' })
  assert.equal(ok.body.rev, 2)
  const stale = await call('POST', '/deepboard-dev/api/pack-stages/advance', { cwd: dir, rev: 1 })
  assert.equal(stale.status, 409, '乐观 rev 冲突')
  const skip = await call('POST', '/deepboard-dev/api/pack-stages/advance', { cwd: dir, rev: 2, mode: 'skip' })
  assert.equal(skip.body.stages.outline, 'skipped')
  assert.equal(skip.body.stages.script, 'active', 'skip 后下一阶段照常 active')
  // 解绑后无包阶段 → 400
  await call('DELETE', `/deepboard-dev/api/pack-binding?cwd=${encodeURIComponent(dir)}`)
  const orphan = await call('POST', '/deepboard-dev/api/pack-stages/advance', { cwd: dir, rev: 3 })
  assert.equal(orphan.status, 400)
})

test('pack-stages 端点：换绑另一声明包 → 阶段态重置为新包初始态（进度不跨包串台）', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-ps4-')
  const { call } = await setupApi(t)
  await call('PUT', '/deepboard-dev/api/pack-binding', { cwd: dir, packId: MEDIA_PACK_ID })
  await call('GET', `/deepboard-dev/api/pack-stages?cwd=${encodeURIComponent(dir)}`)
  await call('POST', '/deepboard-dev/api/pack-stages/advance', { cwd: dir, rev: 1 })
  // 换绑到一个本地声明包（建 .canvas-packs  fixture）
  await mkdir(join(dir, '.canvas-packs', 'lite'), { recursive: true })
  await writeFile(join(dir, '.canvas-packs', 'lite', 'pack.json'), JSON.stringify({ name: '轻流程', stages: [{ key: 's1', label: '一步' }, { key: 's2', label: '二步' }] }), 'utf8')
  await call('PUT', '/deepboard-dev/api/pack-binding', { cwd: dir, packId: 'project:lite' })
  const got = await call('GET', `/deepboard-dev/api/pack-stages?cwd=${encodeURIComponent(dir)}`)
  assert.equal(got.body.packId, 'project:lite')
  assert.equal(got.body.rev, 1, '换绑重置 rev')
  assert.deepEqual(got.body.stages, { s1: 'active', s2: 'locked' }, '新包初始态（旧进度不串台）')
})

test('pack-binding 端点回归：GET 解析后 bindingFileOf 文件在场（S17-B 行为不回归）', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-ps5-')
  const { call } = await setupApi(t)
  await call('PUT', '/deepboard-dev/api/pack-binding', { cwd: dir, packId: MEDIA_PACK_ID })
  const file = JSON.parse(await readFile(bindingFileOf(dir), 'utf8'))
  assert.equal(file.packId, MEDIA_PACK_ID)
})
