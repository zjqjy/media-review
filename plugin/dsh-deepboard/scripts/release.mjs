// S14-A 发布命令（审核门禁）：pack → 解包全文扫描（硬命中拒发/可疑逐条 --allow 放行）→ publish → 安装指引。
// 用法：node scripts/release.mjs [--dir <插件目录>] [--dry-run] [--allow <编号>]… [--registry <URL>] [--skip-stale]
// 退出码：0 通过/已发布；1 硬命中拒发；2 存在未放行的可疑项；3 用法/环境错误。
// 设计见 .em/features/S14-release-pipeline/plan.md；规则表与脚本同目录 sensitive-rules.json（数据驱动，可累积）。
import { spawnSync, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(SCRIPT_DIR, '..')
const DEFAULT_REGISTRY = 'https://npm.embedai.top/'
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm'
// Windows spawnSync 对 .cmd 需 shell（Node ≥20.12 EINVAL 限制）；shell 下参数数组由库负责拼接引号
const npmArgs = (args, options) => spawnSync(NPM, args, { encoding: 'utf8', shell: process.platform === 'win32', ...options })
const TARBALL_SKIP = /^package\//

const args = process.argv.slice(2)
function argValue(flag) {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : undefined
}
const hasFlag = flag => args.includes(flag)
const dir = path.resolve(argValue('--dir') ?? PLUGIN_ROOT)
const dryRun = hasFlag('--dry-run')
const skipStale = hasFlag('--skip-stale')
const registry = argValue('--registry') ?? DEFAULT_REGISTRY
const allowIds = new Set()
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--allow') allowIds.add(args[i + 1])
}
if (hasFlag('--help') || hasFlag('-h')) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 6).map(l => l.replace(/^\/\/\s?/, '')).join('\n'))
  process.exit(0)
}
const fail = (code, message) => { console.error(`✖ ${message}`); process.exit(code) }
if (fs.existsSync(path.join(dir, 'package.json')) === false) fail(3, `--dir 不是插件目录（缺 package.json）: ${dir}`)

// ── 0. 构建产物新鲜度门：client/src 比 dist/client.js 新 = 忘了 build，拒发 ──
const distFile = path.join(dir, 'dist', 'client.js')
const srcDir = path.join(dir, 'client', 'src')
if (skipStale === false && fs.existsSync(distFile) === true && fs.existsSync(srcDir) === true) {
  const distMtime = fs.statSync(distFile).mtimeMs
  const stale = []
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (fs.statSync(full).mtimeMs > distMtime + 2000) stale.push(path.relative(dir, full))
    }
  }
  walk(srcDir)
  if (stale.length > 0) {
    fail(1, `client/src 有比 dist/client.js 新的源码（忘了 build？）：\n  ${stale.join('\n  ')}\n  先 npm run build，或 --skip-stale 跳过`)
  }
}

// ── 0.5 更新日志门：docs/DETAIL.zh.md 必须含本版本条目（每个版本都要给用户说明更新内容）──
const detailPath = path.join(dir, 'docs', 'DETAIL.zh.md')
const manifest0 = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
if (fs.existsSync(detailPath) === true) {
  const changelog = fs.readFileSync(detailPath, 'utf8')
  const versionHead = new RegExp(`^#{2,3}\\s+v?${manifest0.version.replace(/\./g, '\\.')}(\\s|（|$)`, 'm')
  if (versionHead.test(changelog) === false) {
    fail(1, `docs/DETAIL.zh.md 缺少 v${manifest0.version} 的更新说明——每个版本都要写「### v${manifest0.version}（日期）+ 更新内容」，写完再发`)
  }
}

// ── 1. npm pack 组包 ──
const packDir = fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'release-pack-'))
console.log(`① 组包：npm pack（${dir}）`)
const packOutput = npmArgs(['pack', '--pack-destination', packDir], { cwd: dir }).stdout
const tarball = path.join(packDir, packOutput.trim().split('\n').pop().trim())
const tarballName = path.basename(tarball)

// ── 2. 解包 + 全文扫描 ──
console.log(`② 扫描：${tarballName}`)
const extractDir = path.join(packDir, 'x')
fs.mkdirSync(extractDir)
execFileSync('tar', ['-xzf', tarball, '-C', extractDir])
const rules = JSON.parse(fs.readFileSync(path.join(SCRIPT_DIR, 'sensitive-rules.json'), 'utf8'))
const compile = pattern => new RegExp(pattern, 'g')
const hardRules = rules.hard.map(rule => ({ ...rule, re: compile(rule.pattern) }))
const hardFileRules = (rules.hardFilePatterns ?? []).map(rule => ({ ...rule, re: compile(rule.pattern) }))
const suspiciousRules = rules.suspicious.map(rule => ({ ...rule, re: compile(rule.pattern) }))

const TARBALL_STRIP = /^package\// // tarball 解包统一带 package/ 前缀——剥掉后才是包内相对路径
const files = []
{
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      const rel = path.relative(extractDir, full).replaceAll('\\', '/').replace(TARBALL_STRIP, '')
      if (entry.isDirectory()) walk(full)
      else files.push({ full, rel })
    }
  }
  walk(extractDir)
  if (files.length === 0) fail(3, '解包后包内为空——tarball 异常')
}
const mask = (line, matches) => {
  let masked = line
  for (const match of matches) masked = masked.slice(0, match.index) + '«已遮蔽»' + masked.slice(match.index + match[0].length)
  return masked.trim().slice(0, 140)
}
const hardHits = []
const suspiciousHits = []
const fileHits = []
for (const { full, rel } of files) {
  for (const rule of hardFileRules) {
    if (rule.re.test(rel) === true) fileHits.push({ rule, rel })
  }
  const content = fs.readFileSync(full, 'utf8')
  const lines = content.split('\n')
  for (let no = 0; no < lines.length; no += 1) {
    const line = lines[no]
    const record = (list, rule) => {
      rule.re.lastIndex = 0
      const matches = [...line.matchAll(rule.re)]
      if (matches.length === 0) return
      list.push({ rule, rel, line: no + 1, snippet: mask(line, matches) })
    }
    hardRules.forEach(rule => record(hardHits, rule))
    suspiciousRules.forEach(rule => record(suspiciousHits, rule))
  }
}

// ── 3. 报告与门禁 ──
console.log('')
if (hardHits.length > 0 || fileHits.length > 0) {
  console.error('✖ 硬命中（拒绝发布）——以下内容不得进包：')
  for (const { rule, rel, line, snippet } of [...fileHits.map(f => ({ rule: f.rule, rel: `${f.rel}（文件名）`, line: 0, snippet: f.rule.name })), ...hardHits]) {
    console.error(`  [${rule.id}] ${rule.name} — ${rel}:${line}\n      ${snippet}`)
  }
  console.error(`\n  共 ${fileHits.length + hardHits.length} 处。清理后再试：npm run build && node scripts/release.mjs`)
  process.exit(1)
}
const pending = suspiciousHits.filter(hit => allowIds.has(hit.rule.id) === false)
if (pending.length > 0) {
  console.warn('⚠ 可疑项（逐条确认后才放行）——确认无误就加 --allow <规则ID> 重跑：')
  const byRule = new Map()
  for (const hit of pending) {
    const list = byRule.get(hit.rule.id) ?? []
    list.push(hit)
    byRule.set(hit.rule.id, list)
  }
  for (const [id, list] of byRule) {
    const rule = list[0].rule
    console.warn(`  [${id}] ${rule.name} ×${list.length}（--allow ${id} 全部放行）`)
    for (const hit of list.slice(0, 6)) console.warn(`      ${hit.rel}:${hit.line}  ${hit.snippet}`)
    if (list.length > 6) console.warn(`      …还有 ${list.length - 6} 处`)
  }
  const allowedIds = [...allowIds].join(' ')
  console.warn(`\n  已放行: ${allowedIds === '' ? '（无）' : allowedIds}；共 ${pending.length} 处待确认。`)
  process.exit(2)
}
const sha = createHash('sha512').update(fs.readFileSync(tarball)).digest('hex').slice(0, 16)
console.log(`③ 扫描通过（可疑放行 ${[...allowIds].length} 条，包 sha512 前缀 ${sha}）`)

// ── 4. 发布 ──
const manifest = JSON.parse(fs.readFileSync(path.join(extractDir, 'package', 'package.json'), 'utf8'))
if (dryRun === true) {
  console.log(`④ DRY-RUN 通过：将发布 ${manifest.name}@${manifest.version} → ${registry}（tarball ${tarballName}）`)
  console.log('   去掉 --dry-run 即真实发布。')
  process.exit(0)
}
console.log(`④ 发布：${manifest.name}@${manifest.version} → ${registry}`)
const publish = npmArgs(['publish', tarball, '--registry', registry, '--access', 'public'], { cwd: dir })
if (publish.status !== 0) {
  console.error(publish.stdout)
  console.error(publish.stderr)
  fail(3, `npm publish 失败（exit ${publish.status}）——检查登录态（npm login --registry ${registry}）与网络`)
}

// ── 5. 安装指引 ──
console.log(`✅ 已发布 ${manifest.name}@${manifest.version}（npm 镜像同步通常分钟级）`)
console.log(`
好友安装（DSH 插件面板 → 添加插件）：
  安装源选「自定义地址」→ 填 ${registry}
  输入包名 ${manifest.name}
文档见 docs/好友接入.md`)
