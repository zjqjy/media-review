import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { apply } from '../index.js'
import { episodeFileOf } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

// ── B17 阶段视图行内编辑端点：POST /deepboard-dev/api/script/row-edit ──
// 口径钉住：voice/visual=行字段原地改写（编号/顺序/其余行全不动，无 remap）；design=cards[rxx].design
//（source 恒 'human'——用户编辑不写 AI 来源；缺卡=首版新建；不推进阶段）；乐观 rev 冲突 409 带最新
// episode；改动只进 episode.json 工作态（note 随回执明示不回写源 md）。

const EPISODE = {
  version: 1,
  rev: 5,
  title: '测试一期',
  script: {
    mdPath: '逐字稿.md',
    sha256: 'a'.repeat(64),
    rows: [
      { no: 'R01', section: '冷开场', voice: 'v1', visual: '', storyboard: '' },
      { no: 'R02', section: '冷开场', voice: 'v2', visual: 'p2', storyboard: '' },
      { no: 'R03', section: '论点', voice: 'v3', visual: '', storyboard: '' },
    ],
  },
  cards: {
    R02: { rev: 1, design: '二卡设计', source: 'ai', updatedAt: '2026-11-30T00:00:00.000Z' },
  },
  annotations: [
    {
      id: 'a1',
      target: { artifactId: '', selector: { start: 2, exact: 'v2', prefix: '', suffix: '' } },
      body: { type: '评', value: '节奏问题', created: '2026-11-30T00:00:00.000Z', creator: 'human' },
      resolved: false,
    },
  ],
  stages: { script: 'active', cards: 'locked' },
  promptTemplate: '模板',
}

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
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-row-edit-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(dirname(episodeFileOf(dir)), { recursive: true })
  await writeFile(episodeFileOf(dir), JSON.stringify(EPISODE, null, 2), 'utf8')
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dir } }] })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  return { dir, api }
}

async function call(api, method, url, body) {
  const res = fakeRes()
  await api(fakeReq(method, url, body), res)
  return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
}

test('row-edit voice：行字段原地改写，编号/顺序/其余行/批注全不动，回执带全量 episode 与 note', async t => {
  const { dir, api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/script/row-edit', {
    no: 'R02', field: 'voice', text: '改后的口播', rev: EPISODE.rev,
  })
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.no, 'R02')
  assert.equal(body.field, 'voice')
  assert.match(body.note, /不回写逐字稿源 md/, '工作态口径随回执明示（B12 同款）')
  assert.equal(body.episode.script.rows[1].voice, '改后的口播', '回执带全量 episode（client 即时并屏）')

  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.deepEqual(onDisk.script.rows.map(row => row.no), ['R01', 'R02', 'R03'], '句号编号不动（无 remap）')
  assert.equal(onDisk.script.rows[1].voice, '改后的口播')
  assert.equal(onDisk.script.rows[1].visual, 'p2', '同行其它字段不动')
  assert.deepEqual(onDisk.script.rows.map(row => row.section), ['冷开场', '冷开场', '论点'], '分节不动')
  assert.equal(onDisk.script.rows[0].voice, 'v1', '其余行不动')
  assert.equal(onDisk.rev, EPISODE.rev + 1, 'rev 随写递增')
  assert.equal(onDisk.script.mdPath, '逐字稿.md', '源 md 记录不动（不回写）')
  assert.deepEqual(onDisk.annotations, EPISODE.annotations, '批注原样保留（voice 编辑不动批注句号锚）')
})

test('row-edit visual：第二列画面字段直改落盘', async t => {
  const { dir, api } = await setup(t)
  const { status } = await call(api, 'POST', '/deepboard-dev/api/script/row-edit', {
    no: 'R01', field: 'visual', text: '特写产品开盖', rev: EPISODE.rev,
  })
  assert.equal(status, 200)
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.script.rows[0].visual, '特写产品开盖')
  assert.equal(onDisk.script.rows[0].voice, 'v1', '口播不受影响')
})

test('row-edit design：已有卡更新记 human 来源+版本递增，阶段/批注/画布口径全不动', async t => {
  const { dir, api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/script/row-edit', {
    no: 'R02', field: 'design', text: '用户手改的分镜设计', rev: EPISODE.rev,
  })
  assert.equal(status, 200)
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  const card = onDisk.cards.R02
  assert.equal(card.design, '用户手改的分镜设计')
  assert.equal(card.source, 'human', '用户编辑不写 AI 来源')
  assert.equal(card.rev, 2, '脚本卡版本递增（studio_write_card 同款形状）')
  assert.notEqual(card.updatedAt, '2026-11-30T00:00:00.000Z', 'updatedAt 刷新')
  assert.deepEqual(onDisk.stages, EPISODE.stages, '不推进阶段（用户编辑不越权动 stages）')
  assert.deepEqual(onDisk.script.rows.map(row => row.no), ['R01', 'R02', 'R03'], '编号不动')
  assert.deepEqual(onDisk.annotations, EPISODE.annotations, 'B15 设计引文批注落库不拦：原样保留（失配走显示侧降级）')
  assert.equal(body.episode.cards.R02.design, '用户手改的分镜设计')
})

test('row-edit design：缺卡=首版新建（rev=1、human 来源），阶段视图「—」占位编辑后即有卡', async t => {
  const { dir, api } = await setup(t)
  const { status } = await call(api, 'POST', '/deepboard-dev/api/script/row-edit', {
    no: 'R01', field: 'design', text: '首版设计', rev: EPISODE.rev,
  })
  assert.equal(status, 200)
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.deepEqual(onDisk.cards.R01, {
    rev: 1,
    design: '首版设计',
    source: 'human',
    updatedAt: onDisk.cards.R01.updatedAt,
  })
  assert.equal(onDisk.cards.R02.source, 'ai', '其它卡不动')
})

test('row-edit 空串清空合法（validateEpisode 口径：字段必须文本，空串是合法值）', async t => {
  const { dir, api } = await setup(t)
  const { status } = await call(api, 'POST', '/deepboard-dev/api/script/row-edit', {
    no: 'R02', field: 'visual', text: '', rev: EPISODE.rev,
  })
  assert.equal(status, 200)
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.script.rows[1].visual, '')
})

test('row-edit 乐观 rev 冲突：409 带最新 episode/rev（client 直接对齐重试）', async t => {
  const { dir, api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/script/row-edit', {
    no: 'R02', field: 'voice', text: '过期提交', rev: 1,
  })
  assert.equal(status, 409)
  assert.match(body.error, /版本冲突/)
  assert.equal(body.rev, EPISODE.rev, '回执带盘上最新 rev')
  assert.equal(body.episode.rev, EPISODE.rev, '回执带最新 episode')
  assert.equal(body.episode.script.rows[1].voice, 'v2', 'episode 内容是盘上现态')
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.rev, EPISODE.rev, '冲突提交不落盘')
})

test('row-edit 参数错误族 400：缺 no / 未知编号 / 非法 field / text 非文本 / 缺 rev', async t => {
  const { api } = await setup(t)
  const noNo = await call(api, 'POST', '/deepboard-dev/api/script/row-edit', { field: 'voice', text: 'x', rev: 5 })
  assert.equal(noNo.status, 400)
  assert.match(noNo.body.error, /缺少 no/)

  const unknown = await call(api, 'POST', '/deepboard-dev/api/script/row-edit', { no: 'R09', field: 'voice', text: 'x', rev: 5 })
  assert.equal(unknown.status, 400)
  assert.match(unknown.body.error, /镜头编号不存在：R09/)

  const badField = await call(api, 'POST', '/deepboard-dev/api/script/row-edit', { no: 'R02', field: 'storyboard', text: 'x', rev: 5 })
  assert.equal(badField.status, 400)
  assert.match(badField.body.error, /field 必须是 voice\/visual\/design/)

  const badText = await call(api, 'POST', '/deepboard-dev/api/script/row-edit', { no: 'R02', field: 'voice', text: 42, rev: 5 })
  assert.equal(badText.status, 400)
  assert.match(badText.body.error, /text 必须是文本/)

  const noRev = await call(api, 'POST', '/deepboard-dev/api/script/row-edit', { no: 'R02', field: 'voice', text: 'x' })
  assert.equal(noRev.status, 400)
  assert.match(noRev.body.error, /rev 缺少/)
})
