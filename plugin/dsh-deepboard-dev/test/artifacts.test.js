import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { apply } from '../index.js'
import { canvasFileOf, episodeFileOf } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

const EPISODE = {
  version: 1,
  rev: 1,
  title: '产物测试',
  script: { mdPath: '', sha256: '', rows: [] },
  cards: {},
  annotations: [],
  conversations: [],
  stages: { cards: 'active' },
  promptTemplate: 't',
}

function fakeReq(method, url, body) {
  const req = { method, url, headers: {} }
  if (body !== undefined) {
    const chunks = [Buffer.from(JSON.stringify(body), 'utf8')]
    req[Symbol.asyncIterator] = () => (async function* () {
      for (const chunk of chunks) yield chunk
    })()
  }
  return req
}

function fakeStreamRes() {
  const res = { statusCode: 0, headers: null, chunks: [], ended: false }
  res.writeHead = (status, headers) => { res.statusCode = status; res.headers = headers }
  res.write = chunk => { res.chunks.push(Buffer.from(chunk)); return true }
  res.end = chunk => { if (chunk !== undefined) res.chunks.push(Buffer.from(chunk)); res.ended = true }
  res.on = () => {}
  res.once = () => {}
  res.emit = () => {}
  return res
}

const waitStream = res => new Promise(resolve => {
  const timer = setInterval(() => {
    if (res.ended) { clearInterval(timer); resolve() }
  }, 10)
})

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-art-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(dirname(episodeFileOf(dir)), { recursive: true })
  await writeFile(episodeFileOf(dir), JSON.stringify(EPISODE, null, 2), 'utf8')
  await writeFile(canvasFileOf(dir), JSON.stringify({
    nodes: { ai1: { kind: 'ai', instruction: '', x: 100, y: 200 } },
    edges: [], positions: {}, camera: { x: 0, y: 0, zoom: 1 },
  }), 'utf8')
  const captured = {}
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: dir } }] })
  ctx.inject = (_deps, cb) => cb({ get: key => (key === 'tools' ? tools : undefined), effect: fn => fn() })
  const tools = { register: definition => { captured[definition.name] = definition } }
  apply(ctx)
  const api = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
  return { dir, captured, api }
}

async function call(api, method, url, body) {
  const res = fakeRes()
  await api(fakeReq(method, url, body), res)
  return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
}

test('studio_write_artifact：媒体复制归档 + text 直写 + 登记只追加', async t => {
  const { dir, captured } = await setup(t)
  const srcPng = join(dir, '01_素材', '图片', 'src.png')
  await mkdir(join(dir, '01_素材', '图片'), { recursive: true })
  await writeFile(srcPng, Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'utf8')

  const value = await captured['studio_write_artifact'].execute({
    cwd: dir,
    sourceNodeId: 'ai1',
    artifacts: [
      { kind: 'image', title: '封面配图', id: 'img1', path: srcPng, mime: 'image/png' },
      { kind: 'text', title: '口播文案', id: 'copy1', text: '# 开场白' },
    ],
  }, { signal: new AbortController().signal })
  assert.equal(value.ok, true)
  assert.equal(value.count, 2)
  assert.match(value.turn, /^t/)

  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.artifacts.length, 2)
  assert.equal(onDisk.artifacts[0].rel, `02_AI产出/${value.turn}/img1.png`)
  assert.equal(onDisk.artifacts[0].turn, value.turn)
  assert.deepEqual(onDisk.artifacts[0].origin, { nodeId: 'ai1', session: '' })
  const copied = await readFile(join(dir, '02_AI产出', value.turn, 'img1.png'))
  assert.equal(copied.length, 4)
  const textFile = await readFile(join(dir, '02_AI产出', value.turn, 'copy1.md'), 'utf8')
  assert.equal(textFile, '# 开场白')

  const canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  const nodeIds = ['ai1:ar:1', 'ai1:ar:2']
  for (const nodeId of nodeIds) {
    assert.ok(canvas.nodes[nodeId], `${nodeId} 应落盘`)
    assert.equal(canvas.nodes[nodeId].kind, 'artifact')
  }
  assert.equal(canvas.nodes['ai1:ar:1'].x, 100 + 360 + 60)
  assert.equal(canvas.nodes['ai1:ar:2'].y - canvas.nodes['ai1:ar:1'].y, 110 + 40)
  const toArtifact = canvas.edges.filter(edge => edge.from === 'ai1' && nodeIds.includes(edge.to))
  assert.equal(toArtifact.length, 2)

  const second = await captured['studio_write_artifact'].execute({
    cwd: dir,
    artifacts: [{ kind: 'text', title: '补充', text: '补充内容' }],
  }, { signal: new AbortController().signal })
  const again = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(again.artifacts.length, 3)
  assert.equal(again.artifacts[0].rel, `02_AI产出/${value.turn}/img1.png`)
  assert.notEqual(second.turn, value.turn)
})

test('studio_write_artifact：非法 id 拒绝（穿越防护）/缺 path/源不存在', async t => {
  const { dir, captured } = await setup(t)
  await assert.rejects(
    captured['studio_write_artifact'].execute({
      cwd: dir,
      artifacts: [{ kind: 'text', title: 'x', id: '../evil', text: 'y' }],
    }, { signal: new AbortController().signal }),
    error => /只允许字母数字/.test(error.message),
  )
  await assert.rejects(
    captured['studio_write_artifact'].execute({
      cwd: dir,
      artifacts: [{ kind: 'image', title: 'x' }],
    }, { signal: new AbortController().signal }),
    error => /需要 path/.test(error.message),
  )
  await assert.rejects(
    captured['studio_write_artifact'].execute({
      cwd: dir,
      artifacts: [{ kind: 'image', title: 'x', path: join(dir, 'no-such.png') }],
    }, { signal: new AbortController().signal }),
    error => /素材源文件不存在/.test(error.message),
  )
})

test('studio_layout_node：摆位/固定标记/节点不存在', async t => {
  const { dir, captured } = await setup(t)
  const value = await captured['studio_layout_node'].execute(
    { cwd: dir, nodeId: 'ai1', x: 300, y: 400, pinned: true },
    { signal: new AbortController().signal },
  )
  assert.deepEqual(value, { ok: true, nodeId: 'ai1', x: 300, y: 400, pinned: true })
  const canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  assert.equal(canvas.nodes.ai1.x, 300)
  assert.equal(canvas.nodes.ai1.pinned, true)
  await assert.rejects(
    captured['studio_layout_node'].execute({ cwd: dir, nodeId: 'ghost', x: 1, y: 2 }, { signal: new AbortController().signal }),
    error => /画布节点不存在/.test(error.message),
  )
})

test('GET /deepboard-dev/api/file：md/png 服务、mime 白名单、穿越拒绝', async t => {
  const { dir, api } = await setup(t)
  const qs = `cwd=${encodeURIComponent(dir)}`
  await writeFile(join(dir, '笔记.md'), '# 内容', 'utf8')
  await writeFile(join(dir, '图.png'), Buffer.from([0x89, 0x50]), 'utf8')
  await writeFile(join(dir, '坏.exe'), 'MZ', 'utf8')
  await writeFile(join(dir, '..', '外面.md'), '外部', 'utf8')

  const mdRes = fakeStreamRes()
  await api(fakeReq('GET', `/deepboard-dev/api/file?${qs}&path=${encodeURIComponent('笔记.md')}`), mdRes)
  await waitStream(mdRes)
  assert.equal(mdRes.statusCode, 200)
  assert.equal(mdRes.headers['content-type'], 'text/markdown')
  assert.equal(Buffer.concat(mdRes.chunks).toString('utf8'), '# 内容')

  const streamRes = fakeStreamRes()
  await api(fakeReq('GET', `/deepboard-dev/api/file?${qs}&path=${encodeURIComponent('图.png')}`), streamRes)
  await waitStream(streamRes)
  assert.equal(streamRes.statusCode, 200)
  assert.equal(streamRes.headers['content-type'], 'image/png')
  assert.equal(Buffer.concat(streamRes.chunks).length, 2)

  const missing = await call(api, 'GET', `/deepboard-dev/api/file?${qs}&path=${encodeURIComponent('没有.md')}`)
  assert.equal(missing.status, 404)
  const outside = await call(api, 'GET', `/deepboard-dev/api/file?${qs}&path=${encodeURIComponent('../外面.md')}`)
  assert.equal(outside.status, 403)
  assert.match(outside.body.error, /越出项目目录/)
  const badExt = await call(api, 'GET', `/deepboard-dev/api/file?${qs}&path=${encodeURIComponent('坏.exe')}`)
  assert.equal(badExt.status, 400)
  const noPath = await call(api, 'GET', `/deepboard-dev/api/file?${qs}`)
  assert.equal(noPath.status, 400)
})

// ── P22 Range 支持：浏览器 <video> seek 与音轨初始化依赖 206/Content-Range/Accept-Ranges ──

test('GET /deepboard-dev/api/file：Range 请求返回 206+Content-Range+区间流', async t => {
  const { dir, api } = await setup(t)
  const qs = `cwd=${encodeURIComponent(dir)}`
  const body = Buffer.from('0123456789', 'utf8')
  await writeFile(join(dir, 'v.mp4'), body, 'utf8')

  const rangeRes = fakeStreamRes()
  const req = fakeReq('GET', `/deepboard-dev/api/file?${qs}&path=${encodeURIComponent('v.mp4')}`)
  req.headers.range = 'bytes=2-5'
  await api(req, rangeRes)
  await waitStream(rangeRes)
  assert.equal(rangeRes.statusCode, 206)
  assert.equal(rangeRes.headers['content-range'], 'bytes 2-5/10')
  assert.equal(rangeRes.headers['accept-ranges'], 'bytes')
  assert.equal(rangeRes.headers['content-length'], '4')
  assert.equal(Buffer.concat(rangeRes.chunks).toString('utf8'), '2345')

  const tailRes = fakeStreamRes()
  const tailReq = fakeReq('GET', `/deepboard-dev/api/file?${qs}&path=${encodeURIComponent('v.mp4')}`)
  tailReq.headers.range = 'bytes=8-'   // 开区间到文件尾
  await api(tailReq, tailRes)
  await waitStream(tailRes)
  assert.equal(tailRes.statusCode, 206)
  assert.equal(tailRes.headers['content-range'], 'bytes 8-9/10')
  assert.equal(Buffer.concat(tailRes.chunks).toString('utf8'), '89')
})

test('GET /deepboard-dev/api/file：无 Range 时补 Accept-Ranges+Content-Length（全量 200）', async t => {
  const { dir, api } = await setup(t)
  const qs = `cwd=${encodeURIComponent(dir)}`
  await writeFile(join(dir, 'a.md'), '# 内容', 'utf8')
  const fullRes = fakeStreamRes()
  await api(fakeReq('GET', `/deepboard-dev/api/file?${qs}&path=${encodeURIComponent('a.md')}`), fullRes)
  await waitStream(fullRes)
  assert.equal(fullRes.statusCode, 200)
  assert.equal(fullRes.headers['accept-ranges'], 'bytes')
  assert.equal(fullRes.headers['content-length'], String(Buffer.byteLength('# 内容', 'utf8')))
  assert.equal(Buffer.concat(fullRes.chunks).toString('utf8'), '# 内容')
})

// ── S13-T2 登记表围栏：相对路径照旧；画布登记过的绝对路径放行；表外绝对路径 403 ──

test('GET /deepboard-dev/api/file：登记表围栏三态（相对 200/登记绝对 200/未登记绝对 403）', async t => {
  const { dir, api } = await setup(t)
  // 项目外已登记素材（asset 节点存绝对路径）+ 项目内登记产物
  const outsideDir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-out-'))
  t.after(() => rm(outsideDir, { recursive: true, force: true }))
  const outsidePng = join(outsideDir, '外素材.png')
  await writeFile(outsidePng, Buffer.from([0x89, 0x50]), 'utf8')
  const episode = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  episode.artifacts = [{
    id: 'v1', kind: 'text', title: '定稿', rel: '02_AI产出/t1/v1.md', turn: 't1',
    origin: { nodeId: '', session: '' }, createdAt: '2026-11-29T00:00:00.000Z',
  }]
  await writeFile(episodeFileOf(dir), JSON.stringify(episode, null, 2), 'utf8')
  await mkdir(join(dir, '02_AI产出', 't1'), { recursive: true })
  await writeFile(join(dir, '02_AI产出', 't1', 'v1.md'), '# 定稿', 'utf8')
  const canvasFile = canvasFileOf(dir)
  const canvas = JSON.parse(await readFile(canvasFile, 'utf8'))
  canvas.nodes.ext1 = { kind: 'asset', path: outsidePng, x: 0, y: 0 }
  await writeFile(canvasFile, JSON.stringify(canvas, null, 2), 'utf8')

  const qs = `cwd=${encodeURIComponent(dir)}`
  // ① 项目内相对路径照旧
  const relRes = fakeStreamRes()
  await api(fakeReq('GET', `/deepboard-dev/api/file?${qs}&path=${encodeURIComponent('02_AI产出/t1/v1.md')}`), relRes)
  await waitStream(relRes)
  assert.equal(relRes.statusCode, 200)
  assert.equal(Buffer.concat(relRes.chunks).toString('utf8'), '# 定稿')

  // ② 画布登记过的绝对路径（项目外素材）放行，MIME 白名单照常把守
  const absRes = fakeStreamRes()
  await api(fakeReq('GET', `/deepboard-dev/api/file?${qs}&path=${encodeURIComponent(outsidePng)}`), absRes)
  await waitStream(absRes)
  assert.equal(absRes.statusCode, 200)
  assert.equal(absRes.headers['content-type'], 'image/png')
  assert.equal(Buffer.concat(absRes.chunks).length, 2)

  // ③ 未登记绝对路径 403（表外不开口子）
  const stranger = join(outsideDir, '没登记.png')
  await writeFile(stranger, 'x', 'utf8')
  const forbidden = await call(api, 'GET', `/deepboard-dev/api/file?${qs}&path=${encodeURIComponent(stranger)}`)
  assert.equal(forbidden.status, 403)
  assert.match(forbidden.body.error, /未登记/)
})
