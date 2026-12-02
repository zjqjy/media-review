// S16-D 能力包清单单测：lib/packs 扫描层（官方恒在/项目级/全局级/坏 json 跳过/宽容参数）+
// GET /deepboard-dev/api/packs 端点（fakeCtx 直调，skills 复用 BUILTIN_SKILLS）+ ai 卡 registry
// attachedPacks/attachedSkills round-trip（非空才写）+ buildAiNodePrompt 能力注入行（技能段之后）。
// S16-E 阶段推荐：listPacks recommendStages 透传（官方声明+本地 pack.json）/recommendedPacksOf
// 匹配（lib/stage_packs.js 纯函数）/buildAiNodePrompt【阶段推荐】注入（命中/不命中/已挂载不重复）。
// fixture 全部临时目录，零个人路径（全局包根经 globalRoot 参数注入临时目录）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { listPacks } from '../lib/packs.js'
import { recommendedPacksOf } from '../lib/stage_packs.js'
import { NODE_TYPE_DEFS } from '../client/src/node-registry.js'
import { deriveFlow, flowToCanvas } from '../client/src/graph.js'
import { buildAiNodePrompt } from '../client/src/bridge.js'
import { fakeCtx, fakeRes } from './helpers.js'

// ── fixture：临时目录造 .canvas-packs 树 ──

// 写一个包目录（manifest 可传字符串故意做坏包）
async function makePack(root, name, manifest) {
  await mkdir(join(root, name), { recursive: true })
  if (manifest !== undefined) await writeFile(join(root, name, 'pack.json'), manifest, 'utf8')
}

async function makeProject(t, { packs = [] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-packs-proj-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const [name, manifest] of packs) await makePack(join(dir, '.canvas-packs'), name, manifest)
  return dir
}

async function makeGlobalRoot(t, { packs = [] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-packs-glob-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const [name, manifest] of packs) await makePack(dir, name, manifest)
  return dir
}

const CAMERA = { x: 0, y: 0, zoom: 1 }

// ── lib 扫描层 ──

test('listPacks：官方包恒在（official:media / official:em），无任何目录参数也回清单', async () => {
  const packs = await listPacks({})
  assert.deepEqual(packs.filter(pack => pack.source === 'official').map(pack => pack.id), ['official:media', 'official:em'])
  const media = packs.find(pack => pack.id === 'official:media')
  assert.equal(media.name, '媒体能力包')
  assert.equal(typeof media.description, 'string')
  assert.notEqual(media.description, '')
  assert.equal(media.dir, '', '官方包内置无目录')
})

test('listPacks：项目级扫描——好包进、坏 json/无清单/隐藏目录/非对象清单跳过，字段齐全', async t => {
  const dir = await makeProject(t, {
    packs: [
      ['cover-kit', JSON.stringify({ name: '封面套件', description: '三画幅封面直出', skill: 'media:cover' })],
      ['bad-json', '{oops 不是 json'],
      ['no-manifest'], // 目录存在但没 pack.json
      ['.hidden', '{"name":"隐藏包"}'], // 点开头目录跳过
      ['array-manifest', '["不是对象"]'],
      ['nameless', '{}'], // 缺 name 回退目录名
    ],
  })
  const packs = await listPacks({ projectCwd: dir, globalRoot: join(tmpdir(), 'dsh-deepboard-dev-packs-none') })
  const project = packs.filter(pack => pack.source === 'project')
  assert.deepEqual(project.map(pack => pack.id), ['project:cover-kit', 'project:nameless'], '坏包全跳过，输出按 id 稳定排序')
  const cover = project.find(pack => pack.id === 'project:cover-kit')
  assert.equal(cover.name, '封面套件')
  assert.equal(cover.description, '三画幅封面直出')
  assert.equal(cover.skill, 'media:cover', 'skill 字段原样透传（S16-E 阶段推荐声明位）')
  assert.equal(cover.dir, join(dir, '.canvas-packs', 'cover-kit'))
  assert.equal(project.find(pack => pack.id === 'project:nameless').name, 'nameless', '缺 name 回退目录名')
})

test('listPacks：全局级扫描（globalRoot 注入临时目录）；项目与全局同名单独成包互不覆盖', async t => {
  const globalRoot = await makeGlobalRoot(t, { packs: [['em-kit', JSON.stringify({ name: 'EM 套件', description: '账本映射' })]] })
  const project = await makeProject(t, { packs: [['em-kit', JSON.stringify({ name: '项目版 EM 套件' })]] })
  const packs = await listPacks({ projectCwd: project, globalRoot })
  const globalPack = packs.find(pack => pack.id === 'global:em-kit')
  const projectPack = packs.find(pack => pack.id === 'project:em-kit')
  assert.notEqual(globalPack, undefined)
  assert.notEqual(projectPack, undefined)
  assert.equal(globalPack.name, 'EM 套件')
  assert.equal(projectPack.name, '项目版 EM 套件')
  assert.deepEqual(packs.map(pack => pack.source), ['official', 'official', 'project', 'global'], '顺序：官方→项目→全局')
})

test('listPacks：宽容参数——projectCwd 缺失/相对/目录不存在不炸，只剩官方包', async t => {
  for (const projectCwd of [undefined, '', 'relative/dir', join(tmpdir(), 'dsh-deepboard-dev-packs-ghost-xyz')]) {
    const packs = await listPacks({ projectCwd, globalRoot: join(tmpdir(), 'dsh-deepboard-dev-packs-none') })
    assert.deepEqual(packs.map(pack => pack.source), ['official', 'official'], `projectCwd=${String(projectCwd)} 时只回官方包`)
  }
})

// ── host 端点：GET /deepboard-dev/api/packs?cwd= ──

async function setupApi(t) {
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: tmpdir() } }] })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  return async url => {
    const res = fakeRes()
    await api({ method: 'GET', url }, res)
    return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
  }
}

test('packs 端点：GET 200 {ok, packs, skills}——项目包并入，skills 复用 BUILTIN_SKILLS 清单', async t => {
  const dir = await makeProject(t, { packs: [['demo', JSON.stringify({ name: '演示包', description: '端点回读' })]] })
  const call = await setupApi(t)
  const { status, body } = await call(`/deepboard-dev/api/packs?cwd=${encodeURIComponent(dir)}`)
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.packs.find(pack => pack.id === 'project:demo').name, '演示包')
  assert.equal(body.packs.find(pack => pack.id === 'official:em').source, 'official')
  assert.ok(Array.isArray(body.skills) && body.skills.length >= 8, '技能清单复用 BUILTIN_SKILLS（8 项）')
  for (const item of body.skills) {
    assert.equal(typeof item.id, 'string')
    assert.notEqual(item.id, '')
    assert.equal(typeof item.label, 'string', '每项带展示名（label 即挂载显示名）')
  }
  assert.ok(body.skills.some(item => item.id === 'media:aigen'), '技能含 media:aigen')
})

test('packs 端点：cwd 缺省也 200（只官方+全局），坏 cwd 不 400（扫描层自容错）', async t => {
  const call = await setupApi(t)
  const none = await call('/deepboard-dev/api/packs')
  assert.equal(none.status, 200)
  assert.equal(none.body.ok, true)
  assert.ok(none.body.packs.every(pack => pack.source !== 'project'), '无 cwd 时没有项目包')
  const ghost = await call(`/deepboard-dev/api/packs?cwd=${encodeURIComponent(join(tmpdir(), 'dsh-deepboard-dev-packs-ghost-xyz'))}`)
  assert.equal(ghost.status, 200)
  assert.ok(ghost.body.packs.find(pack => pack.id === 'official:media') !== undefined)
})

// ── ai 卡 registry round-trip：attachedPacks/attachedSkills 非空才写 ──

test('node-registry：ai 卡 attachedPacks/attachedSkills deriveFlow→flowToCanvas round-trip', () => {
  assert.deepEqual(NODE_TYPE_DEFS.ai.kinds, ['ai'])
  const doc = {
    nodes: {
      ai1: { kind: 'ai', instruction: '做封面', conversation: 'conv1', attachedPacks: ['official:em', 'project:a'], attachedSkills: ['media:cut'], x: 1, y: 2 },
    },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes } = deriveFlow(doc)
  const ai = nodes.find(node => node.id === 'ai1')
  assert.deepEqual(ai.data.attachedPacks, ['official:em', 'project:a'])
  assert.deepEqual(ai.data.attachedSkills, ['media:cut'])
  const back = flowToCanvas(nodes, [], CAMERA, {})
  assert.deepEqual(back.nodes.ai1, {
    kind: 'ai',
    instruction: '做封面',
    conversation: 'conv1',
    x: 1,
    y: 2,
    attachedPacks: ['official:em', 'project:a'],
    attachedSkills: ['media:cut'],
  })
})

test('node-registry：ai 卡能力字段缺省/空数组/坏项——字段省略不残留', () => {
  // doc 侧缺字段 → RF data 不挂键
  const { nodes } = deriveFlow({ nodes: { ai1: { kind: 'ai', instruction: '' } }, edges: [], positions: {}, camera: CAMERA })
  const ai = nodes.find(node => node.id === 'ai1')
  assert.equal('attachedPacks' in ai.data, false)
  assert.equal('attachedSkills' in ai.data, false)
  // doc 侧空数组/坏项混排 → 只留合法项；全坏省略
  const { nodes: nodes2 } = deriveFlow({
    nodes: {
      ai2: { kind: 'ai', attachedPacks: ['p1', 3, ''], attachedSkills: [] },
      ai3: { kind: 'ai', attachedPacks: [42, null] },
    },
    edges: [],
    positions: {},
    camera: CAMERA,
  })
  assert.deepEqual(nodes2.find(node => node.id === 'ai2').data.attachedPacks, ['p1'])
  assert.equal('attachedSkills' in nodes2.find(node => node.id === 'ai2').data, false)
  assert.equal('attachedPacks' in nodes2.find(node => node.id === 'ai3').data, false)
  // RF 侧空数组 → doc 落盘不残留
  const back = flowToCanvas([
    { id: 'ai4', type: 'ai', position: { x: 0, y: 0 }, data: { instruction: 'x', attachedPacks: [], attachedSkills: [] } },
  ], [], CAMERA, {})
  assert.equal('attachedPacks' in back.nodes.ai4, false)
  assert.equal('attachedSkills' in back.nodes.ai4, false)
})

// ── buildAiNodePrompt 能力注入（技能段之后）──

test('buildAiNodePrompt：能力包/挂载技能注入【能力包】/【技能】行（结构化路径，技能段之后）', () => {
  const text = buildAiNodePrompt({
    instruction: '做封面',
    wires: [{ kind: 'asset', title: '封面.png', body: 'F:/素材/封面.png' }],
    skipped: 0,
    skill: { id: 'media:cover', hint: '成片三画幅封面直出' },
    attachedPacks: [
      { id: 'official:em', name: 'EM 能力包', description: 'EM 项目账本只读映射' },
      { id: 'project:x', name: '空描述包', description: '' },
    ],
    attachedSkills: [{ id: 'media:cut', hint: '三层漏斗粗剪' }],
  })
  const skillIdx = text.indexOf('【技能指令】处理本任务时使用技能 media:cover：成片三画幅封面直出')
  const capSkillIdx = text.indexOf('【技能】处理本任务时可用技能 media:cut：三层漏斗粗剪')
  const packIdx = text.indexOf('【能力包】EM 能力包：EM 项目账本只读映射')
  const packNoDescIdx = text.indexOf('【能力包】空描述包')
  const inputIdx = text.indexOf('【输入1 · asset · 封面.png】')
  assert.ok(skillIdx > 0, '技能段存在')
  assert.ok(capSkillIdx > skillIdx, '挂载技能行在技能段之后')
  assert.ok(packIdx > skillIdx, '能力包行在技能段之后')
  assert.ok(packIdx > capSkillIdx, '能力包行在挂载技能行之后')
  assert.ok(packIdx < inputIdx, '能力包行在输入块之前')
  assert.ok(packNoDescIdx > 0 && !text.includes('【能力包】空描述包：'), '无描述省略冒号段')
})

test('buildAiNodePrompt：扁平路径同样注入；无挂载零注入；坏项跳过', () => {
  const flat = buildAiNodePrompt({
    instruction: '做封面',
    materials: ['F:/素材/封面.png'],
    skipped: 0,
    skill: { id: 'media:cover' },
    attachedPacks: [{ name: 'EM 能力包', description: '账本映射' }, null, { description: '没名字的跳过' }],
  })
  const skillIdx = flat.indexOf('【技能指令】处理本任务时使用技能 media:cover')
  const packIdx = flat.indexOf('【能力包】EM 能力包：账本映射')
  assert.ok(skillIdx > 0)
  assert.ok(packIdx > skillIdx, '扁平路径也在技能段之后')
  assert.equal(flat.includes('没名字的跳过'), false, '无名坏项跳过')
  const none = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0 })
  assert.equal(none.includes('【能力包】'), false, '无挂载不产生能力包段')
  assert.equal(none.includes('【技能】'), false, '无挂载不产生挂载技能段')
})

// ── S16-E 阶段推荐 v1：recommendStages 透传 / recommendedPacksOf 匹配 / prompt 注入 ──

test('listPacks：官方包 recommendStages 声明——媒体包推荐 research+cards，EM 包空数组不推荐', async () => {
  const packs = await listPacks({})
  const media = packs.find(pack => pack.id === 'official:media')
  const em = packs.find(pack => pack.id === 'official:em')
  assert.deepEqual(media.recommendStages, ['research', 'cards'], '媒体包推荐调研（对标/调研）+分镜（镜头设计）')
  assert.deepEqual(em.recommendStages, [], 'EM 包无阶段语义，空数组=暂不推荐')
})

test('listPacks：本地包 pack.json recommendStages 透传——字符串数组滤坏项带过，非数组/全坏省略', async t => {
  const dir = await makeProject(t, {
    packs: [
      ['rec-kit', JSON.stringify({ name: '推荐包', recommendStages: ['research', ' cards ', '', 42] })],
      ['bad-type', JSON.stringify({ name: '坏类型', recommendStages: 'research' })], // 非数组 → 省略
      ['all-bad', JSON.stringify({ name: '全坏项', recommendStages: [1, null, '  '] })], // 滤完全坏 → 省略
      ['no-rec', JSON.stringify({ name: '没声明' })], // 缺字段 → 省略
    ],
  })
  const packs = await listPacks({ projectCwd: dir, globalRoot: join(tmpdir(), 'dsh-deepboard-dev-packs-none') })
  assert.deepEqual(packs.find(pack => pack.id === 'project:rec-kit').recommendStages, ['research', 'cards'], 'trim+滤非字符串项后透传')
  assert.equal('recommendStages' in packs.find(pack => pack.id === 'project:bad-type'), false, '非数组省略')
  assert.equal('recommendStages' in packs.find(pack => pack.id === 'project:all-bad'), false, '滤完全坏省略（与不设同义）')
  assert.equal('recommendStages' in packs.find(pack => pack.id === 'project:no-rec'), false, '缺字段省略')
})

test('recommendedPacksOf：阶段命中返回该包；无阶段/未声明/包外阶段回空；宽容坏清单', () => {
  const packs = [
    { id: 'a', recommendStages: ['research', 'cards'] },
    { id: 'b', recommendStages: ['cards'] },
    { id: 'c' }, // 未声明
    { id: 'd', recommendStages: [] }, // 空声明
    { id: 'e', recommendStages: 'research' }, // 坏形声明
    null,
    'not-object',
  ]
  assert.deepEqual(recommendedPacksOf(packs, 'research').map(pack => pack.id), ['a'])
  assert.deepEqual(recommendedPacksOf(packs, 'cards').map(pack => pack.id), ['a', 'b'], '多包命中保持传入序')
  assert.deepEqual(recommendedPacksOf(packs, 'outline'), [], '包外阶段无人推荐')
  assert.deepEqual(recommendedPacksOf(packs, ''), [], '空阶段 key=无活跃，恒空')
  assert.deepEqual(recommendedPacksOf(packs, undefined), [])
  assert.deepEqual(recommendedPacksOf(undefined, 'research'), [])
  assert.deepEqual(recommendedPacksOf('nope', 'research'), [])
})

test('buildAiNodePrompt：阶段推荐注入——命中未挂载带引导行；不命中/无阶段零注入', () => {
  const packs = [
    { id: 'official:media', name: '媒体能力包', description: '自媒体全流程', recommendStages: ['research', 'cards'] },
    { id: 'official:em', name: 'EM 能力包', description: 'EM 项目账本只读映射', recommendStages: [] },
  ]
  const hit = buildAiNodePrompt({
    instruction: '找对标',
    materials: ['参考素材'],
    skipped: 0,
    allPacks: packs,
    activeStage: 'research',
  })
  assert.ok(hit.includes('【阶段推荐】当前阶段建议使用能力包 媒体能力包（自媒体全流程）'), '命中推荐包出【阶段推荐】行')
  assert.ok(hit.includes('尚未挂载'), '未挂载推荐包带「去能力面板挂载」引导')
  assert.equal(hit.includes('EM 能力包'), false, 'EM 包空声明不推荐不注入')
  const cardsHit = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0, allPacks: packs, activeStage: 'cards' })
  assert.ok(cardsHit.includes('【阶段推荐】当前阶段建议使用能力包 媒体能力包'), 'cards 阶段同样命中')
  const miss = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0, allPacks: packs, activeStage: 'outline' })
  assert.equal(miss.includes('【阶段推荐】'), false, '未命中阶段零注入')
  const noStage = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0, allPacks: packs })
  assert.equal(noStage.includes('【阶段推荐】'), false, '无活跃阶段零注入')
  const noPacks = buildAiNodePrompt({ instruction: 'x', materials: [], skipped: 0, activeStage: 'research' })
  assert.equal(noPacks.includes('【阶段推荐】'), false, '无包清单零注入（旧调用方缺省参数不炸）')
})

test('buildAiNodePrompt：已挂载推荐包——【阶段推荐】行不带引导且【能力包】行不重复；位置在资产包段之后', () => {
  const packs = [
    { id: 'official:media', name: '媒体能力包', description: '自媒体全流程', recommendStages: ['research', 'cards'] },
  ]
  const text = buildAiNodePrompt({
    instruction: '找对标',
    wires: [{ kind: 'asset', title: '对标.png', body: 'F:/x.png' }],
    skipped: 0,
    stagePack: { name: '调研', desc: '调研期' },
    allPacks: packs,
    activeStage: 'research',
    attachedPacks: [{ id: 'official:media', name: '媒体能力包', description: '自媒体全流程' }],
  })
  const stagePackIdx = text.indexOf('【阶段资产包 · 调研】')
  const recIdx = text.indexOf('【阶段推荐】当前阶段建议使用能力包 媒体能力包（自媒体全流程）')
  assert.ok(recIdx > 0, '命中+已挂载仍出【阶段推荐】行')
  assert.ok(stagePackIdx > 0 && recIdx > stagePackIdx, '推荐行追加在【阶段资产包】段之后')
  const recLineEnd = text.indexOf('\n', recIdx)
  assert.ok(text.slice(recIdx, recLineEnd === -1 ? undefined : recLineEnd).includes('尚未挂载') === false, '已挂载行不带未挂载引导')
  assert.equal(text.split('【能力包】媒体能力包').length - 1, 1, '【能力包】行不重复（挂载事实只此一处）')
})
