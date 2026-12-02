// S15-B 更新自检：进画布时对比私有源 latest 与本机版本，有新版返回 { latest, current }。
// 版本源 = /deepboard-dev/api/info（host/client 同包同版）；P38：latest 查询走 host 同源代理端点
// /deepboard-dev/api/latest-version（client 跨域 fetch 私有源会被页面安全策略拦掉，表现为「检查不到新版本」）。
// 缓存 1h（localStorage 时间戳）；失败返回 { failed: true }（调用方明确回话，不再静默装「已是最新」）。

const CHECK_INTERVAL_MS = 60 * 60 * 1000 // 1h
const CACHE_KEY = 'studio-update-check'

const semverKey = version => String(version ?? '').split('.').map(n => Number.parseInt(n, 10) || 0)

// 比较 a 是否比 b 新（仅支持 x.y.z 数字段）
export function isNewerVersion(candidate, current) {
  const a = semverKey(candidate)
  const b = semverKey(current)
  if (a.length !== 3 || b.length !== 3) return false
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i]
  }
  return false
}

function cacheFresh() {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (raw === null) return false
    const saved = JSON.parse(raw)
    return typeof saved.checkedAt === 'number' && Date.now() - saved.checkedAt < CHECK_INTERVAL_MS
      ? saved
      : false
  } catch {
    return false
  }
}

function saveCache(value) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ...value, checkedAt: Date.now() })) } catch {}
}

export async function checkForUpdate(currentVersion, { force = false } = {}) {
  if (force === false) {
    const cached = cacheFresh()
    if (cached !== false) return cached.update ? cached : null
  }
  try {
    const res = await fetch('/deepboard-dev/api/latest-version')
    const body = await res.json().catch(() => ({}))
    if (res.ok === false || body?.ok !== true || typeof body.latest !== 'string' || body.latest === '') {
      return { failed: true, error: typeof body?.error === 'string' ? body.error : `HTTP ${res.status}` }
    }
    const update = isNewerVersion(body.latest, currentVersion)
    const result = { latest: body.latest, current: currentVersion, update }
    saveCache(result)
    return update ? result : null
  } catch (error) {
    return { failed: true, error: error instanceof Error ? error.message : String(error) }
  }
}
