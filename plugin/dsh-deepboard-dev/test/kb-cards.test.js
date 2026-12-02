// S16-C kb 知识卡单测：lib/kb_cards 纯解析层（parseOrigin 各形态/frontmatter 宽容/状态归一/
// vault 配置最小解析/感知落卡规划）+ lib/kb_vault IO（fixture vault：listKbCards 过滤 since、
// readKbCard 解析与正文截断、file 路径穿越拒绝、vault 三路发现与「未配置」400）+ 端点
// （fakeCtx 直调 prefix handler，GET + query 参数，不启 HTTP）+ kb_card 卡种注册表 round-trip
// + 可删集放行。fixture 全部临时目录，零个人路径。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import {
  KB_CHECK_INTERVAL_MS, KB_RESCAN_WINDOW_MS, canonicalStatusOf, lastSegmentOf,
  parseFrontmatterText, parseKbConfigText, parseOrigin, planKbLandings, titleOfBody,
} from '../lib/kb_cards.js'
import { KbNotConfiguredError, listKbCards, readKbCard, resolveKbVault } from '../lib/kb_vault.js'
import { NODE_TYPE_DEFS } from '../client/src/node-registry.js'
import { DELETABLE_TYPES, deriveFlow, flowToCanvas, selectDeletable } from '../client/src/graph.js'
import { fakeCtx, fakeRes } from './helpers.js'

// ── fixture：临时目录造一个 kb vault（仿 em-summary.test.js 的 makeEmProject 模式）──

const T0 = new Date('2026-11-30T10:00:00Z').getTime()

async function writeCard(dir, rel, text, mtime = T0) {
  const target = join(dir, rel)
  await mkdir(join(target, '..'), { recursive: true })
  await writeFile(target, text, 'utf8')
  await utimes(target, new Date(mtime), new Date(mtime))
}

// 一个小 vault：收件箱提议 1（带 origin，T0+60s）+ 卡片目录 3（带 origin/无 origin/坏 frontmatter，
// 其中一张在子目录、一张在隐藏目录外）+ 冻结区 1（旧状态「沉淀」）+ .kb/config.toml 自定义目录。
async function makeVault(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-kb-vault-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeCard(dir, '.kb/config.toml', [
    '# 测试配置',
    'cards_dir = "09_知识卡"',
    'history_dirs = ["08_快捕"]',
    '',
  ].join('\n'))
  await writeCard(dir, '.kb/inbox/p-20261130-001ab.md', [
    '---',
    'aliases: [从 EM 提议来的卡]',
    'kind: 做法',
    'domain: DSH 插件开发',
    'status: 提议',
    'source: AI提议',
    'origin: {project: media-review, step: S16}',
    '---',
    '',
    '# EM 提议的知识卡',
    '',
    '把知识卡回链进画布。',
  ].join('\n'), T0 + 60000)
  await writeCard(dir, '09_知识卡/2026-11-28_带出处的卡.md', [
    '---',
    'kind: 案例',
    'domain: 某领域',
    'status: 候选',
    'origin: {project: media-review, step: S10}',
    '---',
    '',
    '# 带出处的卡',
    '',
    '正文内容第一段。',
  ].join('\n'))
  await writeCard(dir, '09_知识卡/子目录/无出处的卡.md', [
    '---',
    'kind: 事实',
    'domain: 某领域',
    'status: 生效中',
    '---',
    '',
    '# 无出处的卡',
    '',
    '没有 origin 字段。',
  ].join('\n'), T0 + 120000)
  await writeCard(dir, '09_知识卡/坏frontmatter的卡.md', '没有前言块的一篇笔记\n\n正文随便写。\n')
  await writeCard(dir, '08_快捕/旧快捕卡.md', [
    '---',
    'kind: 案例',
    'domain: 旧领域',
    'status: 沉淀',
    '---',
    '',
    '# 旧快捕卡',
  ].join('\n'))
  // 隐藏目录里的 md 不进列表（.obsidian/.trash 一类）
  await writeCard(dir, '.obsidian/不该出现的卡.md', '# 隐藏\n')
  return dir
}

// 环境守卫：resolveKbVault 相关用例把 KB_VAULT/KB_CONFIG 指到 fixture，用完还原
function guardEnv(t) {
  const saved = { vault: process.env.KB_VAULT, config: process.env.KB_CONFIG }
  t.after(() => {
    if (saved.vault === undefined) delete process.env.KB_VAULT; else process.env.KB_VAULT = saved.vault
    if (saved.config === undefined) delete process.env.KB_CONFIG; else process.env.KB_CONFIG = saved.config
  })
}

// ── 纯解析层：parseOrigin 各形态 ──

test('parseOrigin：内联字典字符串（kb frontmatter.py 的落盘形态）', () => {
  assert.deepEqual(parseOrigin('{project: media-review, step: S10}'), { project: 'media-review', step: 'S10', raw: '{project: media-review, step: S10}' })
})

test('parseOrigin：k=v 风格与 origin= 前缀', () => {
  assert.equal(parseOrigin('project=embedded-project-manager,step=S24').project, 'embedded-project-manager')
  assert.equal(parseOrigin('project=embedded-project-manager,step=S24').step, 'S24')
  const prefixed = parseOrigin('origin=project=x,step=S1')
  assert.equal(prefixed.project, 'x')
  assert.equal(prefixed.step, 'S1')
})

test('parseOrigin：对象入参（上游已解析）与引号值、多余键、空格', () => {
  assert.deepEqual(parseOrigin({ project: 'p1', step: 'S2' }), { project: 'p1', step: 'S2', raw: '' })
  assert.equal(parseOrigin('{project: "my-app", step: \'S3\'}').project, 'my-app')
  assert.equal(parseOrigin('{project: "my-app", step: \'S3\'}').step, 'S3')
  const extra = parseOrigin('{project: p, domain: d, extra: e, step: S4}')
  assert.equal(extra.project, 'p')
  assert.equal(extra.step, 'S4')
  const spaced = parseOrigin('{project: p , step : S5 }')
  assert.equal(spaced.project, 'p')
  assert.equal(spaced.step, 'S5')
})

test('parseOrigin：缺字段/空值/乱串 → 空串兜底不炸', () => {
  assert.equal(parseOrigin('{project: p}').step, '')
  assert.equal(parseOrigin('{step: S1}').project, '')
  assert.equal(parseOrigin('').project, '')
  assert.equal(parseOrigin(null).project, '')
  assert.equal(parseOrigin(undefined).step, '')
  assert.equal(parseOrigin('随便一句话').project, '')
  assert.equal(parseOrigin('随便一句话').raw, '随便一句话')
  assert.equal(parseOrigin(42).project, '', '裸数字没有 project=…，空兜底')
})

// ── 纯解析层：frontmatter 宽容解析 ──

test('parseFrontmatterText：标准块拆 meta/body，行内注释剥离、引号值解包', () => {
  const { meta, body } = parseFrontmatterText([
    '---',
    'kind: 做法   # 人工补的性质',
    'status: "候选"',
    "origin: {project: p, step: S1}",
    '---',
    '# 标题',
    '',
    '正文。',
  ].join('\n'))
  assert.equal(meta.kind, '做法')
  assert.equal(meta.status, '候选')
  assert.equal(meta.origin, '{project: p, step: S1}')
  assert.equal(body, '# 标题\n\n正文。')
})

test('parseFrontmatterText：BOM 容忍、坏行跳过、无前言块、CRLF', () => {
  const bom = parseFrontmatterText('\uFEFF---\nstatus: 候选\n---\n正文')
  assert.equal(bom.meta.status, '候选')
  const messy = parseFrontmatterText('---\n: 没有键\na b: 键里有空格\n- 块列表行\n\nok: 有值\n---\n正文')
  assert.deepEqual(Object.keys(messy.meta), ['ok'])
  const plain = parseFrontmatterText('没有前言块\n第二行')
  assert.deepEqual(plain.meta, {})
  assert.equal(plain.body, '没有前言块\n第二行')
  const crlf = parseFrontmatterText('---\r\nstatus: 候选\r\n---\r\n正文')
  assert.equal(crlf.meta.status, '候选')
})

test('titleOfBody/canonicalStatusOf：一级标题提取与状态归一（提议/旧状态映射/未知回候选）', () => {
  assert.equal(titleOfBody('# 标题 here\n正文', '主干'), '标题 here')
  assert.equal(titleOfBody('没有标题', '主干'), '主干')
  assert.equal(canonicalStatusOf('anything', { inbox: true }), '提议')
  assert.equal(canonicalStatusOf('生效中'), '生效中')
  assert.equal(canonicalStatusOf('沉淀'), '生效中', '旧状态「沉淀」映射生效中（kb 同款）')
  assert.equal(canonicalStatusOf('快捕'), '候选')
  assert.equal(canonicalStatusOf('已归档'), '历史')
  assert.equal(canonicalStatusOf('乱写的'), '候选')
  assert.equal(canonicalStatusOf(undefined), '候选')
  assert.equal(lastSegmentOf('X:/work/某项目/'), '某项目')
})

test('parseKbConfigText：cards_dir/history_dirs 解析，缺省回默认，非法目录丢弃', () => {
  const custom = parseKbConfigText('cards_dir = "知识库"\nhistory_dirs = ["旧卡", "归档"]\n')
  assert.equal(custom.cardsDir, '知识库')
  assert.deepEqual(custom.historyDirs, ['旧卡', '归档'])
  const fallback = parseKbConfigText('# 只有注释\nunknown = 1\n')
  assert.equal(fallback.cardsDir, '09_知识卡')
  assert.deepEqual(fallback.historyDirs, ['08_快捕'])
  assert.equal(parseKbConfigText('cards_dir = "../逃逸"').cardsDir, '09_知识卡', '.. 段丢弃')
  assert.equal(parseKbConfigText('cards_dir = "C:/绝对/路径"').cardsDir, '09_知识卡', '绝对路径丢弃')
  assert.equal(parseKbConfigText('cards_dir = ".点开头"').cardsDir, '09_知识卡')
  const empty = parseKbConfigText('history_dirs = []')
  assert.deepEqual(empty.historyDirs, [], '显式空数组=无冻结区')
})

// ── 纯解析层：感知落卡规划 ──

const EM_NODES = [
  { id: 'em1', type: 'em_project', data: { emCwd: 'D:/work/media-review' } },
  { id: 'ems16', type: 'em_step', data: { emCwd: 'D:/work/media-review', stepId: 'S16' } },
  { id: 'ems99', type: 'em_step', data: { emCwd: 'D:/work/other-proj', stepId: 'S16' } },
]

test('planKbLandings：origin.project 命中 emCwd 末段 → 落卡规划；step 命中连步骤卡', () => {
  const landings = planKbLandings({
    cards: [{ file: '.kb/inbox/p-1.md', origin: '{project: media-review, step: S16}', mtime: 1 }],
    vault: 'X:/vault',
    nodes: EM_NODES,
  })
  assert.equal(landings.length, 1)
  assert.equal(landings[0].projectId, 'em1')
  assert.equal(landings[0].stepId, 'ems16', 'origin.step 命中同项目 em_step → 回链步骤卡')
})

test('planKbLandings：step 不命中（项目不同）回退连项目卡；无 step 直连项目卡', () => {
  const noStep = planKbLandings({ cards: [{ file: 'a.md', origin: '{project: media-review}' }], vault: 'V', nodes: EM_NODES })
  assert.equal(noStep[0].stepId, null)
  const wrongStep = planKbLandings({ cards: [{ file: 'a.md', origin: '{project: media-review, step: S99}' }], vault: 'V', nodes: EM_NODES })
  assert.equal(wrongStep[0].stepId, null, '项目里没有 S99 步骤卡 → 连项目卡')
})

test('planKbLandings：无 origin / project 不命中 / 同 file 幂等 / 重复卡去重', () => {
  const landings = planKbLandings({
    cards: [
      { file: 'a.md', origin: '', mtime: 1 },
      { file: 'b.md', origin: '{project: no-such-project}', mtime: 2 },
      { file: 'c.md', origin: '{project: media-review}', mtime: 3 },
      { file: 'c.md', origin: '{project: media-review}', mtime: 3 },
      { file: 'd.md', origin: '{project: media-review}', mtime: 4 },
    ],
    vault: 'V',
    nodes: [...EM_NODES, { id: 'kb1', type: 'kb_card', data: { vault: 'V', file: 'd.md' } }],
  })
  assert.deepEqual(landings.map(landing => landing.card.file), ['c.md'], 'a 无 origin、b 不命中、d 已落卡都跳过；c 去重只落一次')
})

test('planKbLandings：vault 不同不算已落；画布无 em_project 或输入残缺 → 空数组', () => {
  const otherVault = planKbLandings({
    cards: [{ file: 'd.md', origin: '{project: media-review}' }],
    vault: 'OTHER',
    nodes: [...EM_NODES, { id: 'kb1', type: 'kb_card', data: { vault: 'V', file: 'd.md' } }],
  })
  assert.equal(otherVault.length, 1, 'vault 不同 → 不算同卡')
  assert.deepEqual(planKbLandings({ cards: [{ file: 'a.md', origin: '{project: media-review}' }], vault: 'V', nodes: [] }), [])
  assert.deepEqual(planKbLandings({ cards: 'not-array', vault: 'V', nodes: EM_NODES }), [])
  assert.deepEqual(planKbLandings({}), [])
  assert.equal(KB_CHECK_INTERVAL_MS, 30000)
  assert.equal(KB_RESCAN_WINDOW_MS, 30 * 60 * 1000)
})

// ── IO 层：listKbCards / readKbCard / vault 发现 ──

test('listKbCards：收件箱提议+卡片+冻结区全扫，状态/标题/origin/mtime 各字段（坏文件跳过）', async t => {
  const dir = await makeVault(t)
  const cards = await listKbCards(dir)
  const byFile = new Map(cards.map(card => [card.file, card]))
  assert.equal(cards.length, 5, '收件箱 1 + 卡片目录 3（子目录递归、坏 frontmatter 也是卡）+ 冻结区 1；隐藏目录不在内')
  const inbox = byFile.get('.kb/inbox/p-20261130-001ab.md')
  assert.equal(inbox.status, '提议', '收件箱文件一律「提议」')
  assert.equal(inbox.title, 'EM 提议的知识卡')
  assert.equal(inbox.origin, '{project: media-review, step: S16}')
  assert.equal(inbox.mtime, T0 + 60000)
  assert.equal(byFile.get('09_知识卡/2026-11-28_带出处的卡.md').status, '候选')
  assert.equal(byFile.get('09_知识卡/子目录/无出处的卡.md').status, '生效中', '子目录递归扫进')
  const bad = byFile.get('09_知识卡/坏frontmatter的卡.md')
  assert.equal(bad.status, '候选', '无前言块 → 候选兜底')
  assert.equal(bad.title, '坏frontmatter的卡', '无一级标题 → 文件名主干兜底')
  assert.equal(byFile.get('08_快捕/旧快捕卡.md').status, '生效中', '旧状态「沉淀」按 kb 规则显示生效中')
  assert.equal(cards.some(card => card.file.includes('不该出现')), false, '隐藏目录不进列表')
  assert.ok(cards.every((card, index, list) => index === 0 || list[index - 1].mtime <= card.mtime), 'mtime 升序')
})

test('listKbCards：since 过滤 mtime（画布感知轮询的增量检查点）', async t => {
  const dir = await makeVault(t)
  const cards = await listKbCards(dir, { since: T0 + 30000 })
  assert.deepEqual(cards.map(card => card.file), [
    '.kb/inbox/p-20261130-001ab.md',
    '09_知识卡/子目录/无出处的卡.md',
  ], '只回 mtime > since 的卡，升序')
  assert.deepEqual(await listKbCards(dir, { since: T0 + 600000 }), [], '窗口之后的空回'
  )
})

test('listKbCards：参数校验（缺失/相对路径 400；目录不存在 404）', async t => {
  await assert.rejects(listKbCards(''), error => error.notFound === undefined, '缺失走 InputError')
  await assert.rejects(listKbCards('relative/dir'), error => error.notFound === undefined, '相对路径走 InputError')
  await assert.rejects(listKbCards(join(tmpdir(), 'dsh-deepboard-dev-kb-ghost-xyz')), error => error.notFound === true, '目录不存在走 NotFoundError')
})

test('readKbCard：正常解析（title/status/origin/kind/domain/body 截断）；收件箱=提议', async t => {
  const dir = await makeVault(t)
  const card = await readKbCard(dir, '09_知识卡/2026-11-28_带出处的卡.md')
  assert.equal(card.title, '带出处的卡')
  assert.equal(card.status, '候选')
  assert.equal(card.origin, '{project: media-review, step: S10}')
  assert.equal(card.kind, '案例')
  assert.equal(card.domain, '某领域')
  assert.ok(card.body.includes('正文内容第一段'))
  const proposal = await readKbCard(dir, '.kb/inbox/p-20261130-001ab.md')
  assert.equal(proposal.status, '提议')
  // 正文截断：造一张超长卡
  const long = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-kb-long-'))
  t.after(() => rm(long, { recursive: true, force: true }))
  await writeCard(long, '09_知识卡/长卡.md', `---\nstatus: 候选\n---\n\n# 长卡\n\n${'x'.repeat(5000)}\n`)
  const truncated = await readKbCard(long, '09_知识卡/长卡.md')
  assert.equal(truncated.body.length, 1201, 'KB_CARD_BODY_LIMIT=1200 截断 + 省略号')
  assert.ok(truncated.body.endsWith('…'))
})

test('readKbCard：file 路径穿越全拒绝（../、绝对路径、非 md、symlink 越界）', async t => {
  const dir = await makeVault(t)
  for (const bad of ['../outside.md', '09_知识卡/../../逃逸.md', 'C:/绝对.md', '/etc/x.md', '.kb/inbox/../config.toml', '09_知识卡/带出处的卡.txt', '', '   ']) {
    await assert.rejects(readKbCard(dir, bad), error => error.notFound === undefined, `穿越/非法路径拒绝：${bad}`)
  }
  // symlink/junction 跳出 vault 的路也堵死（realpath 围栏）。Windows 文件符号链接要特权，
  // 用目录 junction（免特权）指到 vault 外，经 junction 引用的卡 realpath 已不在 vault 内。
  const outside = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-kb-outside-'))
  t.after(() => rm(outside, { recursive: true, force: true }))
  await writeFile(join(outside, 'secret.md'), '# 秘密\n', 'utf8')
  await symlink(outside, join(dir, '09_知识卡', '外链'), 'junction')
  await assert.rejects(readKbCard(dir, '09_知识卡/外链/secret.md'), error => error.notFound === undefined, 'junction 越界拒绝')
  await assert.rejects(
    readKbCard(dir, '09_知识卡/不存在.md'),
    error => error.notFound === true,
    '文件不存在走 NotFoundError',
  )
})

test('resolveKbVault：显式参数 > KB_VAULT > 用户配置（KB_CONFIG）> 未配置 400', async t => {
  guardEnv(t)
  const dir = await makeVault(t)
  assert.equal(await resolveKbVault(dir), dir, '显式参数直取')
  await assert.rejects(resolveKbVault('relative/x'), error => error.notFound === undefined, '相对路径 400')
  await assert.rejects(resolveKbVault(join(tmpdir(), 'dsh-deepboard-dev-kb-ghost-xyz')), error => error.notFound === true, '目录不存在 404')
  delete process.env.KB_CONFIG
  process.env.KB_VAULT = dir
  assert.equal(await resolveKbVault(''), dir, 'KB_VAULT 环境变量')
  process.env.KB_VAULT = ''
  process.env.KB_CONFIG = join(dir, '.kb', 'user-vault.toml')
  const otherVault = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-kb-uservault-'))
  await writeFile(process.env.KB_CONFIG, `vault = "${otherVault.replace(/\\/g, '/')}"\n`, 'utf8')
  assert.equal(await resolveKbVault(''), otherVault.replace(/\\/g, '/'), '用户配置 vault 键（正斜杠写法也认）')
  process.env.KB_CONFIG = join(tmpdir(), 'dsh-deepboard-dev-kb-no-such-config.toml')
  await assert.rejects(
    resolveKbVault(''),
    error => error instanceof KbNotConfiguredError && error.notFound === undefined,
    '三路全空 → KbNotConfiguredError（400「kb 未配置」）',
  )
})

// ── host 端点：GET /deepboard-dev/api/kb/recent + /deepboard-dev/api/kb/card ──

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

test('kb 端点：recent 200 {ok, vault, cards}；card 200 {ok, card}；穿越 400；缺文件 404', async t => {
  guardEnv(t)
  const dir = await makeVault(t)
  const call = await setupApi(t)
  const recent = await call(`/deepboard-dev/api/kb/recent?vault=${encodeURIComponent(dir)}&since=${T0 + 30000}`)
  assert.equal(recent.status, 200)
  assert.equal(recent.body.ok, true)
  assert.equal(recent.body.vault, dir, 'vault 回显（client 落卡要存指针）')
  assert.deepEqual(recent.body.cards.map(card => card.file), [
    '.kb/inbox/p-20261130-001ab.md',
    '09_知识卡/子目录/无出处的卡.md',
  ])
  const card = await call(`/deepboard-dev/api/kb/card?vault=${encodeURIComponent(dir)}&file=${encodeURIComponent('.kb/inbox/p-20261130-001ab.md')}`)
  assert.equal(card.status, 200)
  assert.equal(card.body.ok, true)
  assert.equal(card.body.card.title, 'EM 提议的知识卡')
  assert.equal(card.body.card.status, '提议')
  const escape = await call(`/deepboard-dev/api/kb/card?vault=${encodeURIComponent(dir)}&file=${encodeURIComponent('../逃逸.md')}`)
  assert.equal(escape.status, 400, 'file 穿越拒绝')
  const ghost = await call(`/deepboard-dev/api/kb/card?vault=${encodeURIComponent(dir)}&file=${encodeURIComponent('09_知识卡/不存在.md')}`)
  assert.equal(ghost.status, 404, '卡文件不存在 404')
  const badVault = await call('/deepboard-dev/api/kb/card?vault=relative&file=x.md')
  assert.equal(badVault.status, 400, 'vault 相对路径 400')
})

test('kb 端点：未配置 vault → 400「kb 未配置」（client 感知轮询按此静默跳过）', async t => {
  guardEnv(t)
  process.env.KB_VAULT = ''
  process.env.KB_CONFIG = join(tmpdir(), 'dsh-deepboard-dev-kb-no-such-config.toml')
  const call = await setupApi(t)
  const res = await call('/deepboard-dev/api/kb/recent')
  assert.equal(res.status, 400)
  assert.match(res.body.error, /kb 未配置/)
})

// ── 卡种注册表：kb_card 数据接缝 round-trip + 可删集 ──

const CAMERA = { x: 0, y: 0, zoom: 1 }

test('node-registry：kb_card deriveFlow→flowToCanvas round-trip', () => {
  assert.deepEqual(NODE_TYPE_DEFS.kb_card.kinds, ['kb_card'])
  const doc = {
    nodes: { kb1: { kind: 'kb_card', vault: 'X:/vault', file: '.kb/inbox/p-1.md', x: 5, y: 6 } },
    edges: [],
    positions: {},
    camera: CAMERA,
  }
  const { nodes } = deriveFlow(doc)
  const node = nodes.find(item => item.id === 'kb1')
  assert.equal(node.type, 'kb_card')
  assert.deepEqual(node.data, { vault: 'X:/vault', file: '.kb/inbox/p-1.md' })
  const back = flowToCanvas(nodes, [], CAMERA, {})
  assert.deepEqual(back.nodes.kb1, { kind: 'kb_card', vault: 'X:/vault', file: '.kb/inbox/p-1.md', x: 5, y: 6 })
})

test('node-registry：kb_card 缺字段缺省空串（宽容 round-trip 不炸）', () => {
  const { nodes } = deriveFlow({ nodes: { kb1: { kind: 'kb_card' } }, edges: [], positions: {}, camera: CAMERA })
  assert.deepEqual(nodes.find(node => node.id === 'kb1').data, { vault: '', file: '' })
  const back = flowToCanvas(nodes, [], CAMERA, {})
  assert.deepEqual(back.nodes.kb1, { kind: 'kb_card', vault: '', file: '', x: 0, y: 0 })
})

test('DELETABLE_TYPES：kb_card 放行（vault 只读映射卡可删），deliverable 仍保护', () => {
  assert.equal(DELETABLE_TYPES.has('kb_card'), true)
  const nodes = [
    { id: 'kb1', type: 'kb_card', data: {} },
    { id: 'd1', type: 'deliverable', data: {} },
  ]
  assert.deepEqual(selectDeletable(nodes).map(node => node.id), ['kb1'])
})
