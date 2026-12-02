// B15 画面设计引文批注 + B8 last-source 多项目隔离：host 端点直调单测（fakeCtx + 临时项目目录）。
// 设计引文模式：target.rxx 非空 + exact=设计文本片段——host 空白不敏感校验「引文在设计里」后落库；
// 口播句号批注照旧走句块补锚定。B8：两个项目并行登记发起元素互不串（per-cwd 表）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { apply } from '../index.js'
import { episodeFileOf } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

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

async function call(api, method, url, body) {
  const res = fakeRes()
  await api(fakeReq(method, url, body), res)
  return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
}

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-anno-design-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const episode = {
    version: 1,
    rev: 3,
    title: '设计批注一期',
    script: {
      mdPath: '稿.md', sha256: 'a'.repeat(64),
      rows: [
        { no: 'R01', section: '冷开场', voice: '第一句口播', visual: '' },
        { no: 'R02', section: '正片', voice: '第二句口播', visual: '' },
      ],
    },
    cards: { R01: { rev: 1, design: '主体居中偏左，\n三个对象沿对角线分布', source: 'ai', updatedAt: '2026-11-30T00:00:00.000Z' } },
    annotations: [],
    stages: { script: 'done', cards: 'active' },
    promptTemplate: 't',
  }
  await mkdir(dirname(episodeFileOf(dir)), { recursive: true })
  await writeFile(episodeFileOf(dir), JSON.stringify(episode, null, 2), 'utf8')
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dir } }] })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  return { dir, api, ctx }
}

test('B15 设计引文批注：rxx+exact 落库（空白不敏感锚定）', async t => {
  const { dir, api } = await setup(t)
  const { status, body } = await call(api, 'POST', '/deepboard-dev/api/annotations', {
    cwd: dir, rev: 3,
    annotation: {
      id: 'ad1',
      // 划选跨设计文本换行：quote 里换行已压缩为空格，与设计文本空白不敏感对位
      target: { artifactId: '', rxx: 'R01', selector: { start: 1, exact: '， 三个对象沿对角线分布', prefix: '', suffix: '' } },
      body: { type: '评', value: '有点突兀，主体不知道要干什么', created: '2026-12-01T00:00:00.000Z', creator: 'human' },
      resolved: false,
    },
  })
  assert.equal(status, 200, `应落库：${body?.error ?? ''}`)
  const saved = body.annotations.find(item => item.id === 'ad1')
  assert.equal(saved.target.rxx, 'R01', 'target.rxx 随批注保存')
  assert.equal(saved.target.selector.exact, '， 三个对象沿对角线分布', '引文规范化（空白压缩）后保存')
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.annotations.length, 1)
  assert.equal(onDisk.annotations[0].target.rxx, 'R01')
})

test('B15 设计引文批注：引文不在设计里 → 400；无设计 → 400；rxx 不存在 → 400；与 artifactId 互斥 → 400', async t => {
  const { dir, api } = await setup(t)
  const base = annotation => ({ cwd: dir, rev: 3, annotation })
  const miss = await call(api, 'POST', '/deepboard-dev/api/annotations', base({
    target: { artifactId: '', rxx: 'R01', selector: { start: 1, exact: '设计里没有这句话', prefix: '', suffix: '' } },
    body: { type: '评', value: 'x', created: '2026-12-01T00:00:00.000Z', creator: 'human' }, resolved: false,
  }))
  assert.equal(miss.status, 400)
  assert.match(miss.body.error, /引文在设计文本中找不到/)
  const noDesign = await call(api, 'POST', '/deepboard-dev/api/annotations', base({
    target: { artifactId: '', rxx: 'R02', selector: { start: 1, exact: '任何话', prefix: '', suffix: '' } },
    body: { type: '评', value: 'x', created: '2026-12-01T00:00:00.000Z', creator: 'human' }, resolved: false,
  }))
  assert.equal(noDesign.status, 400)
  assert.match(noDesign.body.error, /还没有画面设计/)
  const noRow = await call(api, 'POST', '/deepboard-dev/api/annotations', base({
    target: { artifactId: '', rxx: 'R99', selector: { start: 1, exact: 'x', prefix: '', suffix: '' } },
    body: { type: '评', value: 'x', created: '2026-12-01T00:00:00.000Z', creator: 'human' }, resolved: false,
  }))
  assert.equal(noRow.status, 400)
  assert.match(noRow.body.error, /镜头编号不存在/)
  const both = await call(api, 'POST', '/deepboard-dev/api/annotations', base({
    target: { artifactId: 'a1', rxx: 'R01', selector: { start: 1, exact: '主体居中偏左', prefix: '', suffix: '' } },
    body: { type: '评', value: 'x', created: '2026-12-01T00:00:00.000Z', creator: 'human' }, resolved: false,
  }))
  assert.equal(both.status, 400)
  assert.match(both.body.error, /互斥/)
  const noQuote = await call(api, 'POST', '/deepboard-dev/api/annotations', base({
    target: { artifactId: '', rxx: 'R01', selector: { start: 1, exact: '', prefix: '', suffix: '' } },
    body: { type: '评', value: 'x', created: '2026-12-01T00:00:00.000Z', creator: 'human' }, resolved: false,
  }))
  assert.equal(noQuote.status, 400)
  assert.match(noQuote.body.error, /必须带引文/)
})

test('B8 发起元素登记按 cwd 隔离：两个项目并行登记互不串', async t => {
  const dirA = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-ls-a-'))
  const dirB = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-ls-b-'))
  t.after(() => { rm(dirA, { recursive: true, force: true }); rm(dirB, { recursive: true, force: true }) })
  for (const [dir, title] of [[dirA, 'A 项目'], [dirB, 'B 项目']]) {
    const episode = {
      version: 1, rev: 1, title,
      script: { mdPath: '', sha256: '', rows: [] },
      cards: {}, annotations: [], stages: {}, promptTemplate: 't',
    }
    await mkdir(dirname(episodeFileOf(dir)), { recursive: true })
    await writeFile(episodeFileOf(dir), JSON.stringify(episode), 'utf8')
  }
  const registeredList = []
  const { ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dirA } }] })
  ctx.webServer.register = definition => registeredList.push(definition)
  ctx.inject = (_deps, cb) => cb({ get: () => undefined, effect: fn => fn() })
  apply(ctx)
  const api = registeredList.find(d => d.kind === 'prefix' && d.path === '/deepboard-dev/api').handler
  // 同一 sessionId 在两个项目各登记一次（多工作区并行场景）
  await call(api, 'POST', '/deepboard-dev/api/last-source', { cwd: dirA, sessionId: 'conv-1', nodeId: 'ai-a' })
  await call(api, 'POST', '/deepboard-dev/api/last-source', { cwd: dirB, sessionId: 'conv-1', nodeId: 'ai-b' })
  const gotA = await call(api, 'GET', `/deepboard-dev/api/last-source?cwd=${encodeURIComponent(dirA)}`)
  const gotB = await call(api, 'GET', `/deepboard-dev/api/last-source?cwd=${encodeURIComponent(dirB)}`)
  assert.equal(gotA.body.nodeId, 'ai-a', 'A 项目最近发起元素不受 B 项目登记影响')
  assert.equal(gotB.body.nodeId, 'ai-b', 'B 项目最近发起元素不受 A 项目登记影响')
})
