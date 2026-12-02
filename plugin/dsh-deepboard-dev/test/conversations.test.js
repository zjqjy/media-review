import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { episodeFileOf, validateEpisode } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

const MD = [
  '## 冷开场',
  '',
  '| 时间轴 | 口播 | 画面 |',
  '| --- | --- | --- |',
  '| 00:00-00:05 | 你好 | 字幕卡 |',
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
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-conv-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, '逐字稿.md'), MD, 'utf8')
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

test('validateEpisode：conversations 可选与条目中文校验', () => {
  const base = {
    version: 1,
    rev: 1,
    title: '一期',
    script: { mdPath: '', sha256: '', rows: [] },
    cards: {},
    annotations: [],
    stages: {},
    promptTemplate: 't',
  }
  assert.deepEqual(validateEpisode(base), [])
  assert.deepEqual(validateEpisode({ ...base, conversations: null }), [])
  assert.deepEqual(validateEpisode({
    ...base,
    conversations: [{ id: 'conv1', sessionId: 'sess-1', title: '画面设计', role: '画面设计', createdAt: 't1', lastActiveAt: 't2' }],
  }), [])
  const bad = validateEpisode({
    ...base,
    conversations: [{ id: '  ', sessionId: '', title: 3, role: null, createdAt: 1, lastActiveAt: false }, 'x'],
  }).join('\n')
  assert.ok(bad.includes('conversations[0].id'), bad)
  assert.ok(bad.includes('conversations[0].sessionId'), bad)
  assert.ok(bad.includes('conversations[0].title'), bad)
  assert.ok(bad.includes('conversations[0].role'), bad)
  assert.ok(bad.includes('conversations[0].createdAt'), bad)
  assert.ok(bad.includes('conversations[0].lastActiveAt'), bad)
  assert.ok(bad.includes('conversations[1]'), bad)
  assert.ok(validateEpisode({ ...base, conversations: 'x' }).join('\n').includes('conversations 必须是数组'))
  assert.deepEqual(validateEpisode({
    ...base,
    conversations: [{ id: 'c1', sessionId: 's1', title: 't', role: 'r', skill: 'media:cover', createdAt: 'a', lastActiveAt: 'b' }],
  }), [])
  assert.ok(validateEpisode({
    ...base,
    conversations: [{ id: 'c1', sessionId: 's1', title: 't', role: 'r', skill: 3, createdAt: 'a', lastActiveAt: 'b' }],
  }).join('\n').includes('conversations[0].skill'))
})

test('POST conversations：新增条目 rev+1 且 GET episode 带出', async t => {
  const { dir, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir, mdPath: '逐字稿.md' })
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/conversations', {
    cwd: dir,
    conversation: { id: 'conv1', sessionId: 'sess-1', title: '画面设计 · 主线', role: '画面设计' },
  })
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.episodeRev, 2)
  assert.equal(body.conversations.length, 1)
  assert.equal(body.conversations[0].id, 'conv1')
  assert.equal(body.conversations[0].sessionId, 'sess-1')
  assert.match(body.conversations[0].createdAt, /^\d{4}-\d{2}-\d{2}T/)
  const got = await call(api, 'GET', `/deepboard-dev/api/episode?cwd=${encodeURIComponent(dir)}`)
  assert.equal(got.body.conversations.length, 1)
})

test('POST conversations：同 id upsert 更新且 createdAt 保留', async t => {
  const { dir, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir, mdPath: '逐字稿.md' })
  const first = await call(api, 'POST', '/deepboard-dev/api/conversations', {
    cwd: dir,
    conversation: { id: 'conv1', sessionId: 'sess-1', title: '旧标题', role: '画面设计' },
  })
  const created = first.body.conversations[0].createdAt
  const again = await call(api, 'POST', '/deepboard-dev/api/conversations', {
    cwd: dir,
    conversation: { id: 'conv1', sessionId: 'sess-9', title: '新标题', role: '审阅' },
  })
  assert.equal(again.status, 200)
  assert.equal(again.body.conversations.length, 1)
  assert.equal(again.body.conversations[0].sessionId, 'sess-9')
  assert.equal(again.body.conversations[0].title, '新标题')
  assert.equal(again.body.conversations[0].role, '审阅')
  assert.equal(again.body.conversations[0].createdAt, created)
  assert.equal(again.body.episodeRev, 3)
})

test('POST conversations：touch 只刷 lastActiveAt；未知 id 中文报错', async t => {
  const { dir, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir, mdPath: '逐字稿.md' })
  await call(api, 'POST', '/deepboard-dev/api/conversations', {
    cwd: dir,
    conversation: { id: 'conv1', sessionId: 'sess-1', title: 't', role: '画面设计' },
  })
  const before = JSON.parse(await readFile(episodeFileOf(dir), 'utf8')).conversations[0].lastActiveAt
  const touched = await call(api, 'POST', '/deepboard-dev/api/conversations', { cwd: dir, touch: { id: 'conv1' } })
  assert.equal(touched.status, 200)
  assert.equal(touched.body.episodeRev, 3)
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.notEqual(onDisk.conversations[0].lastActiveAt, before)
  assert.equal(onDisk.conversations[0].sessionId, 'sess-1')
  const unknown = await call(api, 'POST', '/deepboard-dev/api/conversations', { cwd: dir, touch: { id: 'conv-x' } })
  assert.equal(unknown.status, 400)
  assert.match(unknown.body.error, /touch 的会话不存在/)
})

test('POST conversations：skill 随 upsert 往返', async t => {
  const { dir, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir, mdPath: '逐字稿.md' })
  const bind = await call(api, 'POST', '/deepboard-dev/api/conversations', {
    cwd: dir,
    conversation: { id: 'conv1', sessionId: 'sess-1', title: 't', role: '画面设计', skill: 'media:cover' },
  })
  assert.equal(bind.status, 200)
  assert.equal(bind.body.conversations[0].skill, 'media:cover')
  const retouched = await call(api, 'POST', '/deepboard-dev/api/conversations', { cwd: dir, touch: { id: 'conv1' } })
  assert.equal(retouched.body.conversations[0].skill, 'media:cover', 'touch 不清空 skill')
  const changed = await call(api, 'POST', '/deepboard-dev/api/conversations', {
    cwd: dir,
    conversation: { id: 'conv1', sessionId: 'sess-1', title: 't', role: '画面设计', skill: '' },
  })
  assert.equal(changed.status, 200)
  assert.equal(changed.body.conversations[0].skill, '')
  const got = await call(api, 'GET', `/deepboard-dev/api/episode?cwd=${encodeURIComponent(dir)}`)
  assert.equal(got.body.conversations[0].skill, '')
})

test('GET skills：内置技能注册表', async t => {
  const { api } = await setup(t)
  const { status, body } = await call(api, 'GET', '/deepboard-dev/api/skills')
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  const ids = body.skills.map(item => item.id)
  assert.deepEqual(ids, [
    'media:aigen', 'media:cards', 'media:motion', 'media:cut',
    'media:cover', 'media:publish', 'media:blog', 'media:review',
  ])
  for (const item of body.skills) {
    assert.ok(item.label.length > 0)
    assert.ok(item.hint.length > 0)
  }
})

test('POST conversations：缺参中文报错', async t => {
  const { dir, api } = await setup(t)
  await call(api, 'POST', '/deepboard-dev/api/bootstrap', { cwd: dir, mdPath: '逐字稿.md' })
  const noId = await call(api, 'POST', '/deepboard-dev/api/conversations', { cwd: dir, conversation: { sessionId: 's' } })
  assert.equal(noId.status, 400)
  assert.match(noId.body.error, /缺少 id/)
  const noSession = await call(api, 'POST', '/deepboard-dev/api/conversations', { cwd: dir, conversation: { id: 'c1' } })
  assert.equal(noSession.status, 400)
  assert.match(noSession.body.error, /缺少 sessionId/)
  const noTouchId = await call(api, 'POST', '/deepboard-dev/api/conversations', { cwd: dir, touch: {} })
  assert.equal(noTouchId.status, 400)
  assert.match(noTouchId.body.error, /touch 需要会话 id/)
})
