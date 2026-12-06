// S17-E' 任意文件导入单测：host 端点（pick-any-file 路由 / import-asset 目标目录按项目性质分流：
// 媒体项目 → 01_素材/外部导入，中性裸画布 → 文件/外部导入）。client 侧接线（工具条文件导入按钮、
// 网页卡迁右键菜单）由 dist 构建与 menu-registry.test.js 菜单断言覆盖。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fakeCtx, fakeRes } from './helpers.js'
import { apply } from '../index.js'
import { mediaTraceFileOf } from '../lib/pack_binding.js'
import { runElectronAnyFileDialog, runPowerShellAnyFileDialog, setPickAnyFileRunners } from '../lib/pick_file.js'

async function makeDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function setupApi(t) {
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: tmpdir() } }] })
  apply(ctx)
  const handler = registered.find(d => d.kind === 'prefix' && d.path === '/deepboard-dev/api').handler
  const call = async (method, url, body) => {
    const res = fakeRes()
    if (body === undefined) {
      await handler({ method, url }, res)
    } else {
      const data = Buffer.from(JSON.stringify(body), 'utf8')
      await handler({ method, url, headers: { 'content-type': 'application/json' }, *[Symbol.asyncIterator]() { yield data } }, res)
    }
    return { status: res.statusCode, body: res.body === '' ? null : JSON.parse(res.body) }
  }
  return { call }
}

// 造一个项目外源文件（任意扩展名）
async function makeSourceFile(t, name, content = 'hello') {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-deepboard-dev-src-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, name)
  await writeFile(file, content, 'utf8')
  return file
}

test('import-asset：中性裸画布（无 .studio/episode.json）→ 归档进 文件/外部导入/', async t => {
  const project = await makeDir(t, 'dsh-deepboard-dev-imp-neutral-')
  const src = await makeSourceFile(t, '任意文档.xyz', 'neutral content')
  const { call } = await setupApi(t)
  const got = await call('POST', '/deepboard-dev/api/import-asset', { cwd: project, path: src })
  assert.equal(got.status, 200)
  assert.equal(got.body.ok, true)
  assert.equal(got.body.rel, '文件/外部导入/任意文档.xyz', '中性项目走中性目录（不硬造媒体目录结构）')
  const copied = await readFile(got.body.abs, 'utf8')
  assert.equal(copied, 'neutral content', '内容确实复制进项目')
  assert.deepEqual(await readdir(join(project, '文件', '外部导入')), ['任意文档.xyz'])
})

test('import-asset：媒体项目（有 .studio/episode.json）→ 仍归档进 01_素材/外部导入/（现状不变）', async t => {
  const project = await makeDir(t, 'dsh-deepboard-dev-imp-media-')
  await mkdir(join(project, '.studio'), { recursive: true })
  await writeFile(mediaTraceFileOf(project), '{"version":1,"rev":1}', 'utf8')
  const src = await makeSourceFile(t, '素材.png', 'png-bytes')
  const { call } = await setupApi(t)
  const got = await call('POST', '/deepboard-dev/api/import-asset', { cwd: project, path: src })
  assert.equal(got.status, 200)
  assert.equal(got.body.rel, '01_素材/外部导入/素材.png', '媒体项目维持原目录（零回归）')
})

test('import-asset：neutral:true 强制中性目录（前端显式标志优先）', async t => {
  const project = await makeDir(t, 'dsh-deepboard-dev-imp-force-')
  await mkdir(join(project, '.studio'), { recursive: true })
  await writeFile(mediaTraceFileOf(project), '{}', 'utf8')
  const src = await makeSourceFile(t, 'a.md')
  const { call } = await setupApi(t)
  const got = await call('POST', '/deepboard-dev/api/import-asset', { cwd: project, path: src, neutral: true })
  assert.equal(got.body.rel, '文件/外部导入/a.md', 'neutral 标志覆盖项目性质判定')
})

test('import-asset：重名自动加序号（任意文件同款，不与既有文件覆盖）', async t => {
  const project = await makeDir(t, 'dsh-deepboard-dev-imp-dup-')
  const a = await makeSourceFile(t, 'dup.txt', 'first')
  const b = await makeSourceFile(t, 'dup.txt', 'second')
  const { call } = await setupApi(t)
  const one = await call('POST', '/deepboard-dev/api/import-asset', { cwd: project, path: a })
  const two = await call('POST', '/deepboard-dev/api/import-asset', { cwd: project, path: b })
  assert.equal(one.body.rel, '文件/外部导入/dup.txt')
  assert.equal(two.body.rel, '文件/外部导入/dup-2.txt', '重名加 -2 不覆盖')
  assert.equal(await readFile(one.body.abs, 'utf8'), 'first', '首份内容未被覆盖')
})

test('import-asset：源文件不存在 → 404；非文件路径 → 400', async t => {
  const project = await makeDir(t, 'dsh-deepboard-dev-imp-bad-')
  const { call } = await setupApi(t)
  const ghost = await call('POST', '/deepboard-dev/api/import-asset', { cwd: project, path: join(tmpdir(), 'dsh-deepboard-dev-ghost-xyz.bin') })
  assert.equal(ghost.status, 404)
  const dirAsFile = await call('POST', '/deepboard-dev/api/import-asset', { cwd: project, path: project })
  assert.equal(dirAsFile.status, 400)
})

test('pick-any-file 端点存在且走三级降级管线（runner 注入 stub，不弹真框拖满 120s 超时）', async t => {
  // 真实降级链在测试机就是真弹 PowerShell 文件框并挂到 PICK_TIMEOUT_MS（120s）：注入 stub 等价断言
  // 「路由已注册 + 端点→pickAnyFile 接通」，恢复函数把 runner 还原避免污染同进程后续用例。
  const stubPath = 'D:\\虚拟\\任意文档.xyz'
  const stub = async () => ({ ok: true, path: stubPath })
  setPickAnyFileRunners({ electron: stub, powershell: stub })
  t.after(() => setPickAnyFileRunners({ electron: runElectronAnyFileDialog, powershell: runPowerShellAnyFileDialog }))
  const { call } = await setupApi(t)
  const res = await call('POST', '/deepboard-dev/api/pick-any-file', {})
  assert.notEqual(res.status, 404, '路由已注册（不再是未实现）')
  assert.deepEqual(res.body, { ok: true, path: stubPath }, '端点原样透传选择结果（三级降级接通）')
})