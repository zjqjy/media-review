import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { canvasFileOf, episodeFileOf } from '../lib/episode.js'
import { voiceHashOf } from '../lib/script_md.js'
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

async function setup(t, { withSession = true } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-api-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, '逐字稿.md'), MD, 'utf8')
  const sessions = withSession ? [{ id: 's1', header: { cwd: dir } }] : []
  const { registered, ctx } = fakeCtx({ sessions })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  return { dir, api }
}

async function call(api, method, url, body) {
  const res = fakeRes()
  await api(fakeReq(method, url, body), res)
  return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
}

test('episode 未初始化 → 404 + bootstrap 用法说明', async t => {
  const { api } = await setup(t)
  const { status, body } = await call(api, 'GET', '/deepboard-dev/api/episode')
  assert.equal(status, 404)
  assert.equal(body.error, '未初始化：先在会话里让我跑 studio 初始化')
  assert.match(body.usage, /bootstrap\?md=/)
})

test('bootstrap → episode → annotations 乐观 rev → canvas 全链路', async t => {
  const { api, dir } = await setup(t)
  const bootstrapUrl = `/deepboard-dev/api/bootstrap?md=${encodeURIComponent('逐字稿.md')}`
  const boot = await call(api, 'GET', bootstrapUrl)
  assert.equal(boot.status, 200)
  assert.equal(boot.body.ok, true)
  assert.equal(boot.body.episode.rev, 1)
  assert.deepEqual(boot.body.episode.script.rows.map(row => row.no), ['R01'])

  const again = await call(api, 'GET', bootstrapUrl)
  assert.equal(again.status, 409)
  assert.match(again.body.error, /已初始化/)

  const missingParam = await call(api, 'GET', '/deepboard-dev/api/bootstrap')
  assert.equal(missingParam.status, 400)
  assert.match(missingParam.body.error, /缺少 md 参数/)

  const episode = await call(api, 'GET', '/deepboard-dev/api/episode')
  assert.equal(episode.status, 200)
  assert.equal(episode.body.rev, 1)

  const annotation = {
    id: 'a1',
    target: { artifactId: '', selector: { start: 1, exact: '你好', prefix: '', suffix: '' } },
    body: { type: '评', value: '开场慢半拍', created: '2026-11-28T00:00:00.000Z', creator: 'human' },
    resolved: false,
  }
  const written = await call(api, 'PUT', '/deepboard-dev/api/annotations', { rev: 1, annotations: [annotation] })
  assert.equal(written.status, 200)
  assert.equal(written.body.rev, 2)
  assert.deepEqual(written.body.annotations, [annotation])

  const stale = await call(api, 'PUT', '/deepboard-dev/api/annotations', { rev: 1, annotations: [] })
  assert.equal(stale.status, 409)
  assert.match(stale.body.error, /版本冲突/)

  const invalid = await call(api, 'PUT', '/deepboard-dev/api/annotations', { rev: 2, annotations: [{ id: 'a2', body: { type: 'wat' }, resolved: false }] })
  assert.equal(invalid.status, 400)
  assert.match(invalid.body.error, /annotations\[0\]\.body\.type/)

  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.rev, 2)
  assert.equal(onDisk.annotations.length, 1)

  const canvasPut = await call(api, 'PUT', '/deepboard-dev/api/canvas', { camera: { x: 40, y: -10, zoom: 1.5 }, positions: { 'R01#voice': { x: 1, y: 2 } } })
  assert.equal(canvasPut.status, 200)
  assert.deepEqual(canvasPut.body, { ok: true })
  const canvasOnDisk = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.deepEqual(canvasOnDisk.camera, { x: 40, y: -10, zoom: 1.5 })
  assert.deepEqual(canvasOnDisk.nodes, {})
  assert.deepEqual(canvasOnDisk.positions['R01#voice'], { x: 1, y: 2 })

  const badCanvas = await call(api, 'PUT', '/deepboard-dev/api/canvas', { camera: { x: 0, y: 0, zoom: '大' } })
  assert.equal(badCanvas.status, 400)
  assert.match(badCanvas.body.error, /camera\.zoom/)

  const unknown = await call(api, 'GET', '/deepboard-dev/api/unknown')
  assert.equal(unknown.status, 404)
  assert.match(unknown.body.error, /接口不存在/)
})

test('last-source：POST 登记 → GET 读回最近发起元素（S11/M2 挂回「原 AI」兜底链路）', async t => {
  const { api } = await setup(t)
  const empty = await call(api, 'GET', '/deepboard-dev/api/last-source')
  assert.equal(empty.status, 200)
  assert.deepEqual(empty.body, { ok: true, nodeId: '', at: null })

  const post = await call(api, 'POST', '/deepboard-dev/api/last-source', { sessionId: 's1', nodeId: 'ai1' })
  assert.equal(post.status, 200)
  assert.deepEqual(post.body, { ok: true })

  const latest = await call(api, 'GET', '/deepboard-dev/api/last-source')
  assert.equal(latest.status, 200)
  assert.equal(latest.body.ok, true)
  assert.equal(latest.body.nodeId, 'ai1')
  assert.equal(typeof latest.body.at, 'number')

  const missing = await call(api, 'POST', '/deepboard-dev/api/last-source', { sessionId: 's1' })
  assert.equal(missing.status, 400)
})

test('annotations CRUD：GET/POST/DELETE + host 补锚定 + 409 rev 冲突', async t => {
  const { api } = await setup(t)
  await call(api, 'GET', `/deepboard-dev/api/bootstrap?md=${encodeURIComponent('逐字稿.md')}`)

  const initial = await call(api, 'GET', '/deepboard-dev/api/annotations')
  assert.equal(initial.status, 200)
  assert.deepEqual(initial.body, { ok: true, rev: 1, annotations: [] })

  // 增：client 只给句号，host 按句块补 exact/prefix/suffix；created/id/creator 缺省兜底
  const created = await call(api, 'POST', '/deepboard-dev/api/annotations', {
    rev: 1,
    annotation: {
      target: { artifactId: '', selector: { start: 1, exact: '', prefix: '', suffix: '' } },
      body: { type: '评', value: '开场慢半拍' },
      resolved: false,
    },
  })
  assert.equal(created.status, 200)
  assert.equal(created.body.ok, true)
  assert.equal(created.body.rev, 2)
  const [anno] = created.body.annotations
  assert.match(anno.id, /^a/)
  assert.match(anno.body.created, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(anno.body.creator, 'human')
  assert.equal(anno.body.type, '评')
  assert.equal(anno.body.value, '开场慢半拍')
  assert.equal(anno.target.artifactId, '')
  assert.equal(anno.target.selector.start, 1)
  assert.equal(anno.target.selector.exact, voiceHashOf('你好'))
  assert.equal(anno.target.selector.prefix, '')
  assert.equal(anno.target.selector.suffix, '')

  // 409：乐观 rev 不匹配
  const stale = await call(api, 'POST', '/deepboard-dev/api/annotations', {
    rev: 1,
    annotation: { target: { artifactId: '', selector: { start: 1 } }, body: { type: '删' } },
  })
  assert.equal(stale.status, 409)
  assert.match(stale.body.error, /版本冲突/)

  // 400：句号越界
  const oob = await call(api, 'POST', '/deepboard-dev/api/annotations', {
    rev: 2,
    annotation: { target: { artifactId: '', selector: { start: 9 } }, body: { type: '删' } },
  })
  assert.equal(oob.status, 400)
  assert.match(oob.body.error, /句号越界/)

  // 删：单条移除；再删同 id 404
  const removed = await call(api, 'DELETE', '/deepboard-dev/api/annotations', { rev: 2, id: anno.id })
  assert.equal(removed.status, 200)
  assert.equal(removed.body.rev, 3)
  assert.deepEqual(removed.body.annotations, [])
  const missing = await call(api, 'DELETE', '/deepboard-dev/api/annotations', { rev: 3, id: anno.id })
  assert.equal(missing.status, 404)
  assert.match(missing.body.error, /批注不存在/)
})

test('annotations POST：target.artifactId 不存在 → 400', async t => {
  const { api } = await setup(t)
  await call(api, 'GET', `/deepboard-dev/api/bootstrap?md=${encodeURIComponent('逐字稿.md')}`)
  const bad = await call(api, 'POST', '/deepboard-dev/api/annotations', {
    rev: 1,
    annotation: { target: { artifactId: 'nope', selector: { start: 1 } }, body: { type: '评' } },
  })
  assert.equal(bad.status, 404)
  assert.match(bad.body.error, /产物不存在/)
})

const ARTIFACT_MD = [
  '## 冷开场',
  '',
  '| 时间轴 | 口播 | 画面 | 分镜 |',
  '| --- | --- | --- | --- |',
  '| 00:00-00:05 | 改后口播 | 字幕卡 | 推近logo |',
].join('\n')

test('script-blocks：本期逐字稿缺省与产物稿两种来源 + 未知产物 404', async t => {
  const { api, dir } = await setup(t)
  await call(api, 'GET', `/deepboard-dev/api/bootstrap?md=${encodeURIComponent('逐字稿.md')}`)

  // 缺省来源：episode.script.rows（分镜列=脚本卡 design，暂无卡 → 空串）
  const script = await call(api, 'GET', '/deepboard-dev/api/script-blocks')
  assert.equal(script.status, 200)
  assert.equal(script.body.ok, true)
  assert.equal(script.body.artifactId, '')
  assert.equal(script.body.total, 1)
  assert.equal(script.body.blocks[0].start, 1)
  assert.equal(script.body.blocks[0].rxx, 'R01')
  assert.equal(script.body.blocks[0].voice, '你好')
  assert.equal(script.body.blocks[0].visual, '字幕卡')
  assert.equal(script.body.blocks[0].storyboard, '')
  assert.equal(script.body.blocks[0].exact, voiceHashOf('你好'))

  // 产物稿来源：直接落盘 artifacts 条目 + md 文件（含第四列分镜）
  const episode = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  episode.artifacts = [{
    id: 'v1', kind: 'transcript', title: '改稿', rel: '02_AI产出/t1/v1.md', turn: 't1',
    origin: { nodeId: '', session: '' }, createdAt: '2026-11-28T00:00:00.000Z',
  }]
  episode.rev += 1
  await mkdir(join(dir, '02_AI产出', 't1'), { recursive: true })
  await writeFile(join(dir, '02_AI产出', 't1', 'v1.md'), ARTIFACT_MD, 'utf8')
  await writeFile(episodeFileOf(dir), JSON.stringify(episode, null, 2), 'utf8')

  const artifact = await call(api, 'GET', `/deepboard-dev/api/script-blocks?artifact=${encodeURIComponent('v1')}`)
  assert.equal(artifact.status, 200)
  assert.equal(artifact.body.artifactId, 'v1')
  assert.equal(artifact.body.title, '改稿')
  assert.equal(artifact.body.total, 1)
  assert.equal(artifact.body.blocks[0].voice, '改后口播')
  assert.equal(artifact.body.blocks[0].storyboard, '推近logo')

  const unknown = await call(api, 'GET', '/deepboard-dev/api/script-blocks?artifact=nope')
  assert.equal(unknown.status, 404)
  assert.match(unknown.body.error, /产物不存在/)
})

test('旧扁平批注经读取端点原位迁移为 W3C 形状', async t => {
  const { api, dir } = await setup(t)
  await call(api, 'GET', `/deepboard-dev/api/bootstrap?md=${encodeURIComponent('逐字稿.md')}`)
  const episode = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  episode.annotations = [{ id: 'a1', rxx: 'R01', kind: 'comment', quote: '你好', text: '开场慢半拍', resolved: false, createdAt: '2026-11-28T00:00:00.000Z' }]
  await writeFile(episodeFileOf(dir), JSON.stringify(episode, null, 2), 'utf8')

  const got = await call(api, 'GET', '/deepboard-dev/api/annotations')
  assert.equal(got.status, 200)
  assert.equal(got.body.annotations[0].id, 'a1')
  assert.equal(got.body.annotations[0].target.artifactId, '')
  assert.equal(got.body.annotations[0].target.selector.start, 1)
  assert.equal(got.body.annotations[0].target.selector.exact, '你好')
  assert.equal(got.body.annotations[0].body.type, '评')
  assert.equal(got.body.annotations[0].body.value, '开场慢半拍')
  assert.equal(got.body.annotations[0].body.creator, 'legacy')
  assert.equal(got.body.annotations[0].resolved, false)
})

test('取不到 cwd → 503 中文错误', async t => {
  const saved = process.env.DSH_STUDIO_CWD
  delete process.env.DSH_STUDIO_CWD
  try {
    const { api } = await setup(t, { withSession: false })
    const { status, body } = await call(api, 'GET', '/deepboard-dev/api/episode')
    assert.equal(status, 503)
    assert.match(body.error, /cwd/)
  } finally {
    if (saved === undefined) delete process.env.DSH_STUDIO_CWD
    else process.env.DSH_STUDIO_CWD = saved
  }
})

test('DSH_STUDIO_CWD 兜底生效', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-env-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const saved = process.env.DSH_STUDIO_CWD
  process.env.DSH_STUDIO_CWD = dir
  try {
    const { api } = await setup(t, { withSession: false })
    const { status, body } = await call(api, 'GET', '/deepboard-dev/api/episode')
    assert.equal(status, 404)
    assert.match(body.error, /未初始化/)
  } finally {
    if (saved === undefined) delete process.env.DSH_STUDIO_CWD
    else process.env.DSH_STUDIO_CWD = saved
  }
})

// ── S11/M3 右键菜单 host 端点：diff-artifacts / open-path / rollback-artifact ──

// 两个 text 产物（v2 派生自 v1）+ 各自文件落盘的公共夹具
async function setupArtifacts(t) {
  const { api, dir } = await setup(t)
  await call(api, 'GET', `/deepboard-dev/api/bootstrap?md=${encodeURIComponent('逐字稿.md')}`)
  const episode = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  episode.artifacts = [
    { id: 'v1', kind: 'text', title: '第一版', rel: '02_AI产出/t1/v1.md', turn: 't1', origin: { nodeId: 'ai1', session: '' }, createdAt: '2026-11-29T00:00:00.000Z' },
    { id: 'v2', kind: 'text', title: '第二版', rel: '02_AI产出/t2/v2.md', turn: 't2', derivedFrom: 'v1', origin: { nodeId: 'ai1', session: '' }, createdAt: '2026-11-29T00:01:00.000Z' },
  ]
  episode.rev += 1
  await mkdir(join(dir, '02_AI产出', 't1'), { recursive: true })
  await mkdir(join(dir, '02_AI产出', 't2'), { recursive: true })
  await writeFile(join(dir, '02_AI产出', 't1', 'v1.md'), '第一行\n第二行\n', 'utf8')
  await writeFile(join(dir, '02_AI产出', 't2', 'v2.md'), '第一行\n改掉第二行\n新增第三行\n', 'utf8')
  await writeFile(episodeFileOf(dir), JSON.stringify(episode, null, 2), 'utf8')
  return { api, dir }
}

test('diff-artifacts：两产物行级 diff（del/add 行块）+ 未知产物 404', async t => {
  const { api } = await setupArtifacts(t)
  const diff = await call(api, 'GET', '/deepboard-dev/api/diff-artifacts?base=v1&target=v2')
  assert.equal(diff.status, 200)
  assert.equal(diff.body.ok, true)
  assert.equal(diff.body.base.id, 'v1')
  assert.equal(diff.body.target.rel, '02_AI产出/t2/v2.md')
  const dels = diff.body.rows.filter(row => row.type === 'del').map(row => row.text)
  const adds = diff.body.rows.filter(row => row.type === 'add').map(row => row.text)
  assert.deepEqual(dels, ['第二行'])
  assert.deepEqual(adds, ['改掉第二行', '新增第三行'])

  const unknown = await call(api, 'GET', '/deepboard-dev/api/diff-artifacts?base=nope&target=v2')
  assert.equal(unknown.status, 404)
  assert.match(unknown.body.error, /产物不存在/)
})

test('open-path：缺参 400、未登记路径 403（登记校验围栏）', async t => {
  const { api, dir } = await setup(t)
  await call(api, 'GET', `/deepboard-dev/api/bootstrap?md=${encodeURIComponent('逐字稿.md')}`)
  const missing = await call(api, 'POST', '/deepboard-dev/api/open-path', { cwd: dir })
  assert.equal(missing.status, 400)
  assert.match(missing.body.error, /缺少 path/)

  const outside = join(tmpdir(), `dsh-unregistered-${Date.now()}.txt`)
  const forbidden = await call(api, 'POST', '/deepboard-dev/api/open-path', { cwd: dir, path: outside })
  assert.equal(forbidden.status, 403)
  assert.match(forbidden.body.error, /未登记/)
})

test('open-path：登记过的产物路径放行（P24 降级后 node 环境走 explorer /select，200）', async t => {
  const { api, dir } = await setupArtifacts(t)
  const abs = join(dir, '02_AI产出', 't2', 'v2.md')
  const allowed = await call(api, 'POST', '/deepboard-dev/api/open-path', { cwd: dir, path: abs })
  // 登记校验已过（未 403）；node --test 无 electron shell → P24 降级 explorer /select（spawn 脱钩不阻塞）→ 200
  assert.equal(allowed.status, 200)
  assert.equal(allowed.body.ok, true)
})

test('rollback-artifact：以上一版内容追加回滚副本（append-only）+ 首版 400 + 未知 404', async t => {
  const { api, dir } = await setupArtifacts(t)
  // 画布放一张 v2 产物卡，供回滚产物落位其正下方
  const canvasFile = canvasFileOf(dir)
  const canvas = JSON.parse(await readFile(canvasFile, 'utf8'))
  canvas.nodes.n2 = { kind: 'artifact', art: 'text', title: '第二版', rel: '02_AI产出/t2/v2.md', x: 100, y: 100 }
  await writeFile(canvasFile, JSON.stringify(canvas, null, 2), 'utf8')

  const rollback = await call(api, 'POST', '/deepboard-dev/api/rollback-artifact', { cwd: dir, artifactId: 'v2' })
  assert.equal(rollback.status, 200)
  assert.equal(rollback.body.ok, true)
  assert.equal(rollback.body.artifact.derivedFrom, 'v2', '谱系保持线性：回滚副本续在被回滚卡之后')
  assert.match(rollback.body.artifact.title, /（回滚）$/)

  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.artifacts.length, 3, 'append-only：旧版本条目不删')
  const rb = onDisk.artifacts.find(item => item.id === rollback.body.artifact.id)
  assert.equal(typeof rb.rel, 'string')
  assert.equal(await readFile(join(dir, rb.rel), 'utf8'), '第一行\n第二行\n', '回滚副本内容=上一版文件')

  const canvasOnDisk = JSON.parse(await readFile(canvasFile, 'utf8'))
  assert.equal(canvasOnDisk.nodes[rollback.body.nodeId]?.rel, rb.rel, '画布自动落一张回滚产物卡')

  const first = await call(api, 'POST', '/deepboard-dev/api/rollback-artifact', { cwd: dir, artifactId: 'v1' })
  assert.equal(first.status, 400)
  assert.match(first.body.error, /没有上一版/)

  const unknown = await call(api, 'POST', '/deepboard-dev/api/rollback-artifact', { cwd: dir, artifactId: 'nope' })
  assert.equal(unknown.status, 404)
})
