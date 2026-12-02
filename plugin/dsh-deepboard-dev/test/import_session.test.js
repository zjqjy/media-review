import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { episodeFileOf, validateEpisode } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

const MD1 = [
  '## 冷开场',
  '',
  '| 时间轴 | 口播 | 画面 |',
  '| --- | --- | --- |',
  '| 00:00-00:05 | 你好 | 字幕卡 |',
].join('\n')

const MD2 = [
  '## 冷开场',
  '',
  '| 时间轴 | 口播 | 画面 |',
  '| --- | --- | --- |',
  '| 00:00-00:05 | 你好 | 字幕卡 |',
  '',
  '## 论点一',
  '',
  '| 00:05-00:20 | 第一个论点 | 表格动画 |',
].join('\n')

function fakeReq(method, url, body) {
  const req = { method, url }
  if (body !== undefined) {
    const chunks = [Buffer.from(JSON.stringify(body), 'utf8')]
    req[Symbol.asyncIterator] = () => (async function* () {
      for (const chunk of chunks) yield chunk
    })()
  }
  return req
}

async function setup(t) {
  const dirA = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-imp-a-'))
  const dirB = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-imp-b-'))
  t.after(() => { rm(dirA, { recursive: true, force: true }); rm(dirB, { recursive: true, force: true }) })
  await writeFile(join(dirA, '稿A.md'), MD1, 'utf8')
  await writeFile(join(dirB, '稿B.md'), MD2, 'utf8')
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dirA } }] })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  return { dirA, dirB, api }
}

async function call(api, method, url, body) {
  const res = fakeRes()
  await api(fakeReq(method, url, body), res)
  return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
}

test('validateEpisode：空 script（无稿项目）与 session 字段', () => {
  const base = {
    version: 1,
    rev: 1,
    title: '第5期',
    script: { mdPath: '', sha256: '', rows: [] },
    cards: {},
    annotations: [],
    stages: { script: 'active' },
    promptTemplate: '给 R{no} 做画面设计',
  }
  assert.deepEqual(validateEpisode(base), [])
  assert.deepEqual(validateEpisode({ ...base, session: null }), [])
  assert.deepEqual(validateEpisode({ ...base, session: { id: 'sess-1', title: '主会话' } }), [])
  const bad = validateEpisode({
    ...base,
    session: '会话',
    script: { mdPath: 3, sha256: null, rows: [] },
  }).join('\n')
  assert.ok(bad.includes('session 必须是对象'), bad)
  assert.ok(bad.includes('script.mdPath'), bad)
  assert.ok(bad.includes('script.sha256'), bad)
  assert.ok(validateEpisode({ ...base, session: { id: '  ' } }).join('\n').includes('session.id'))
  assert.ok(validateEpisode({ ...base, session: { id: 's1', title: 3 } }).join('\n').includes('session.title'))
})

test('GET episode?cwd= 显式优先于会话推断', async t => {
  const { dirA, dirB, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dirB, mdPath: '稿B.md' })
  const implicit = await call(api, 'GET', '/deepboard-dev/api/episode')
  assert.equal(implicit.status, 200)
  assert.equal(implicit.body.title, '稿A')
  const explicit = await call(api, 'GET', `/deepboard-dev/api/episode?cwd=${encodeURIComponent(dirB)}`)
  assert.equal(explicit.status, 200)
  assert.equal(explicit.body.title, '稿B')
  const missing = await call(api, 'GET', `/deepboard-dev/api/episode?cwd=${encodeURIComponent(join(dirB, 'nope'))}`)
  assert.equal(missing.status, 404)
  assert.match(missing.body.error, /项目目录不存在/)
})

test('POST import-script：空稿项目补稿——只导数据不推进阶段（B14）', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dirA })
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/import-script', { cwd: dirA, mdPath: '稿A.md' })
  assert.equal(status, 200)
  assert.deepEqual(body.episode.script.rows.map(row => row.no), ['R01'])
  assert.equal(body.episode.script.mdPath, '稿A.md')
  // B14 阶段越权修复：bootstrap（无稿）建的是 research=active——导入不再翻转 stages
  assert.equal(body.episode.stages.research, 'active', '导入不推进：research 保持 active')
  assert.equal(body.episode.stages.outline, 'locked')
  assert.equal(body.episode.stages.script, 'locked')
  assert.equal(body.episode.stages.cards, 'locked')
  assert.equal(body.episode.rev, 2)
})

test('POST stages/advance：显式推进（当前 done/下一 active）与跳过（skipped）', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dirA })
  // 先补稿（不推进阶段），再四步推进 research→outline→script→voiceover→cards
  await call(api, 'POST', '/deepboard-dev/api/import-script', { cwd: dirA, mdPath: '稿A.md' })
  const advance = async () => {
    const episode = JSON.parse(await readFile(episodeFileOf(dirA), 'utf8'))
    return call(api, 'POST', '/deepboard-dev/api/stages/advance', { cwd: dirA, rev: episode.rev })
  }
  const s1 = await advance()
  assert.equal(s1.status, 200)
  assert.equal(s1.body.stages.research, 'done')
  assert.equal(s1.body.stages.outline, 'active')
  const s2 = await advance()
  assert.equal(s2.body.stages.outline, 'done')
  assert.equal(s2.body.stages.script, 'active')
  const s3 = await advance()
  assert.equal(s3.body.stages.script, 'done')
  assert.equal(s3.body.stages.voiceover, 'active')
  // 跳过：voiceover 显式标 skipped（不记 done），cards 转 active
  const episode3 = JSON.parse(await readFile(episodeFileOf(dirA), 'utf8'))
  const s4 = await call(api, 'POST', '/deepboard-dev/api/stages/advance', { cwd: dirA, rev: episode3.rev, mode: 'skip' })
  assert.equal(s4.status, 200)
  assert.equal(s4.body.stages.voiceover, 'skipped', '跳过=显式标 skipped')
  assert.equal(s4.body.stages.cards, 'active')
  // 推进到底：cards→storyboard→assets→compose→publish→review，最后阶段再推一次记 done、无下一阶段，仍 200
  for (let i = 0; i < 6; i += 1) await advance()
  const final = JSON.parse(await readFile(episodeFileOf(dirA), 'utf8'))
  assert.equal(final.stages.review, 'done', '最后阶段推进记 done')
  // 全部无 active：再推 → 400 中文
  const finalRev = final.rev
  const over = await call(api, 'POST', '/deepboard-dev/api/stages/advance', { cwd: dirA, rev: finalRev })
  assert.equal(over.status, 400)
  assert.match(over.body.error, /没有活跃阶段/)
  // 乐观 rev：过期 rev → 409
  const stale = await call(api, 'POST', '/deepboard-dev/api/stages/advance', { cwd: dirA, rev: 1 })
  assert.equal(stale.status, 409)
})

test('POST import-script：换稿按 body.cwd 显式目录更新（stages 不动，B14）', async t => {
  const { dirA, dirB, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dirB, mdPath: '稿B.md' })
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/import-script', { cwd: dirB, mdPath: '稿B.md' })
  assert.equal(status, 200)
  assert.deepEqual(body.episode.script.rows.map(row => row.no), ['R01', 'R02'])
  assert.equal(body.episode.script.mdPath, '稿B.md')
  // B14：带稿 bootstrap 的默认 stages（script=done/cards=active）不被导入改动
  assert.equal(body.episode.stages.script, 'done')
  assert.equal(body.episode.stages.cards, 'active')
  assert.equal(body.episode.rev, 2)
  const dirAEpisode = JSON.parse(await readFile(episodeFileOf(dirA), 'utf8'))
  assert.equal(dirAEpisode.rev, 1)
})

test('POST import-script：cards 已定稿 → 409 中文', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  const onDisk = JSON.parse(await readFile(episodeFileOf(dirA), 'utf8'))
  onDisk.stages.cards = 'done'
  await writeFile(episodeFileOf(dirA), `${JSON.stringify(onDisk, null, 2)}\n`, 'utf8')
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/import-script', { cwd: dirA, mdPath: '稿A.md' })
  assert.equal(status, 409)
  assert.match(body.error, /已定稿/)
})

test('POST import-script：md 不存在 → 中文报错；缺 cwd 走会话推断', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  const noMd = await call(api, 'POST', '/deepboard-dev/api/import-script', { cwd: dirA, mdPath: 'nope.md' })
  assert.equal(noMd.status, 404)
  assert.match(noMd.body.error, /逐字稿不存在/)
  const noCwd = await call(api, 'POST', '/deepboard-dev/api/import-script', { mdPath: '稿A.md' })
  assert.equal(noCwd.status, 200)
  assert.deepEqual(noCwd.body.episode.script.rows.map(row => row.no), ['R01'])
  assert.equal(noCwd.body.episode.rev, 2)
})

test('canvas guideDismissed：落盘、保留与非法值', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  const put = await call(api, 'PUT', '/deepboard-dev/api/canvas', { camera: { x: 0, y: 0, zoom: 1 }, guideDismissed: true })
  assert.equal(put.status, 200)
  const got = await call(api, 'GET', `/deepboard-dev/api/canvas?cwd=${encodeURIComponent(dirA)}`)
  assert.equal(got.body.guideDismissed, true)
  const putAgain = await call(api, 'PUT', '/deepboard-dev/api/canvas', { camera: { x: 1, y: 1, zoom: 1 } })
  assert.equal(putAgain.status, 200)
  const gotAgain = await call(api, 'GET', `/deepboard-dev/api/canvas?cwd=${encodeURIComponent(dirA)}`)
  assert.equal(gotAgain.body.guideDismissed, true)
  const off = await call(api, 'PUT', '/deepboard-dev/api/canvas', { camera: { x: 0, y: 0, zoom: 1 }, guideDismissed: false })
  assert.equal(off.status, 200)
  const bad = await call(api, 'PUT', '/deepboard-dev/api/canvas', { camera: { x: 0, y: 0, zoom: 1 }, guideDismissed: 'yes' })
  assert.equal(bad.status, 400)
  assert.match(bad.body.error, /guideDismissed/)
})

test('POST session：绑定 / 幂等 / 解绑', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  const bind = await call(api, 'POST', '/deepboard-dev/api/session', { cwd: dirA, session: { id: 'sess-1', title: '主会话' } })
  assert.equal(bind.status, 200)
  assert.deepEqual(bind.body.episode.session, { id: 'sess-1', title: '主会话' })
  assert.equal(bind.body.episode.rev, 2)
  const again = await call(api, 'POST', '/deepboard-dev/api/session', { cwd: dirA, session: { id: 'sess-1', title: '主会话' } })
  assert.equal(again.status, 200)
  assert.equal(again.body.unchanged, true)
  assert.equal(again.body.episode.rev, 2)
  const unbind = await call(api, 'POST', '/deepboard-dev/api/session', { cwd: dirA, session: null })
  assert.equal(unbind.status, 200)
  assert.equal(unbind.body.episode.session, null)
  assert.equal(unbind.body.episode.rev, 3)
})

test('POST session：缺 cwd 走会话推断；非法参数中文报错', async t => {
  const { dirA, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dirA, mdPath: '稿A.md' })
  const fallback = await call(api, 'POST', '/deepboard-dev/api/session', { session: { id: 'sess-2', title: '' } })
  assert.equal(fallback.status, 200)
  const onDisk = JSON.parse(await readFile(episodeFileOf(dirA), 'utf8'))
  assert.equal(onDisk.session.id, 'sess-2')
  const missing = await call(api, 'POST', '/deepboard-dev/api/session', { cwd: dirA })
  assert.equal(missing.status, 400)
  assert.match(missing.body.error, /缺少 session/)
  const emptyId = await call(api, 'POST', '/deepboard-dev/api/session', { cwd: dirA, session: { id: '  ', title: 'x' } })
  assert.equal(emptyId.status, 400)
  assert.match(emptyId.body.error, /session\.id/)
})
