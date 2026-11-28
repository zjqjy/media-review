import packageMetadata from './package.json' with { type: 'json' }
import { EpisodeStore, InputError, ConflictError, NotFoundError, UnavailableError } from './lib/episode.js'
import { bootstrapStudio } from './lib/bootstrap.js'

export const name = packageMetadata.name
export const inject = ['webServer', 'sessions']

const PLUGIN_INFO = Object.freeze({ name: packageMetadata.name, version: packageMetadata.version, ok: true })
const MAX_BODY_BYTES = 256 * 1024

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readJson(req) {
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > MAX_BODY_BYTES) throw new InputError('请求内容过大')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new InputError('请求不是有效 JSON')
  }
}

export function apply(ctx) {
  const stores = new Map()
  const storeFor = cwd => {
    let store = stores.get(cwd)
    if (store === undefined) {
      store = new EpisodeStore(cwd)
      stores.set(cwd, store)
    }
    return store
  }
  // cwd 取会话工作区；多会话取第一个带 cwd 的。开发期可用 DSH_STUDIO_CWD 兜底。
  const resolveCwd = () => {
    for (const session of ctx.sessions?.list?.() ?? []) {
      const cwd = session?.header?.cwd ?? session?.cwd
      if (typeof cwd === 'string' && cwd.trim() !== '') return cwd
    }
    const fromEnv = process.env.DSH_STUDIO_CWD
    if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
    throw new UnavailableError('无法确定会话工作区 cwd：当前没有已选工作目录的会话（开发期可设环境变量 DSH_STUDIO_CWD 兜底）')
  }

  const infoHandler = (_req, res) => {
    sendJson(res, 200, PLUGIN_INFO)
  }

  const api = async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://dsh.local')
      const path = url.pathname
      if (path === '/studio/api/info' && req.method === 'GET') return sendJson(res, 200, PLUGIN_INFO)
      if (path === '/studio/api/episode' && req.method === 'GET') {
        return sendJson(res, 200, await storeFor(resolveCwd()).read())
      }
      if (path === '/studio/api/bootstrap' && req.method === 'GET') {
        const result = await bootstrapStudio(resolveCwd(), url.searchParams.get('md'))
        return sendJson(res, 200, { ok: true, episode: result.episode, canvas: result.canvas })
      }
      if (path === '/studio/api/annotations' && req.method === 'PUT') {
        const body = await readJson(req)
        const episode = await storeFor(resolveCwd()).write(body?.rev, ep => {
          ep.annotations = body?.annotations
        })
        return sendJson(res, 200, episode)
      }
      if (path === '/studio/api/canvas' && req.method === 'GET') {
        return sendJson(res, 200, await storeFor(resolveCwd()).readCanvas())
      }
      if (path === '/studio/api/canvas' && req.method === 'PUT') {
        await storeFor(resolveCwd()).saveCanvas(await readJson(req))
        return sendJson(res, 200, { ok: true })
      }
      return sendJson(res, 404, { error: '接口不存在' })
    } catch (error) {
      if (error instanceof NotFoundError && error.missingEpisode === true) {
        return sendJson(res, 404, { error: error.message, usage: 'GET /studio/api/bootstrap?md=<逐字稿相对路径>（相对会话工作区 cwd）' })
      }
      if (error instanceof InputError) return sendJson(res, 400, { error: error.message })
      if (error instanceof ConflictError) return sendJson(res, 409, { error: error.message })
      if (error instanceof NotFoundError) return sendJson(res, 404, { error: error.message })
      if (error instanceof UnavailableError) return sendJson(res, 503, { error: error.message })
      ctx.logger?.error?.(error instanceof Error ? error : new Error(String(error)))
      return sendJson(res, 500, { error: 'dsh-studio 数据暂时不可用' })
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/studio/api/info', handler: infoHandler }), 'studio: info')
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/studio/api', handler: api }), 'studio: api')
}
