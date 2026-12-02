export function fakeRes() {
  const res = { statusCode: 0, headers: null, body: '' }
  res.writeHead = (status, headers) => {
    res.statusCode = status
    res.headers = headers
  }
  res.end = data => {
    res.body = String(data ?? '')
  }
  return res
}

export function fakeCtx({ sessions = [] } = {}) {
  const registered = []
  const ctx = {
    webServer: { register: definition => registered.push(definition) },
    effect: (fn, label) => fn(),
    sessions: { list: () => sessions },
    logger: { error: () => {}, warn: () => {} },
  }
  return { registered, ctx }
}
