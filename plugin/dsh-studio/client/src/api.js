// cwd 约定：显式传入优先（打开的项目目录），缺省由 host 按会话工作区推断。
export async function fetchSkills() {
  const res = await fetch('/studio/api/skills')
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `技能清单读取失败（HTTP ${res.status}）`)
  return body
}

export async function fetchEpisode(cwd) {
  const url = cwd ? `/studio/api/episode?cwd=${encodeURIComponent(cwd)}` : '/studio/api/episode'
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(body.usage ? `${body.error}\n${body.usage}` : body.error ?? `episode 读取失败（HTTP ${res.status}）`)
    error.notFound = res.status === 404
    throw error
  }
  return body
}

export async function fetchCanvas(cwd) {
  const url = cwd ? `/studio/api/canvas?cwd=${encodeURIComponent(cwd)}` : '/studio/api/canvas'
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `canvas 读取失败（HTTP ${res.status}）`)
  return body
}

export async function putCanvas(doc, cwd) {
  const res = await fetch('/studio/api/canvas', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cwd ? { ...doc, cwd } : doc),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `canvas 保存失败（HTTP ${res.status}）`)
  return body
}

export async function postBootstrap({ cwd, mdPath, title }) {
  const res = await fetch('/studio/api/bootstrap', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      cwd,
      ...(mdPath ? { mdPath } : {}),
      ...(title ? { title } : {}),
    }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `初始化失败（HTTP ${res.status}）`)
  return body
}

export async function putAnnotations(rev, annotations, cwd) {
  const res = await fetch('/studio/api/annotations', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cwd ? { rev, annotations, cwd } : { rev, annotations }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(body.error ?? `批注保存失败（HTTP ${res.status}）`)
    error.conflict = res.status === 409
    throw error
  }
  return body
}

export async function postConversation({ cwd, conversation }) {
  const res = await fetch('/studio/api/conversations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cwd ? { cwd, conversation } : { conversation }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `会话绑定保存失败（HTTP ${res.status}）`)
  return body
}

export async function touchConversation({ cwd, id }) {
  const res = await fetch('/studio/api/conversations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cwd ? { cwd, touch: { id } } : { touch: { id } }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `会话活跃记录失败（HTTP ${res.status}）`)
  return body
}

export async function pickDirectory() {
  const res = await fetch('/studio/api/pick-directory', { method: 'POST' })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `无法打开目录对话框（HTTP ${res.status}）`)
  return body
}

export async function pickFile() {
  const res = await fetch('/studio/api/pick-file', { method: 'POST' })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `无法打开文件对话框（HTTP ${res.status}）`)
  return body
}

export async function pickAsset() {
  const res = await fetch('/studio/api/pick-asset', { method: 'POST' })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `无法打开素材对话框（HTTP ${res.status}）`)
  return body
}

export async function postImportScript({ cwd, mdPath, title }) {
  const res = await fetch('/studio/api/import-script', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...(cwd ? { cwd } : {}), mdPath, ...(title ? { title } : {}) }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `逐字稿导入失败（HTTP ${res.status}）`)
  return body
}
