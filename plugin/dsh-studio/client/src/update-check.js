// S15-B 更新自检：进画布时对比私有源 latest 与本机版本，有新版返回 { latest, current }。
// 版本源 = /studio/api/info（host/client 同包同版）；registry URL 是私域约定常量（换源只改这里）。
// 缓存 1h（内存 + localStorage 时间戳），失败静默（离线/私有源不可达不打扰）。

export const REGISTRY_URL = 'https://npm.embedai.top/'
const CHECK_INTERVAL_MS = 60 * 60 * 1000 // 1h
const CACHE_KEY = 'studio-update-check'

const semverKey = version => String(version ?? '').split('.').map(n => Number.parseInt(n, 10) || 0)

// 比较 a 是否比 b 新（仅支持 x.y.z 数字段；预发布段粗略按字典序排在正式版之后）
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
    const res = await fetch(`${REGISTRY_URL}dsh-studio`, { headers: { accept: 'application/json' } })
    if (res.ok === false) return null
    const meta = await res.json()
    const latest = meta?.['dist-tags']?.latest
    if (typeof latest !== 'string' || latest === '') return null
    const update = isNewerVersion(latest, currentVersion)
    const result = { latest, current: currentVersion, update }
    saveCache(result)
    return update ? result : null
  } catch {
    return null // 离线/源不可达：静默
  }
}
