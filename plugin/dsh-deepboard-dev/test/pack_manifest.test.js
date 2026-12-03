// S17-A manifest v2 四件套校验单测：validatePackManifest 纯层（v1 兼容/stages/elements/
// capabilities/playbook/theme 坏项逐条丢弃与 errors 收集/非对象整包拒收）+ lib/packs 扫描层
// 集成（v2 pack.json 填表即识别，warnings 随包带出，v1 存量零迁移）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validatePackManifest } from '../lib/pack_manifest.js'
import { listPacks } from '../lib/packs.js'

// ── validatePackManifest：整体拒收口径 ──

test('manifest v2：manifest 非对象（数组/数字/字符串 JSON 值）→ pack=null 整包拒收 + errors 一条', () => {
  for (const bad of [[], [1, 2], 42, 'str', null]) {
    const { pack, errors } = validatePackManifest(bad, { dirName: 'x' })
    assert.equal(pack, null, `输入 ${JSON.stringify(bad)} 应整包拒收`)
    assert.equal(errors.length, 1)
    assert.ok(errors[0].message.includes('不是 JSON 对象'))
  }
})

test('manifest v2：空对象 = 合法包（name 回退目录名，四件套缺省=不声明）', () => {
  const { pack, errors } = validatePackManifest({}, { dirName: 'my-kit' })
  assert.deepEqual(errors, [])
  assert.equal(pack.name, 'my-kit')
  assert.equal('description' in pack, false)
  assert.equal('stages' in pack, false)
  assert.equal('elements' in pack, false)
  assert.equal('capabilities' in pack, false)
  assert.equal('playbook' in pack, false)
  assert.equal('theme' in pack, false)
})

// ── v1 兼容：能力包清单零迁移 ──

test('manifest v2：v1 清单（name/description/skill/recommendStages）原样透传且无 warnings', () => {
  const v1 = { name: '封面套件', description: '三画幅封面', skill: 'media:cover', recommendStages: ['research', ' cards ', 42, ''] }
  const { pack, errors } = validatePackManifest(v1, { dirName: 'cover' })
  assert.deepEqual(errors, [])
  assert.equal(pack.name, '封面套件')
  assert.equal(pack.description, '三画幅封面')
  assert.equal(pack.skill, 'media:cover')
  assert.deepEqual(pack.recommendStages, ['research', 'cards'], '滤非字符串项+trim')
})

// ── stages：[{key,label?,description?}] + 裸字符串 + 去重 + 坏项丢弃 ──

test('manifest v2：stages 裸字符串/对象混填、label 缺省=key、description 可选、同 key 去重', () => {
  const { pack, errors } = validatePackManifest({
    stages: [
      'research',
      { key: 'draft', label: '写稿', description: '大纲与脚本' },
      { key: 'draft', label: '重复的不收' },
      { key: '  ', label: '空 key 丢弃' },
      { label: '没有 key 丢弃' },
      42,
      null,
    ],
  }, { dirName: 'w' })
  assert.deepEqual(pack.stages, [
    { key: 'research', label: 'research' },
    { key: 'draft', label: '写稿', description: '大纲与脚本' },
  ])
  // 42 与 null 不是对象项被静默滤掉（objectItemsOf），空 key/缺 key 的两条记 errors
  assert.equal(errors.length, 2)
  assert.equal(errors[0].path, 'stages[3]')
  assert.equal(errors[1].path, 'stages[4]')
})

test('manifest v2：stages 非数组 → 省略 + errors 一条', () => {
  const { pack, errors } = validatePackManifest({ stages: 'research' }, { dirName: 'w' })
  assert.equal('stages' in pack, false)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].path, 'stages')
})

// ── elements：[{kind,label?,description?}] ──

test('manifest v2：elements 声明新建入口——kind 必填非空、去重、label 缺省=kind', () => {
  const { pack, errors } = validatePackManifest({
    elements: [
      { kind: 'em_project', label: 'EM 项目卡' },
      { kind: 'em_project' }, // 重复 kind 去重
      { kind: '' }, // 空 kind 丢弃 + errors
      { label: '没有 kind 丢弃' },
    ],
  }, { dirName: 'w' })
  assert.deepEqual(pack.elements, [{ kind: 'em_project', label: 'EM 项目卡' }])
  assert.equal(errors.length, 2)
  assert.equal(errors[0].path, 'elements[2]')
  assert.equal(errors[1].path, 'elements[3]')
})

// ── capabilities：[{name, id?, description?, skill?}] ──

test('manifest v2：capabilities——name 必填、id 缺省=name、skill/description 可选、同 id 去重', () => {
  const { pack, errors } = validatePackManifest({
    capabilities: [
      { name: '账本投影', description: 'EM 项目卡', skill: '/em' },
      { id: '账本投影', name: '同 id 重复去重' }, // id 撞第一项 → 保留首个
      { name: '  ' },
      { description: '只有描述没有名字' },
    ],
  }, { dirName: 'w' })
  assert.deepEqual(pack.capabilities, [{ id: '账本投影', name: '账本投影', description: 'EM 项目卡', skill: '/em' }])
  assert.equal(errors.length, 2)
  assert.equal(errors[0].path, 'capabilities[2]')
  assert.equal(errors[1].path, 'capabilities[3]')
})

// ── playbook：{skill} XOR {inline}，裸字符串=skill 简写 ──

test('manifest v2：playbook 三种合法形态——裸字符串/对象 {skill}，{inline} 原样保留换行', () => {
  const asString = validatePackManifest({ playbook: 'em' }, { dirName: 'w' })
  assert.deepEqual(asString.pack.playbook, { skill: 'em' })
  assert.deepEqual(asString.errors, [])
  const asObject = validatePackManifest({ playbook: { skill: ' /em ' } }, { dirName: 'w' })
  assert.deepEqual(asObject.pack.playbook, { skill: '/em' }, 'skill trim 后透传')
  const asInline = validatePackManifest({ playbook: { inline: '第一步…\n第二步…' } }, { dirName: 'w' })
  assert.deepEqual(asInline.pack.playbook, { inline: '第一步…\n第二步…' })
})

test('manifest v2：playbook 歧义与空壳整体丢弃 + errors（skill+inline 并存 / 两者皆空 / 非对象）', () => {
  const both = validatePackManifest({ playbook: { skill: 'em', inline: '文本' } }, { dirName: 'w' })
  assert.equal('playbook' in both.pack, false)
  assert.equal(both.errors.length, 1)
  assert.ok(both.errors[0].message.includes('只能声明其一'))
  const empty = validatePackManifest({ playbook: { skill: '  ' } }, { dirName: 'w' })
  assert.equal('playbook' in empty.pack, false)
  assert.equal(empty.errors.length, 1)
  const badType = validatePackManifest({ playbook: 42 }, { dirName: 'w' })
  assert.equal('playbook' in badType.pack, false)
  assert.equal(badType.errors.length, 1)
})

// ── theme：平面对象 {变量名: 字符串/数字值} ──

test('manifest v2：theme 变量过滤——字符串/数字留下（数字转字符串），嵌套/空键丢弃 + errors 汇总一条', () => {
  const { pack, errors } = validatePackManifest({
    theme: { '--db-accent': '#5b8dff', '--db-density': 0.9, '--db-nested': { bad: true }, '': '无键名丢弃' },
  }, { dirName: 'w' })
  assert.deepEqual(pack.theme, { '--db-accent': '#5b8dff', '--db-density': '0.9' })
  assert.equal(errors.length, 1, '坏项汇总一条 errors')
  assert.equal(errors[0].path, 'theme')
})

test('manifest v2：theme 非对象 → 省略 + errors 一条', () => {
  const { pack, errors } = validatePackManifest({ theme: ['#5b8dff'] }, { dirName: 'w' })
  assert.equal('theme' in pack, false)
  assert.equal(errors.length, 1)
})

// ── 全维度坏 manifest：包本体仍在（宽容），warnings 齐全 ──

test('manifest v2：全坏四件套——包不拒收（宽容口径），errors 逐条收集不互相拖垮', () => {
  const { pack, errors } = validatePackManifest({
    name: '坏话大全',
    stages: 'nope',
    elements: true,
    capabilities: 'nope',
    playbook: 42,
    theme: 42,
  }, { dirName: 'w' })
  assert.equal(pack.name, '坏话大全')
  assert.equal(errors.length, 5)
})

// ── lib/packs 扫描层集成：v2 pack.json 填表即识别 + warnings 随包 ──

async function makePack(root, name, manifestText) {
  await mkdir(join(root, name), { recursive: true })
  await writeFile(join(root, name, 'pack.json'), manifestText, 'utf8')
}

test('listPacks：v2 声明包四件套 + theme 完整透传（填表即识别），v1 包同根共存零迁移', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-v2pack-proj-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const v2 = {
    name: 'EM 轻流程',
    description: '填表即用的 EM 工作流',
    stages: [{ key: 'inbox', label: '收集箱' }, 'triage'],
    elements: [{ kind: 'em_project', label: 'EM 项目卡' }],
    capabilities: [{ name: '账本投影', skill: '/em' }],
    playbook: { skill: 'em' },
    theme: { '--db-accent': '#22c55e' },
    recommendStages: ['inbox'],
  }
  await makePack(join(dir, '.canvas-packs'), 'em-lite', JSON.stringify(v2))
  await makePack(join(dir, '.canvas-packs'), 'legacy', JSON.stringify({ name: 'v1 老包', description: '能力包清单' }))
  const packs = await listPacks({ projectCwd: dir, globalRoot: join(tmpdir(), 'dsh-deepboard-dev-v2pack-none') })
  const kit = packs.find(pack => pack.id === 'project:em-lite')
  assert.equal(kit.name, 'EM 轻流程')
  assert.deepEqual(kit.stages, [{ key: 'inbox', label: '收集箱' }, { key: 'triage', label: 'triage' }])
  assert.deepEqual(kit.elements, [{ kind: 'em_project', label: 'EM 项目卡' }])
  assert.deepEqual(kit.capabilities, [{ id: '账本投影', name: '账本投影', skill: '/em' }])
  assert.deepEqual(kit.playbook, { skill: 'em' })
  assert.deepEqual(kit.theme, { '--db-accent': '#22c55e' })
  assert.deepEqual(kit.recommendStages, ['inbox'])
  assert.equal('warnings' in kit, false, '健康包不带 warnings')
  const legacy = packs.find(pack => pack.id === 'project:legacy')
  assert.equal(legacy.name, 'v1 老包')
  assert.equal('stages' in legacy, false, 'v1 包不凭空长出四件套')
  assert.equal('warnings' in legacy, false)
})

test('listPacks：坏项包带 warnings（包本体保留），致命坏包仍跳过', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-v2pack-warn-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await makePack(join(dir, '.canvas-packs'), 'warn-kit', JSON.stringify({ name: '带伤包', stages: 'not-array', playbook: 42 }))
  await makePack(join(dir, '.canvas-packs'), 'fatal-kit', JSON.stringify([1, 2, 3])) // 非对象 → 整包拒收
  const packs = await listPacks({ projectCwd: dir, globalRoot: join(tmpdir(), 'dsh-deepboard-dev-v2pack-none') })
  assert.equal(packs.find(pack => pack.id === 'project:fatal-kit'), undefined, '非对象清单整包拒收')
  const warn = packs.find(pack => pack.id === 'project:warn-kit')
  assert.equal(warn.name, '带伤包', '字段级坏项不拒收整包')
  assert.equal(warn.warnings.length, 2)
  assert.deepEqual(warn.warnings.map(item => item.path), ['stages', 'playbook'])
})

// ── S17-E brand 字段（侧栏品牌随包）──

test('manifest v2：brand {name, sub?} 透传；缺 name/非对象丢弃 + errors', () => {
  const ok = validatePackManifest({ name: 'x', brand: { name: ' EM ', sub: ' 项目账本 ' } }, { dirName: 'w' })
  assert.deepEqual(ok.pack.brand, { name: 'EM', sub: '项目账本' }, 'trim 后透传')
  assert.deepEqual(ok.errors, [])
  const noSub = validatePackManifest({ brand: { name: '轻流程' } }, { dirName: 'w' })
  assert.deepEqual(noSub.pack.brand, { name: '轻流程' }, 'sub 可缺省')
  for (const bad of [{ brand: 'x' }, { brand: [] }, { brand: { sub: '只有副标题' } }, { brand: { name: '  ' } }]) {
    const got = validatePackManifest(bad, { dirName: 'w' })
    assert.equal('brand' in got.pack, false, `坏形 ${JSON.stringify(bad)} 不产生 brand`)
    assert.equal(got.errors.length, 1, '记一条 errors')
    assert.equal(got.errors[0].path, 'brand')
  }
})