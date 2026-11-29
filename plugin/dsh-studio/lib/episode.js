import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export class InputError extends Error {}
export class ConflictError extends Error {}
export class NotFoundError extends Error {}
export class UnavailableError extends Error {}

export const ANNOTATION_TYPES = ['删', '换', '评', '亮']
export const CARD_SOURCES = ['ai', 'human']
export const STAGE_STATES = ['locked', 'active', 'done', 'skipped']

// S11/M1 前的旧扁平批注（M4 口径：kind 英文四类 + rxx/quote/text）→ W3C body.type 中文四类的迁移映射
const LEGACY_TYPE_OF_KIND = { comment: '评', replace: '换', del: '删', highlight: '亮' }

// 旧扁平批注在读取时原位升级为 W3C 形状（episode.json 写回时自然落新形状）：
// rxx 'R03' → selector.start=3；quote → exact（引文回落凭据）；text → body.value；creator 记 legacy。
// 已是 W3C（带 target）的条目原样返回；其它形状不动，交给 validateEpisode 报中文错误。
export function normalizeAnnotation(item) {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return item
  if (item.target !== undefined) return item
  if (typeof item.rxx !== 'string') return item
  const start = Number.parseInt(item.rxx.replace(/^R/i, ''), 10)
  return {
    id: item.id,
    target: {
      artifactId: '',
      selector: {
        start: Number.isSafeInteger(start) && start > 0 ? start : 1,
        exact: typeof item.quote === 'string' ? item.quote : '',
        prefix: '',
        suffix: '',
      },
    },
    body: {
      type: LEGACY_TYPE_OF_KIND[item.kind] ?? '评',
      value: typeof item.text === 'string' ? item.text : '',
      created: typeof item.createdAt === 'string' ? item.createdAt : '',
      creator: 'legacy',
    },
    resolved: item.resolved === true,
  }
}

export function episodeFileOf(cwd) {
  return join(cwd, '.studio', 'episode.json')
}

export function canvasFileOf(cwd) {
  return join(cwd, '.studio', 'canvas.json')
}

export function defaultCanvas() {
  return { nodes: {}, edges: [], positions: {}, camera: { x: 0, y: 0, zoom: 1 } }
}

export function validateEpisode(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return ['episode 必须是对象']
  const errors = []
  if (value.version !== 1) errors.push('version 必须是 1')
  if (!Number.isSafeInteger(value.rev) || value.rev < 0) errors.push('rev 必须是非负整数')
  if (typeof value.title !== 'string' || value.title.trim() === '') errors.push('title 不能为空')
  const script = value.script
  if (script === null || typeof script !== 'object' || Array.isArray(script)) {
    errors.push('script 必须是对象')
  } else {
    if (typeof script.mdPath !== 'string') errors.push('script.mdPath 必须是文本')
    if (typeof script.sha256 !== 'string') errors.push('script.sha256 必须是文本')
    if (!Array.isArray(script.rows)) {
      errors.push('script.rows 必须是数组')
    } else {
      script.rows.forEach((row, index) => {
        const at = `script.rows[${index}]`
        if (row === null || typeof row !== 'object' || Array.isArray(row)) {
          errors.push(`${at} 必须是对象`)
          return
        }
        if (typeof row.no !== 'string' || row.no.trim() === '') errors.push(`${at}.no 不能为空`)
        if (typeof row.section !== 'string') errors.push(`${at}.section 必须是文本`)
        if (typeof row.voice !== 'string') errors.push(`${at}.voice 必须是文本`)
        if (typeof row.visual !== 'string') errors.push(`${at}.visual 必须是文本`)
        // 第四列「分镜」可选（S11/M1 script-blocks 捕获），存在时须为文本
        if (row.storyboard !== undefined && typeof row.storyboard !== 'string') errors.push(`${at}.storyboard 必须是文本`)
      })
    }
  }
  if (value.cards === null || typeof value.cards !== 'object' || Array.isArray(value.cards)) {
    errors.push('cards 必须是对象')
  } else {
    for (const [no, card] of Object.entries(value.cards)) {
      const at = `cards.${no}`
      if (card === null || typeof card !== 'object' || Array.isArray(card)) {
        errors.push(`${at} 必须是对象`)
        continue
      }
      if (!Number.isSafeInteger(card.rev) || card.rev < 1) errors.push(`${at}.rev 必须是正整数`)
      if (typeof card.design !== 'string') errors.push(`${at}.design 必须是文本`)
      if (!CARD_SOURCES.includes(card.source)) errors.push(`${at}.source 必须是 ai 或 human`)
      if (typeof card.updatedAt !== 'string' || card.updatedAt.trim() === '') errors.push(`${at}.updatedAt 不能为空`)
    }
  }
  if (!Array.isArray(value.annotations)) {
    errors.push('annotations 必须是数组')
  } else {
    // S11/M1 批注域：W3C Web Annotation 形状——{ id, target:{artifactId, selector:{start,exact,prefix,suffix}}, body:{type,value,created,creator}, resolved }
    // artifactId 空串=本期逐字稿；非空须指向 episode.artifacts 的产物 id（写入端点另做存在性校验）。
    value.annotations.forEach((item, index) => {
      const at = `annotations[${index}]`
      if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        errors.push(`${at} 必须是对象`)
        return
      }
      if (typeof item.id !== 'string' || item.id.trim() === '') errors.push(`${at}.id 不能为空`)
      const target = item.target
      if (target === null || typeof target !== 'object' || Array.isArray(target)) {
        errors.push(`${at}.target 必须是对象`)
      } else {
        if (typeof target.artifactId !== 'string') errors.push(`${at}.target.artifactId 必须是文本`)
        const selector = target.selector
        if (selector === null || typeof selector !== 'object' || Array.isArray(selector)) {
          errors.push(`${at}.target.selector 必须是对象`)
        } else {
          if (!Number.isSafeInteger(selector.start) || selector.start < 1) errors.push(`${at}.target.selector.start 必须是正整数（句号）`)
          if (typeof selector.exact !== 'string') errors.push(`${at}.target.selector.exact 必须是文本`)
          if (typeof selector.prefix !== 'string') errors.push(`${at}.target.selector.prefix 必须是文本`)
          if (typeof selector.suffix !== 'string') errors.push(`${at}.target.selector.suffix 必须是文本`)
        }
      }
      const body = item.body
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        errors.push(`${at}.body 必须是对象`)
      } else {
        if (!ANNOTATION_TYPES.includes(body.type)) errors.push(`${at}.body.type 必须是 删/换/评/亮 之一`)
        if (typeof body.value !== 'string') errors.push(`${at}.body.value 必须是文本`)
        if (typeof body.created !== 'string' || body.created.trim() === '') errors.push(`${at}.body.created 不能为空`)
        if (typeof body.creator !== 'string' || body.creator.trim() === '') errors.push(`${at}.body.creator 不能为空`)
      }
      if (typeof item.resolved !== 'boolean') errors.push(`${at}.resolved 必须是布尔值`)
    })
  }
  if (value.conversations !== undefined && value.conversations !== null) {
    const conversations = value.conversations
    if (!Array.isArray(conversations)) {
      errors.push('conversations 必须是数组')
    } else {
      conversations.forEach((item, index) => {
        const at = `conversations[${index}]`
        if (item === null || typeof item !== 'object' || Array.isArray(item)) {
          errors.push(`${at} 必须是对象`)
          return
        }
        if (typeof item.id !== 'string' || item.id.trim() === '') errors.push(`${at}.id 不能为空`)
        if (typeof item.sessionId !== 'string' || item.sessionId.trim() === '') errors.push(`${at}.sessionId 不能为空`)
        if (typeof item.title !== 'string') errors.push(`${at}.title 必须是文本`)
        if (typeof item.role !== 'string') errors.push(`${at}.role 必须是文本`)
        if (item.skill !== undefined && typeof item.skill !== 'string') errors.push(`${at}.skill 必须是文本`)
        if (typeof item.createdAt !== 'string') errors.push(`${at}.createdAt 必须是文本`)
        if (typeof item.lastActiveAt !== 'string') errors.push(`${at}.lastActiveAt 必须是文本`)
      })
    }
  }
  if (value.artifacts !== undefined && value.artifacts !== null) {
    const artifacts = value.artifacts
    if (!Array.isArray(artifacts)) {
      errors.push('artifacts 必须是数组')
    } else {
      artifacts.forEach((item, index) => {
        const at = `artifacts[${index}]`
        if (item === null || typeof item !== 'object' || Array.isArray(item)) {
          errors.push(`${at} 必须是对象`)
          return
        }
        if (typeof item.id !== 'string' || item.id.trim() === '') errors.push(`${at}.id 不能为空`)
        if (typeof item.kind !== 'string' || item.kind.trim() === '') errors.push(`${at}.kind 不能为空`)
        if (typeof item.title !== 'string') errors.push(`${at}.title 必须是文本`)
        if (typeof item.rel !== 'string' || item.rel.trim() === '') errors.push(`${at}.rel 不能为空`)
        if (typeof item.turn !== 'string' || item.turn.trim() === '') errors.push(`${at}.turn 不能为空`)
        // C9 谱系：derivedFrom 可选 string，存在时须为非空文本（指向同 episodes 里另一条产物 id）
        if (item.derivedFrom !== undefined && (typeof item.derivedFrom !== 'string' || item.derivedFrom.trim() === '')) {
          errors.push(`${at}.derivedFrom 必须是文本`)
        }
        // S13-T3 晋升标记：promotedFrom 可选 string（指向 02_AI产出 来源产物 id；晋升=copyFile 原件不动）
        if (item.promotedFrom !== undefined && (typeof item.promotedFrom !== 'string' || item.promotedFrom.trim() === '')) {
          errors.push(`${at}.promotedFrom 必须是文本`)
        }
        const origin = item.origin
        if (origin === null || typeof origin !== 'object' || Array.isArray(origin)) {
          errors.push(`${at}.origin 必须是对象`)
        } else {
          if (typeof origin.nodeId !== 'string') errors.push(`${at}.origin.nodeId 必须是文本`)
          if (typeof origin.session !== 'string') errors.push(`${at}.origin.session 必须是文本`)
        }
        if (typeof item.createdAt !== 'string' || item.createdAt.trim() === '') errors.push(`${at}.createdAt 不能为空`)
      })
    }
  }
  if (value.stages === null || typeof value.stages !== 'object' || Array.isArray(value.stages)) {
    errors.push('stages 必须是对象')
  } else {
    for (const [key, state] of Object.entries(value.stages)) {
      if (!STAGE_STATES.includes(state)) errors.push(`stages.${key} 必须是 locked/active/done/skipped 之一`)
    }
  }
  if (typeof value.promptTemplate !== 'string' || value.promptTemplate.trim() === '') errors.push('promptTemplate 不能为空')
  if (value.session !== undefined && value.session !== null) {
    const session = value.session
    if (typeof session !== 'object' || Array.isArray(session)) {
      errors.push('session 必须是对象或 null')
    } else {
      if (typeof session.id !== 'string' || session.id.trim() === '') errors.push('session.id 不能为空')
      if (typeof session.title !== 'string') errors.push('session.title 必须是文本')
    }
  }
  return errors
}

export function validateCanvas(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return ['canvas 必须是对象']
  const errors = []
  if (value.nodes === null || typeof value.nodes !== 'object' || Array.isArray(value.nodes)) {
    errors.push('nodes 必须是对象')
  } else {
    for (const [id, node] of Object.entries(value.nodes)) {
      const at = `nodes.${id}`
      if (node === null || typeof node !== 'object' || Array.isArray(node)) {
        errors.push(`${at} 必须是对象`)
        continue
      }
      if (typeof node.kind !== 'string' || node.kind.trim() === '') errors.push(`${at}.kind 不能为空`)
      for (const axis of ['x', 'y']) {
        if (node[axis] !== undefined && !Number.isFinite(node[axis])) errors.push(`${at}.${axis} 必须是数字`)
      }
    }
  }
  if (!Array.isArray(value.edges)) {
    errors.push('edges 必须是数组')
  } else {
    value.edges.forEach((edge, index) => {
      const at = `edges[${index}]`
      if (edge === null || typeof edge !== 'object' || Array.isArray(edge)) {
        errors.push(`${at} 必须是对象`)
        return
      }
      if (typeof edge.from !== 'string' || edge.from.trim() === '') errors.push(`${at}.from 不能为空`)
      if (typeof edge.to !== 'string' || edge.to.trim() === '') errors.push(`${at}.to 不能为空`)
      if (edge.seq !== undefined && !Number.isSafeInteger(edge.seq)) errors.push(`${at}.seq 必须是整数`)
      // C1.4 边注：note 可选 string（每路本路要求），存在时须为文本
      if (edge.note !== undefined && typeof edge.note !== 'string') errors.push(`${at}.note 必须是文本`)
    })
  }
  if (value.positions === null || typeof value.positions !== 'object' || Array.isArray(value.positions)) {
    errors.push('positions 必须是对象')
  } else {
    for (const [id, position] of Object.entries(value.positions)) {
      const at = `positions.${id}`
      if (position === null || typeof position !== 'object' || Array.isArray(position)) {
        errors.push(`${at} 必须是对象`)
        continue
      }
      for (const axis of ['x', 'y']) {
        if (!Number.isFinite(position[axis])) errors.push(`${at}.${axis} 必须是数字`)
      }
    }
  }
  if (value.guideDismissed !== undefined && typeof value.guideDismissed !== 'boolean') {
    errors.push('guideDismissed 必须是布尔值')
  }
  const camera = value.camera
  if (camera === null || typeof camera !== 'object' || Array.isArray(camera)) {
    errors.push('camera 必须是对象')
  } else {
    for (const key of ['x', 'y', 'zoom']) {
      if (!Number.isFinite(camera[key])) errors.push(`camera.${key} 必须是数字`)
    }
    if (Number.isFinite(camera.zoom) && camera.zoom <= 0) errors.push('camera.zoom 必须大于 0')
  }
  return errors
}

export async function saveJson(file, value) {
  await mkdir(dirname(file), { recursive: true })
  const temporaryFile = `${file}.${process.pid}.tmp`
  await writeFile(temporaryFile, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(temporaryFile, file)
}

export async function loadEpisode(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      const notFound = new NotFoundError('未初始化：先在会话里让我跑 studio 初始化')
      notFound.missingEpisode = true
      throw notFound
    }
    throw error
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new InputError(`episode.json 不是有效 JSON：${error.message}`)
  }
  // 旧扁平批注原位升级为 W3C 形状（写回时自然落新形状）；非数组保持原样交给校验报错
  if (Array.isArray(parsed.annotations)) parsed.annotations = parsed.annotations.map(normalizeAnnotation)
  const errors = validateEpisode(parsed)
  if (errors.length > 0) throw new InputError(`episode.json 校验失败：\n${errors.join('\n')}`)
  return parsed
}

export async function loadCanvas(file) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return defaultCanvas()
    throw error
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new InputError(`canvas.json 不是有效 JSON：${error.message}`)
  }
  const errors = validateCanvas(parsed)
  if (errors.length > 0) throw new InputError(`canvas.json 校验失败：\n${errors.join('\n')}`)
  return parsed
}

/** episode/canvas 进程内单写者：写操作经同一 promise 串行队列，episode 乐观 rev 防覆盖。 */
export class EpisodeStore {
  constructor(cwd) {
    this.cwd = cwd
    this.episodeFile = episodeFileOf(cwd)
    this.canvasFile = canvasFileOf(cwd)
    this.serial = Promise.resolve()
  }

  read() {
    return loadEpisode(this.episodeFile)
  }

  readCanvas() {
    return loadCanvas(this.canvasFile)
  }

  write(expectedRev, mutator) {
    const task = this.serial.then(async () => {
      const episode = await loadEpisode(this.episodeFile)
      if (!Number.isSafeInteger(expectedRev)) throw new InputError('写操作必须带 expectedRev（乐观版本号，取自最近一次读取的 rev）')
      if (expectedRev !== episode.rev) {
        const error = new ConflictError(`版本冲突：episode 当前 rev=${episode.rev}，提交基于 rev=${expectedRev}；请先重新读取最新内容再提交`)
        error.currentRev = episode.rev
        error.expectedRev = expectedRev
        throw error
      }
      mutator(episode)
      const errors = validateEpisode(episode)
      if (errors.length > 0) throw new InputError(errors.join('\n'))
      episode.rev += 1
      await saveJson(this.episodeFile, episode)
      return episode
    })
    this.serial = task.catch(() => {})
    return task
  }

  saveCanvas(patch) {
    const task = this.serial.then(async () => {
      const current = await loadCanvas(this.canvasFile)
      const next = { nodes: current.nodes, edges: current.edges, positions: current.positions, camera: current.camera }
      if (patch?.nodes !== undefined) next.nodes = patch.nodes
      if (patch?.edges !== undefined) next.edges = patch.edges
      if (patch?.positions !== undefined) next.positions = patch.positions
      if (patch?.camera !== undefined) next.camera = patch.camera
      if (patch?.guideDismissed !== undefined) next.guideDismissed = patch.guideDismissed
      else if (current.guideDismissed === true) next.guideDismissed = true
      const errors = validateCanvas(next)
      if (errors.length > 0) throw new InputError(errors.join('\n'))
      await saveJson(this.canvasFile, next)
      return next
    })
    this.serial = task.catch(() => {})
    return task
  }
}
