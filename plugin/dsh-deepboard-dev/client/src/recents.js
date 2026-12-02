// 最近项目列表：localStorage 持久化，upsert 置顶、上限 10 条；storage 可注入便于测试。
const RECENTS_KEY = 'dsh-deepboard-dev:recents'
const RECENTS_LIMIT = 10

function defaultStorage() {
  return typeof window !== 'undefined' && window.localStorage !== undefined ? window.localStorage : undefined
}

function parseRecents(raw) {
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(item => item !== null && typeof item === 'object'
      && typeof item.cwd === 'string' && item.cwd.trim() !== '')
  } catch {
    return []
  }
}

export function readRecents(storage = defaultStorage()) {
  if (storage === undefined) return []
  try {
    return parseRecents(storage.getItem(RECENTS_KEY) ?? '[]')
  } catch {
    return []
  }
}

export function upsertRecent({ cwd, title }, storage = defaultStorage()) {
  if (typeof cwd !== 'string' || cwd.trim() === '') return readRecents(storage)
  const rest = readRecents(storage).filter(item => item.cwd !== cwd)
  const next = [{
    cwd,
    title: typeof title === 'string' && title.trim() !== '' ? title.trim() : cwd,
    openedAt: new Date().toISOString(),
  }, ...rest].slice(0, RECENTS_LIMIT)
  try {
    storage?.setItem?.(RECENTS_KEY, JSON.stringify(next))
  } catch { /* 隐私模式 */ }
  return next
}
