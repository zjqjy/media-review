export async function fetchEpisode() {
  const res = await fetch('/studio/api/episode')
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.usage ? `${body.error}\n${body.usage}` : body.error ?? `episode 读取失败（HTTP ${res.status}）`)
  return body
}

export async function fetchCanvas() {
  const res = await fetch('/studio/api/canvas')
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `canvas 读取失败（HTTP ${res.status}）`)
  return body
}

export async function postBootstrap({ cwd, mdPath, title }) {
  const res = await fetch('/studio/api/bootstrap', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(title ? { cwd, mdPath, title } : { cwd, mdPath }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `初始化失败（HTTP ${res.status}）`)
  return body
}

export async function putCanvas(doc) {
  const res = await fetch('/studio/api/canvas', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(doc),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `canvas 保存失败（HTTP ${res.status}）`)
  return body
}

export async function putAnnotations(rev, annotations) {
  const res = await fetch('/studio/api/annotations', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ rev, annotations }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(body.error ?? `批注保存失败（HTTP ${res.status}）`)
    error.conflict = res.status === 409
    throw error
  }
  return body
}
