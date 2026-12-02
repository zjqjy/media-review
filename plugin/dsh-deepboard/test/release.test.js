// S14-A release.mjs 单测：夹带假 key 拒发 / 干净包 dry-run 放行 / 可疑项 --allow 门禁 / build 新鲜度门。
// 不真发布——全部走 --dry-run，fixture 在临时目录自建最小包。
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const RELEASE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/release.mjs')

function makeFixture(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-fixture-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture-pkg', version: '1.0.0', type: 'module' }))
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, content)
  }
  return dir
}

const run = (dir, extraArgs = []) => spawnSync(
  process.execPath,
  [RELEASE, '--dir', dir, '--dry-run', '--skip-stale', ...extraArgs],
  { encoding: 'utf8', timeout: 120000 },
)
const runNoSkipStale = (dir, extraArgs = []) => spawnSync(
  process.execPath,
  [RELEASE, '--dir', dir, '--dry-run', ...extraArgs],
  { encoding: 'utf8', timeout: 120000 },
)

test('release：干净包 dry-run 放行（退出 0，输出将发布）', t => {
  const dir = makeFixture(t, { 'lib/ok.js': 'export const ok = 1\n' })
  const r = run(dir)
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /将发布 fixture-pkg@1\.0\.0/)
})

test('release：夹带假 sk- key 硬命中拒发（退出 1，报告带规则名且密钥本体遮蔽）', t => {
  const dir = makeFixture(t, { 'lib/bad.js': 'const key = "sk-abcdefghijklmnop123456"\nexport const k = key\n' })
  const r = run(dir)
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stderr, /硬命中/)
  assert.match(r.stderr, /OpenAI 风格密钥/)
  assert.doesNotMatch(r.stderr, /sk-abcdefghijklmnop123456/, '密钥本体不得回显（须遮蔽）')
})

test('release：ARK_API_KEY 与 B 站 Cookie 字段均硬命中', t => {
  const dir = makeFixture(t, {
    'a.js': 'process.env.ARK_API_KEY = "abcdef123456"\n',
    'b.js': 'const s = "SESSDATA=abc123"\n',
  })
  const r = run(dir)
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stderr, /ARK_API_KEY 赋值/)
  assert.match(r.stderr, /B 站 Cookie 字段/)
})

test('release：.env 文件按文件名规则硬拒', t => {
  const dir = makeFixture(t, { '.env': 'FOO=bar\n', 'lib/ok.js': 'export const ok = 1\n' })
  const r = run(dir)
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stderr, /环境变量文件/)
})

test('release：可疑项（本机路径）退出 2 并给 --allow 指引；--allow S1 后放行', t => {
  const dir = makeFixture(t, { 'lib/note.md': '参考路径：D:\\DeskTop\\WorkSpace\\demo\n' })
  const blocked = run(dir)
  assert.equal(blocked.status, 2, blocked.stdout + blocked.stderr)
  assert.match(blocked.stdout + blocked.stderr, /本机用户路径/)
  assert.match(blocked.stdout + blocked.stderr, /--allow S1/)
  const passed = run(dir, ['--allow', 'S1'])
  assert.equal(passed.status, 0, passed.stdout + passed.stderr)
  assert.match(passed.stdout, /扫描通过/)
  assert.match(passed.stdout, /将发布 fixture-pkg@1\.0\.0/)
})

test('release：手机号/邮箱同属可疑族，命中须放行才过', t => {
  const dir = makeFixture(t, { 'lib/contact.md': '联系 13800138000 或 a@b.com\n' })
  const blocked = run(dir)
  assert.equal(blocked.status, 2, blocked.stdout + blocked.stderr)
  assert.match(blocked.stdout + blocked.stderr, /手机号/)
  assert.match(blocked.stdout + blocked.stderr, /邮箱地址/)
})

test('release：build 新鲜度门——client/src 比 dist 新则拒发，--skip-stale 可跳', t => {
  const dir = makeFixture(t, { 'client/src/late.js': 'export const a = 1\n', 'dist/client.js': 'old bundle\n' })
  const past = new Date(Date.now() - 60000)
  fs.utimesSync(path.join(dir, 'dist', 'client.js'), past, past)
  const stale = runNoSkipStale(dir)
  assert.equal(stale.status, 1, stale.stdout + stale.stderr)
  assert.match(stale.stderr, /忘了 build/)
  const skipped = run(dir) // 带 --skip-stale
  assert.equal(skipped.status, 0, skipped.stdout + skipped.stderr)
})

test('release：更新日志门——有 docs/DETAIL.zh.md 时必须含本版本条目', t => {
  const withDoc = makeFixture(t, {
    'docs/DETAIL.zh.md': '# 工作台\n\n## 更新日志\n\n### v1.0.0（2026-11-29）\n\n- 初版\n',
    'lib/ok.js': 'export const ok = 1\n',
  })
  const ok = run(withDoc) // 包版本 1.0.0，日志有 v1.0.0 → 过
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  fs.writeFileSync(path.join(withDoc, 'package.json'), JSON.stringify({ name: 'fixture-pkg', version: '1.1.0', type: 'module' }))
  const missing = runNoSkipStale(withDoc)
  assert.equal(missing.status, 1, missing.stdout + missing.stderr)
  assert.match(missing.stderr, /v1\.1\.0 的更新说明/)
})
