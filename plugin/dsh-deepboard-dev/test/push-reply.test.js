// B1 push-reply 端点单测：最终回复落成文本产物卡——.md 落盘 02_AI产出/<轮次>/、episode 登记
// （origin 带发起卡+会话）、画布节点 + 从发起卡连线；空 text 400、发起卡不在画布不连线。
// handler 直接构造调用（fakeCtx + 真·临时项目目录），不启 HTTP。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { apply } from '../index.js'
import { canvasFileOf, episodeFileOf } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-push-reply-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const episode = {
    version: 1,
    rev: 3,
    title: '测试一期',
    script: { mdPath: '逐字稿.md', sha256: 'a'.repeat(64), rows: [{ no: 'R01', section: '冷开场', voice: '你好呀', visual: '' }] },
    cards: {},
    annotations: [],
    stages: { script: 'done', cards: 'active' },
    promptTemplate: '给 R{no} 做画面设计…',
  }
  await mkdir(dirname(episodeFileOf(dir)), { recursive: true })
  await writeFile(episodeFileOf(dir), JSON.stringify(episode, null, 2), 'utf8')
  await writeFile(canvasFileOf(dir), JSON.stringify({
    nodes: { ai1: { kind: 'ai', instruction: '', x: 100, y: 200 } },
    edges: [], positions: {}, camera: { x: 0, y: 0, zoom: 1 },
  }), 'utf8')
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dir } }] })
  apply(ctx)
  return { dir, registered, ctx }
}

function pickHandler(registered, url) {
  const found = registered.find(d => d.kind === 'prefix' && url.startsWith(d.path))
  assert.ok(found, `应有 prefix 注册承接 ${url}`)
  return found.handler
}

async function callPush(registered, dir, body) {
  const data = Buffer.from(JSON.stringify({ cwd: dir, ...body }), 'utf8')
  const req = {
    headers: { 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() { yield data },
  }
  const res = fakeRes()
  const handler = pickHandler(registered, '/deepboard-dev/api/push-reply')
  await handler({ method: 'POST', url: '/deepboard-dev/api/push-reply', headers: req.headers, ...req }, res)
  return { res, body: JSON.parse(res.body) }
}

test('push-reply：最终回复落盘 + episode 登记 + 画布节点连发起卡', async t => {
  const { dir, registered } = await setup(t)
  const { res, body } = await callPush(registered, dir, { sessionId: 'sess1', nodeId: 'ai1', text: '## 最终回复\n\n改好了，三处都处理。' })
  assert.equal(res.statusCode, 200)
  assert.equal(body.ok, true)
  assert.match(body.rel, /^02_AI产出\/t[^/]+\/r[a-z0-9]+\.md$/)
  assert.equal(await readFile(join(dir, body.rel), 'utf8'), '## 最终回复\n\n改好了，三处都处理。', '全文直写')

  const episode = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  const entry = (episode.artifacts ?? []).find(item => item.id === body.artifactId)
  assert.ok(entry, 'episode.artifacts 应有本条')
  assert.equal(entry.kind, 'text')
  assert.equal(entry.origin.nodeId, 'ai1')
  assert.equal(entry.origin.session, 'sess1')
  assert.match(entry.title, /^AI 回复 · \d{2}:\d{2}$/, '缺省标题带时分')

  const canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  const node = canvas.nodes?.[body.nodeId]
  assert.ok(node, '画布应有产物节点')
  assert.equal(node.kind, 'artifact')
  assert.equal(node.art, 'text')
  assert.equal(node.rel, body.rel)
  assert.ok((canvas.edges ?? []).some(edge => edge.from === 'ai1' && edge.to === body.nodeId), '应从发起卡连线')
})

test('push-reply：text 为空 → 400；发起卡不在画布 → 落卡但不连线', async t => {
  const { dir, registered } = await setup(t)

  const empty = await callPush(registered, dir, { sessionId: 's', nodeId: 'ai9', text: '   ' })
  assert.equal(empty.res.statusCode, 400)
  assert.match(empty.body.error, /text/)

  const ghost = await callPush(registered, dir, { sessionId: 's', nodeId: 'ai9', text: '回复' })
  assert.equal(ghost.res.statusCode, 200)
  assert.equal(ghost.body.ok, true)
  const canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.ok(canvas.nodes?.[ghost.body.nodeId], '发起卡缺失也应落卡')
  assert.equal((canvas.edges ?? []).length, 0, '无有效发起卡则不连线')
})
