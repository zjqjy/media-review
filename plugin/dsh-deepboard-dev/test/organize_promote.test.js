import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { apply } from '../index.js'
import { canvasFileOf, episodeFileOf } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

const EPISODE = {
  version: 1,
  rev: 1,
  title: '整理晋升测试',
  script: { mdPath: '', sha256: '', rows: [] },
  cards: {},
  annotations: [],
  conversations: [],
  stages: { cards: 'active' },
  promptTemplate: 't',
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

// 先造目录再接插件（nodes 里要引用项目内绝对路径，两段式方便造夹具）
async function setupProject(t, dir, { nodes = {}, artifacts = [] } = {}) {
  await mkdir(dirname(episodeFileOf(dir)), { recursive: true })
  const episode = { ...EPISODE, artifacts }
  await writeFile(episodeFileOf(dir), JSON.stringify(episode, null, 2), 'utf8')
  await writeFile(canvasFileOf(dir), JSON.stringify({
    nodes, edges: [], positions: {}, camera: { x: 0, y: 0, zoom: 1 },
  }), 'utf8')
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dir } }] })
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  return { api }
}

async function makeProject(t, prefix, prep = {}) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { api } = await setupProject(t, dir, prep)
  return { dir, api }
}

async function call(api, method, url, body) {
  const res = fakeRes()
  await api(fakeReq(method, url, body), res)
  return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
}

// ── S13-T3 整理端点：登记感知 moveFile + 登记跟随 ──

test('organize-asset：移动素材 + 画布素材节点登记一体跟随（M2 断链课）', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-org1-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const srcDir = join(dir, '01_素材', '未分类')
  await mkdir(srcDir, { recursive: true })
  const src = join(srcDir, 'voice1.mp3')
  await writeFile(src, 'ID3', 'utf8')
  const { api } = await setupProject(t, dir, { nodes: { a1: { kind: 'asset', path: src, x: 0, y: 0 } } })

  const res = await call(api, 'POST', '/deepboard-dev/api/organize-asset', { cwd: dir, from: src, to: '01_素材/口播' })
  assert.equal(res.status, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.category, '口播')
  assert.equal(res.body.rel, '01_素材/口播/voice1.mp3')
  await assert.rejects(stat(src), error => error?.code === 'ENOENT', '旧位置文件已挪走（moveFile 非 copyFile）')
  const moved = await stat(res.body.abs)
  assert.equal(moved.isFile(), true)
  assert.equal(await readFile(res.body.abs, 'utf8'), 'ID3', '内容随文件走')
  assert.deepEqual(res.body.nodes, ['a1'], '返回被跟随登记的节点清单')
  const canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.equal(canvas.nodes.a1.path, res.body.abs, '素材卡登记跟随新路径（rel/path 一体）')
})

test('organize-asset：未登记素材 403（只整理画布登记过的素材）', async t => {
  const { dir, api } = await makeProject(t, 'dsh-deepboard-dev-org2-')
  await mkdir(join(dir, '01_素材'), { recursive: true })
  const stray = join(dir, '01_素材', '野素材.png')
  await writeFile(stray, 'x', 'utf8')
  const res = await call(api, 'POST', '/deepboard-dev/api/organize-asset', { cwd: dir, from: stray, to: '01_素材/口播' })
  assert.equal(res.status, 403)
  assert.match(res.body.error, /未登记/)
  // 野素材原地不动（校验失败不动文件）
  await stat(stray)
})

test('organize-asset：成品目录/表外整理目标 403（成品层只允许晋升写入）', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-org3-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const src = join(dir, '01_素材', '未分类', 'clip.mp4')
  await mkdir(dirname(src), { recursive: true })
  await writeFile(src, 'FTY', 'utf8')
  const { api } = await setupProject(t, dir, { nodes: { a1: { kind: 'asset', path: src, x: 0, y: 0 } } })

  // 成品目录：文案给「只允许晋升写入」
  for (const to of ['04_成片', '03_草稿', '04_成片/分段_R01']) {
    const res = await call(api, 'POST', '/deepboard-dev/api/organize-asset', { cwd: dir, from: src, to })
    assert.equal(res.status, 403, `${to} 应 403`)
    assert.match(res.body.error, /只允许晋升写入/)
  }
  // 中间层/约定外层：文案给「归类口径」
  for (const to of ['02_AI产出/t1', '05_发布', '01_素材/口播/子']) {
    const res = await call(api, 'POST', '/deepboard-dev/api/organize-asset', { cwd: dir, from: src, to })
    assert.equal(res.status, 403, `${to} 应 403`)
    assert.match(res.body.error, /整理目标只允许/)
  }
  // 被拒后源文件原地不动
  await stat(src)
})

test('organize-asset：目标重名自动加序号 -2（绝不覆盖既有素材）', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-org4-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const src = join(dir, '01_素材', '未分类', 'a.png')
  await mkdir(dirname(src), { recursive: true })
  await writeFile(src, '新素材', 'utf8')
  await mkdir(join(dir, '01_素材', '口播'), { recursive: true })
  await writeFile(join(dir, '01_素材', '口播', 'a.png'), '旧素材', 'utf8')
  const { api } = await setupProject(t, dir, { nodes: { a1: { kind: 'asset', path: src, x: 0, y: 0 } } })

  const res = await call(api, 'POST', '/deepboard-dev/api/organize-asset', { cwd: dir, from: src, to: '01_素材/口播' })
  assert.equal(res.status, 200)
  assert.equal(res.body.rel, '01_素材/口播/a-2.png', '重名自动加序号')
  assert.equal(await readFile(join(dir, '01_素材', '口播', 'a.png'), 'utf8'), '旧素材', '既有文件不被覆盖')
})

// ── S13-T3 晋升端点：copyFile 原件不动 + promotedFrom 登记 ──

test('promote-artifact：缺省 dest 按类型（text→03_草稿）+ 02 原件保留 + promotedFrom 登记', async t => {
  const { dir, api } = await makeProject(t, 'dsh-deepboard-dev-prom1-', {
    artifacts: [{
      id: 'v1', kind: 'text', title: '逐字稿定稿', rel: '02_AI产出/t1/v1.md', turn: 't1',
      origin: { nodeId: '', session: '' }, createdAt: '2026-11-29T00:00:00.000Z',
    }],
  })
  await mkdir(join(dir, '02_AI产出', 't1'), { recursive: true })
  await writeFile(join(dir, '02_AI产出', 't1', 'v1.md'), '# 定稿内容', 'utf8')

  const res = await call(api, 'POST', '/deepboard-dev/api/promote-artifact', { cwd: dir, artifactId: 'v1' })
  assert.equal(res.status, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.artifact.rel, '03_草稿/v1.md', '文本缺省晋升到 03_草稿')
  assert.equal(res.body.artifact.promotedFrom, 'v1')
  assert.equal(await readFile(join(dir, '03_草稿', 'v1.md'), 'utf8'), '# 定稿内容', '成品目录出现晋升副本')
  assert.equal(await readFile(join(dir, '02_AI产出', 't1', 'v1.md'), 'utf8'), '# 定稿内容', '02 原件保留（素材回收 Rxx 匹配不断）')

  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.artifacts.length, 2, 'append-only：原条目不动')
  assert.equal(onDisk.artifacts[0].promotedFrom, undefined, '原条目不带晋升标记')
  const promoted = onDisk.artifacts[1]
  assert.equal(promoted.promotedFrom, 'v1')
  assert.equal(promoted.kind, 'text')
  assert.equal(promoted.turn, 't1')
  assert.equal(promoted.rel, '03_草稿/v1.md')
})

test('promote-artifact：dest 白名单按类型把守（越层 403）', async t => {
  const { dir, api } = await makeProject(t, 'dsh-deepboard-dev-prom2-', {
    artifacts: [
      { id: 'v1', kind: 'text', title: '定稿', rel: '02_AI产出/t1/v1.md', turn: 't1', origin: { nodeId: '', session: '' }, createdAt: 'x' },
      { id: 'clip1', kind: 'video', title: '成片段', rel: '02_AI产出/t2/clip.mp4', turn: 't2', origin: { nodeId: '', session: '' }, createdAt: 'x' },
    ],
  })
  await mkdir(join(dir, '02_AI产出', 't1'), { recursive: true })
  await writeFile(join(dir, '02_AI产出', 't1', 'v1.md'), '# 定稿', 'utf8')
  await mkdir(join(dir, '02_AI产出', 't2'), { recursive: true })
  await writeFile(join(dir, '02_AI产出', 't2', 'clip.mp4'), 'FTY', 'utf8')

  const toVideo = await call(api, 'POST', '/deepboard-dev/api/promote-artifact', { cwd: dir, artifactId: 'v1', dest: '04_成片' })
  assert.equal(toVideo.status, 403)
  assert.match(toVideo.body.error, /白名单/)
  const toDraft = await call(api, 'POST', '/deepboard-dev/api/promote-artifact', { cwd: dir, artifactId: 'clip1', dest: '03_草稿' })
  assert.equal(toDraft.status, 403)
  assert.match(toDraft.body.error, /白名单/)
  const toNowhere = await call(api, 'POST', '/deepboard-dev/api/promote-artifact', { cwd: dir, artifactId: 'v1', dest: '05_发布' })
  assert.equal(toNowhere.status, 403, '白名单外目录一律拒')
  // 被拒产物不落副本、不改登记
  assert.equal(await readFile(join(dir, '02_AI产出', 't1', 'v1.md'), 'utf8'), '# 定稿')
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.artifacts.length, 2)
})

test('promote-artifact：媒体缺省 04_成片；重名自动加序号；未知产物 404', async t => {
  const { dir, api } = await makeProject(t, 'dsh-deepboard-dev-prom3-', {
    artifacts: [{
      id: 'clip1', kind: 'video', title: 'R01 成片段', rel: '02_AI产出/t2/clip.mp4', turn: 't2',
      origin: { nodeId: '', session: '' }, createdAt: 'x',
    }],
  })
  await mkdir(join(dir, '02_AI产出', 't2'), { recursive: true })
  await writeFile(join(dir, '02_AI产出', 't2', 'clip.mp4'), 'FTY', 'utf8')

  const first = await call(api, 'POST', '/deepboard-dev/api/promote-artifact', { cwd: dir, artifactId: 'clip1' })
  assert.equal(first.status, 200)
  assert.equal(first.body.artifact.rel, '04_成片/clip.mp4', '媒体缺省晋升到 04_成片')

  const second = await call(api, 'POST', '/deepboard-dev/api/promote-artifact', { cwd: dir, artifactId: 'clip1' })
  assert.equal(second.status, 200)
  assert.equal(second.body.artifact.rel, '04_成片/clip-2.mp4', '重名自动加序号不覆盖')
  assert.equal(await readFile(join(dir, '04_成片', 'clip.mp4'), 'utf8'), 'FTY', '首份副本不被覆盖')

  const unknown = await call(api, 'POST', '/deepboard-dev/api/promote-artifact', { cwd: dir, artifactId: 'nope' })
  assert.equal(unknown.status, 404)
  assert.match(unknown.body.error, /产物不存在/)
})
