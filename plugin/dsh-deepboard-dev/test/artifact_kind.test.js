import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { apply } from '../index.js'
import { DISPLAY_KIND_BY_EXT, displayKindOf } from '../lib/artifact_kind.js'
import { canvasFileOf, episodeFileOf } from '../lib/episode.js'
import { fakeCtx, fakeRes } from './helpers.js'

const EPISODE = {
  version: 1,
  rev: 1,
  title: 'kind 纠正测试',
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

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-kind-'))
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
  return { dir, captured }
}

// ── S13-T1 kind 推断表（lib 单测） ──

test('kind 推断表实拍：plan.md 口径逐项硬映射（.mp4→video/.m4a→audio/.png→image/.pdf→pdf）', () => {
  const spec = {
    '.mp4': 'video', '.mov': 'video', '.webm': 'video',
    '.m4a': 'audio', '.mp3': 'audio', '.wav': 'audio',
    '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.gif': 'image',
    '.pdf': 'pdf',
  }
  for (const [ext, kind] of Object.entries(spec)) {
    assert.equal(DISPLAY_KIND_BY_EXT[ext], kind, `${ext} 应硬映射为 ${kind}`)
  }
})

test('displayKindOf：文本语义类保留 AI 传参；表外扩展名按合法语义类兜底；媒体扩展名硬纠正', () => {
  // 文本类：显示类=文本，语义类（text/transcript）跟随 AI 传参
  assert.equal(displayKindOf('.md', 'transcript'), 'transcript')
  assert.equal(displayKindOf('.md', 'text'), 'text')
  assert.equal(displayKindOf('.txt', 'transcript'), 'transcript')
  assert.equal(displayKindOf('.markdown', 'file'), 'text', 'AI 传非文本语义类时按 text 兜底')
  // 媒体类：传什么都以实际文件为准
  assert.equal(displayKindOf('.mp4', 'text'), 'video')
  assert.equal(displayKindOf('.png', 'video'), 'image')
  assert.equal(displayKindOf('.m4a', 'file'), 'audio')
  // 表外扩展名：合法语义类照旧，缺省按 file
  assert.equal(displayKindOf('.bin', 'image'), 'image')
  assert.equal(displayKindOf('.bin', ''), 'file')
})

// ── S13-T1 write_artifact 登记纠正（host 集成） ──

test('studio_write_artifact：AI 传错 kind 以实际文件为准纠正（corrected:true）+ 登记与画布卡同步', async t => {
  const { dir, captured } = await setup(t)
  const srcMp4 = join(dir, '01_素材', '视频', 'clip.mp4')
  await mkdir(join(dir, '01_素材', '视频'), { recursive: true })
  await writeFile(srcMp4, Buffer.from([0x00, 0x01]), 'utf8')

  const value = await captured['studio_write_artifact'].execute({
    cwd: dir,
    artifacts: [{ kind: 'image', title: '封面视频', id: 'clip1', path: srcMp4 }],
  }, { signal: new AbortController().signal })
  assert.equal(value.ok, true)
  assert.equal(value.artifacts[0].kind, 'video', '传 image 挂 .mp4 → 登记为 video')
  assert.equal(value.artifacts[0].corrected, true, 'kind 冲突返回体带 corrected 标记')

  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.artifacts[0].kind, 'video', 'episode 登记真实类型')
  const canvas = JSON.parse(await readFile(canvasFileOf(dir), 'utf8'))
  const nodeId = Object.keys(canvas.nodes).find(id => canvas.nodes[id]?.kind === 'artifact')
  assert.equal(canvas.nodes[nodeId].art, 'video', '产物卡显示真实类型')
})

test('studio_write_artifact：kind 与实际文件一致时不带 corrected；文本语义类保持', async t => {
  const { dir, captured } = await setup(t)
  const srcWav = join(dir, '01_素材', '音频', 'voice.wav')
  await mkdir(join(dir, '01_素材', '音频'), { recursive: true })
  await writeFile(srcWav, 'RIFF', 'utf8')

  const value = await captured['studio_write_artifact'].execute({
    cwd: dir,
    artifacts: [
      { kind: 'audio', title: '口播', id: 'au1', path: srcWav },
      { kind: 'transcript', title: '逐字稿', id: 'tr1', text: '# R01' },
    ],
  }, { signal: new AbortController().signal })
  assert.equal(value.artifacts[0].kind, 'audio')
  assert.equal(value.artifacts[0].corrected, undefined, '类型一致不标 corrected')
  assert.equal(value.artifacts[1].kind, 'transcript', '文本语义类保持 AI 传参（逐字稿谱系不断）')
  assert.equal(value.artifacts[1].corrected, undefined)
  const onDisk = JSON.parse(await readFile(episodeFileOf(dir), 'utf8'))
  assert.equal(onDisk.artifacts[1].kind, 'transcript')
})

test('studio_write_artifact：媒体传错 kind 时落盘仍是 copyFile 归档（.md 源文件传 file 纠正为 text 不改直写）', async t => {
  const { dir, captured } = await setup(t)
  // .md 源文件走 file 通道复制：纠正为 text 显示，但落盘是复制原文件而非写 item.text
  const srcMd = join(dir, '01_素材', '参考', 'notes.md')
  await mkdir(join(dir, '01_素材', '参考'), { recursive: true })
  await writeFile(srcMd, '# 原始参考稿', 'utf8')
  const value = await captured['studio_write_artifact'].execute({
    cwd: dir,
    artifacts: [{ kind: 'file', title: '参考稿', id: 'ref1', path: srcMd }],
  }, { signal: new AbortController().signal })
  assert.equal(value.artifacts[0].kind, 'text', '.md 扩展名硬定为文本显示类')
  assert.equal(value.artifacts[0].corrected, true)
  const copied = await readFile(join(dir, value.artifacts[0].rel), 'utf8')
  assert.equal(copied, '# 原始参考稿', 'file 声明走 copyFile：内容=源文件而非空文本')
})
