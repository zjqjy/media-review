// S17-B 工作流包绑定单测：纯决策层（bound/bare/migrate/corrupt 四态表）+ 文档解析/生成 +
// fs 层 roundtrip（写读删/幂等）+ host 端点（GET 解析含存量认领落盘 / PUT 校验包 id / DELETE 幂等解绑 /
// 坏文件不自动改写、显式 PUT 可覆盖修复）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MEDIA_PACK_ID } from '../lib/pack_manifest.js'
import {
  bindingDocOf, bindingFileOf, clearPackBinding, mediaTraceFileOf,
  parseBindingDoc, resolveBindingDecision, resolvePackBinding, writePackBinding,
} from '../lib/pack_binding.js'

// ── 纯层：parseBindingDoc / bindingDocOf ──

test('parseBindingDoc：合法文档出 {packId, boundAt}；BOM/空白容忍；boundAt 缺省空串', () => {
  assert.deepEqual(parseBindingDoc('{"version":1,"packId":"official:media","boundAt":"2026-12-03T00:00:00.000Z"}'),
    { packId: 'official:media', boundAt: '2026-12-03T00:00:00.000Z' })
  assert.deepEqual(parseBindingDoc('﻿{"packId":" project:a "}'), { packId: 'project:a', boundAt: '' }, 'BOM+trim+无 boundAt 手写文件照认')
})

test('parseBindingDoc：坏 JSON/空文件/非对象/packId 空缺 一律 null（不可识别）', () => {
  for (const bad of ['{', '', '   ', '[]', '42', '"x"', '{"packId":""}', '{"boundAt":"x"}', 'null']) {
    assert.equal(parseBindingDoc(bad), null, `输入 ${JSON.stringify(bad)} 应不可识别`)
  }
  assert.equal(parseBindingDoc(undefined), null)
})

test('bindingDocOf：v1 形状 {version:1, packId, boundAt=ISO 时刻}', () => {
  const doc = bindingDocOf('official:em')
  assert.equal(doc.version, 1)
  assert.equal(doc.packId, 'official:em')
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(doc.boundAt), 'boundAt 是 ISO 时刻')
})

// ── 纯层：resolveBindingDecision 四态表 ──

test('resolveBindingDecision：文件可识别=bound（source file）；packId 原样（含 project:/global: 前缀）', () => {
  const d = resolveBindingDecision({ fileText: '{"packId":"global:kit"}', hasMediaTrace: true })
  assert.deepEqual(d, { action: 'bound', packId: 'global:kit', source: 'file', corrupt: false }, '有文件以文件为准，痕迹不再参与')
})

test('resolveBindingDecision：无文件+媒体痕迹=migrate（R0-7 认领 official:media）；无文件无痕迹=bare', () => {
  assert.deepEqual(resolveBindingDecision({ fileText: null, hasMediaTrace: true }),
    { action: 'migrate', packId: MEDIA_PACK_ID, source: 'migrated', corrupt: false })
  assert.equal(MEDIA_PACK_ID, 'official:media')
  assert.deepEqual(resolveBindingDecision({ fileText: null, hasMediaTrace: false }),
    { action: 'bare', packId: null, source: 'none', corrupt: false })
})

test('resolveBindingDecision：文件坏=bare+corrupt 标记（即使有媒体痕迹也不认领——宁 bare 不覆盖用户文件）', () => {
  const d = resolveBindingDecision({ fileText: '{坏掉的', hasMediaTrace: true })
  assert.deepEqual(d, { action: 'bare', packId: null, source: 'corrupt', corrupt: true })
})

// ── fs 层 roundtrip ──

async function makeDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('writePackBinding → resolvePackBinding roundtrip；clearPackBinding 删文件且幂等', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-bind-rt-')
  assert.deepEqual(await resolvePackBinding(dir), { bound: false, corrupt: false }, '初始裸画布')
  const written = await writePackBinding(dir, 'official:em')
  assert.equal(written.packId, 'official:em')
  const onDisk = JSON.parse(await readFile(bindingFileOf(dir), 'utf8'))
  assert.equal(onDisk.version, 1)
  const resolved = await resolvePackBinding(dir)
  assert.equal(resolved.bound, true)
  assert.equal(resolved.packId, 'official:em')
  assert.equal(resolved.source, 'file')
  assert.equal(await clearPackBinding(dir), true)
  assert.equal(await clearPackBinding(dir), false, '重复解绑幂等回 false')
  assert.deepEqual(await resolvePackBinding(dir), { bound: false, corrupt: false })
})

test('resolvePackBinding：存量媒体项目（.studio/episode.json 在）首次解析即认领落盘，此后 source=file', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-bind-mig-')
  await mkdir(join(dir, '.studio'), { recursive: true })
  await writeFile(mediaTraceFileOf(dir), '{"version":1,"rev":1}', 'utf8')
  const first = await resolvePackBinding(dir)
  assert.equal(first.bound, true)
  assert.equal(first.packId, 'official:media')
  assert.equal(first.source, 'migrated', '首次=认领')
  assert.ok(await readFile(bindingFileOf(dir), 'utf8').then(text => JSON.parse(text).packId === 'official:media'), '认领落盘成显式文件')
  const second = await resolvePackBinding(dir)
  assert.equal(second.source, 'file', '此后以文件为准（重启不被推断回去）')
})

test('resolvePackBinding：坏绑定文件 → bound:false+corrupt:true 且文件原样保留（不自动改写）', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-bind-bad-')
  const file = bindingFileOf(dir)
  await mkdir(join(dir, '.deepboard'), { recursive: true })
  await writeFile(file, '{ 坏的', 'utf8')
  const resolved = await resolvePackBinding(dir)
  assert.deepEqual(resolved, { bound: false, corrupt: true })
  assert.equal(await readFile(file, 'utf8'), '{ 坏的', '坏文件未被碰')
})

test('writePackBinding：空/非字符串 packId 抛 InputError（形状闸在 fs 层）', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-bind-shape-')
  await assert.rejects(() => writePackBinding(dir, ''), /packId/)
  await assert.rejects(() => writePackBinding(dir, '   '), /packId/)
  await assert.rejects(() => writePackBinding(dir, 42), /packId/)
})

// ── host 端点（fakeCtx 直调 prefix handler，不启 HTTP；POST/PUT body 走 async-iterator 流）──

import { fakeCtx, fakeRes } from './helpers.js'
import { apply } from '../index.js'

async function setupApi(t) {
  const { registered, ctx } = fakeCtx({ sessions: [{ id: 's1', header: { cwd: tmpdir() } }] })
  apply(ctx)
  const handler = registered.find(definition => definition.kind === 'prefix' && definition.path === '/deepboard-dev/api').handler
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

test('pack-binding 端点：GET 裸目录 → bound:false（cwd 显式直传）', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-bind-ep1-')
  const { call } = await setupApi(t)
  const { status, body } = await call('GET', `/deepboard-dev/api/pack-binding?cwd=${encodeURIComponent(dir)}`)
  assert.equal(status, 200)
  assert.deepEqual(body, { ok: true, binding: { bound: false, corrupt: false } })
})

test('pack-binding 端点：GET 存量媒体项目 → 一次性认领 official:media 并落盘（R0-7 零感知）', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-bind-ep2-')
  await mkdir(join(dir, '.studio'), { recursive: true })
  await writeFile(mediaTraceFileOf(dir), '{"version":1,"rev":1}', 'utf8')
  const { call } = await setupApi(t)
  const { status, body } = await call('GET', `/deepboard-dev/api/pack-binding?cwd=${encodeURIComponent(dir)}`)
  assert.equal(status, 200)
  assert.equal(body.binding.bound, true)
  assert.equal(body.binding.packId, 'official:media')
  assert.equal(body.binding.source, 'migrated')
  // 认领落盘后，再次 GET 走文件（source=file），不再重复认领
  const again = await call('GET', `/deepboard-dev/api/pack-binding?cwd=${encodeURIComponent(dir)}`)
  assert.equal(again.body.binding.source, 'file')
})

test('pack-binding 端点：PUT 绑定官方包 → 200 落盘；未知包 id → 400 不落盘', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-bind-ep3-')
  const { call } = await setupApi(t)
  const bad = await call('PUT', '/deepboard-dev/api/pack-binding', { cwd: dir, packId: 'project:不存在' })
  assert.equal(bad.status, 400)
  assert.deepEqual(await resolvePackBinding(dir), { bound: false, corrupt: false }, '校验失败不落盘')
  const ok = await call('PUT', '/deepboard-dev/api/pack-binding', { cwd: dir, packId: 'official:em' })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.binding.packId, 'official:em')
  assert.equal(ok.body.binding.bound, true)
  assert.equal(JSON.parse(await readFile(bindingFileOf(dir), 'utf8')).packId, 'official:em')
  // 换绑（R0-1 单包互斥）：直接 PUT 另一个包 = 覆盖
  const re = await call('PUT', '/deepboard-dev/api/pack-binding', { cwd: dir, packId: 'official:media' })
  assert.equal(re.body.binding.packId, 'official:media')
})

test('pack-binding 端点：DELETE 解绑 → 回裸画布；对裸目录重复 DELETE 幂等；坏文件 DELETE 也能修复', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-bind-ep4-')
  const file = bindingFileOf(dir)
  await mkdir(join(dir, '.deepboard'), { recursive: true })
  await writeFile(file, '{坏', 'utf8')
  const { call } = await setupApi(t)
  const corrupt = await call('GET', `/deepboard-dev/api/pack-binding?cwd=${encodeURIComponent(dir)}`)
  assert.deepEqual(corrupt.body.binding, { bound: false, corrupt: true }, '坏文件报 corrupt')
  const fixed = await call('DELETE', `/deepboard-dev/api/pack-binding?cwd=${encodeURIComponent(dir)}`)
  assert.equal(fixed.status, 200)
  assert.deepEqual(fixed.body.binding, { bound: false, corrupt: false })
  const again = await call('DELETE', `/deepboard-dev/api/pack-binding?cwd=${encodeURIComponent(dir)}`)
  assert.equal(again.status, 200, '幂等')
  assert.equal(await readFile(file, 'utf8').then(() => true).catch(error => error?.code === 'ENOENT'), true, '文件已删')
})

test('pack-binding 端点：PUT 缺 packId → 400；目录不存在 → 404（assertProjectDir 围栏）', async t => {
  const { call } = await setupApi(t)
  const noId = await call('PUT', '/deepboard-dev/api/pack-binding', { cwd: tmpdir(), packId: '  ' })
  assert.equal(noId.status, 400)
  const ghost = await call('GET', `/deepboard-dev/api/pack-binding?cwd=${encodeURIComponent(join(tmpdir(), 'dsh-deepboard-dev-bind-ghost-xyz'))}`)
  assert.equal(ghost.status, 404)
})

// ── 裸目录媒体流闭环（R0-6 裸画布起步）：绑媒体包后直接导入逐字稿 = 就地建账，不必回向导 ──

test('import-script 端点：裸目录（无 episode）直接导入 → initStudio 就地建账 + 只导数据不翻阶段', async t => {
  const dir = await makeDir(t, 'dsh-deepboard-dev-bind-imp-')
  const mdRel = '稿件.md'
  await writeFile(join(dir, mdRel), [
    '## 冷开场',
    '',
    '| 时间轴 | 口播 | 画面 |',
    '| --- | --- | --- |',
    '| 00:00-00:05 | AI 生成的口播 | 字幕卡 |',
  ].join('\n'), 'utf8')
  const { call } = await setupApi(t)
  // 裸目录先绑媒体包（空态页点卡片同款路径）
  const bind = await call('PUT', '/deepboard-dev/api/pack-binding', { cwd: dir, packId: 'official:media' })
  assert.equal(bind.status, 200)
  // 直接导入（无 episode.json）→ 不再 404「未初始化」，就地建账 + 导数据
  const imported = await call('POST', '/deepboard-dev/api/import-script', { cwd: dir, mdPath: mdRel, title: '裸目录导入' })
  assert.equal(imported.status, 200)
  assert.equal(imported.body.episode.title, '裸目录导入')
  assert.equal(imported.body.episode.script.rows.length, 1)
  assert.equal(imported.body.episode.script.rows[0].no, 'R01')
  // B14 纪律：建账走 initStudio（无 md → research active），导入不翻阶段
  assert.equal(imported.body.episode.stages.research, 'active')
  assert.equal(imported.body.episode.stages.cards, 'locked')
  // episode 落盘后，绑定的存量认领不再触发（binding 文件已在，媒体绑定原样）
  const binding = await call('GET', `/deepboard-dev/api/pack-binding?cwd=${encodeURIComponent(dir)}`)
  assert.equal(binding.body.binding.source, 'file')
  assert.equal(binding.body.binding.packId, 'official:media')
})
