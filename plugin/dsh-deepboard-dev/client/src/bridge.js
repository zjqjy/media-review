// 会话桥与发 AI 组装：判定当前会话、prompt 队列直通、卡片/AI 元素的 prompt 模板。判定与 retain 语义照抄 synapse。
import { fetchFileText } from './api.js'

const SESSION_SOURCE = 'dsh-deepboard-dev'
export const NO_SESSION = '发送失败：没有正在打开的会话'
export const MAX_PROMPT = 4000
// S11/M1 批注域（W3C 形状）：body.type=中文四类；TYPE_TO_KIND 复用旧 anno-* 配色 class。
// KIND_LABEL 保留旧 kind 英文键 → 中文（迁移期兜底显示）。
export const TYPE_TO_KIND = { 删: 'del', 换: 'replace', 评: 'comment', 亮: 'highlight' }
export const KIND_LABEL = { comment: '评', replace: '换', del: '删', highlight: '亮' }
const FALLBACK_TEMPLATE = '给 R{no} 做画面设计…现有批注：{annotations}'

export function currentSession(ctx) {
  const snapshot = ctx?.sessions?.list?.getSnapshot?.()
  const session = Object.values(snapshot?.byId ?? {}).find(row => (row.retainedBy?.mainView ?? 0) > 0)
  return session === undefined ? null : { id: session.id, title: session.displayTitle, cwd: session.cwd ?? null }
}

// 发送目标：绑定的会话仍在 → 用绑定；绑定失效 → 回退当前会话；两者皆无 → null。
export function sessionTarget(ctx, boundSessionId) {
  const snapshot = ctx?.sessions?.list?.getSnapshot?.()
  const bound = typeof boundSessionId === 'string' && boundSessionId !== '' ? boundSessionId : null
  if (bound !== null && snapshot?.byId?.[bound] !== undefined) return { id: bound, fallback: false }
  const current = currentSession(ctx)
  if (current !== null) return { id: current.id, fallback: bound !== null }
  return null
}

// B13：发送后必须可感知——成功返回实际落点 { sessionId, fallback, queued }（target 会话正在
// 运行时 prompt 走 'queue' 排队，queued=true 让调用方提示「正在运行，排队处理中」），
// 失败照旧抛错（调用方 notify）。此前成功无任何反馈，排队/回退目标都静默=「发了没反应」。
export async function sendPrompt(ctx, text, { boundSessionId, onFallback } = {}) {
  const target = sessionTarget(ctx, boundSessionId)
  if (target === null) throw new Error(NO_SESSION)
  if (target.fallback && typeof onFallback === 'function') onFallback()
  const snapshot = ctx?.sessions?.list?.getSnapshot?.()
  const queued = snapshot?.byId?.[target.id]?.running === true
  let reference
  try {
    reference = ctx.sessions.retain(target.id, { source: SESSION_SOURCE })
    await reference.ready
  } catch {
    reference?.release()
    throw new Error(NO_SESSION)
  }
  try {
    const result = await reference.binding.session.prompt([{ type: 'text', text }], 'queue')
    if (!result.ok) throw new Error(result.error?.message ?? NO_SESSION)
  } finally {
    reference.release()
  }
  return { sessionId: target.id, fallback: target.fallback === true, queued }
}

// 批注摘要行（进 prompt / 列表面板同源）：[类] 说明；删/亮可免说明给占位。
// B15 颗粒度：exact 引文一并给（压缩空白+截 40，B2 教训——注入要压缩），AI 知道评的是哪段。
const ANNO_QUOTE_MAX = 40
export function annotationQuoteOf(annotation) {
  const quote = typeof annotation?.target?.selector?.exact === 'string'
    ? annotation.target.selector.exact.replace(/\s+/g, ' ').trim()
    : ''
  if (quote === '') return ''
  return quote.length > ANNO_QUOTE_MAX ? `${quote.slice(0, ANNO_QUOTE_MAX - 1)}…` : quote
}
export function formatAnnotation(annotation) {
  const type = typeof annotation?.body?.type === 'string' ? annotation.body.type : ''
  const value = typeof annotation?.body?.value === 'string' ? annotation.body.value.trim() : ''
  const quote = annotationQuoteOf(annotation)
  const head = `[${type || '评'}] ${value !== '' ? value : '（无说明）'}`
  return quote !== '' ? `${head}（针对：「${quote}」）` : head
}

// W3C 形状句号 → 本期逐字稿 Rxx（按 script.rows 顺序映射）；越界/非整数回 null
export function rxxOfStart(episode, start) {
  const rows = episode?.script?.rows ?? []
  if (!Number.isSafeInteger(start) || start < 1 || start > rows.length) return null
  return typeof rows[start - 1]?.no === 'string' ? rows[start - 1].no : null
}

// 本期逐字稿（artifactId=''）挂到指定镜头的未决批注：句号批注按句号映射回 Rxx（B15 起
// 画面设计批注 target.rxx 直指镜头）。产物批注（artifactId 非空）不挂镜头卡
export function pendingAnnotationsOf(episode, rxx) {
  return (episode?.annotations ?? []).filter(item => {
    if (item?.target?.artifactId !== '' || item?.resolved === true) return false
    // B15 设计引文批注：target.rxx 直指镜头卡
    if (typeof item?.target?.rxx === 'string' && item.target.rxx !== '') return item.target.rxx === rxx
    return rxxOfStart(episode, item?.target?.selector?.start) === rxx
  })
}

// 镜头卡批注列表面板数据源（含已解决）；rowsByNo 的键序=R 序（rows 顺序构建）；
// B15 设计引文批注（target.rxx）直接按镜头号匹配
export function annotationsOfRxx(list, rxx, rowsByNo = {}) {
  const noByStart = Object.keys(rowsByNo)
  return (Array.isArray(list) ? list : []).filter(item => {
    if (item?.target?.artifactId !== '') return false
    if (typeof item?.target?.rxx === 'string' && item.target.rxx !== '') return item.target.rxx === rxx
    const start = item?.target?.selector?.start
    return Number.isSafeInteger(start) && noByStart[start - 1] === rxx
  })
}

// ── S11/M2 挂回自动带批注：产物批注清单 → 本路要求 note ──

// 批注四类 → 图示（摘要行内联用，与 anno-* 配色/KIND_LABEL 同一套语义；mockup 定稿：亮=✨ 评=💬）
export const TYPE_GLYPH = { 删: '🗑', 换: '✏️', 评: '💬', 亮: '✨' }
// 摘要行总长上限：note 进 prompt 的输入块头（一行），超长截断保可读；全文始终在输入全貌浮层可见
const ANNO_NOTE_MAX = 200

// 指定产物上的未决批注（按句号升序）→「批注×N：S1✨钩子保留（针对：「xxx」）；S3💬表格停留加长到9s」。
// B15：每条带引文（annotationQuoteOf 截 40），AI 不用猜评的是哪段。artifactId 传空回 ''
//（本期逐字稿的批注挂在镜头卡正文「未决批注」里，不重复进本路要求）。
export function annotationsNoteOf(annotations, artifactId) {
  if (typeof artifactId !== 'string' || artifactId === '') return ''
  const rows = (Array.isArray(annotations) ? annotations : [])
    .filter(item => item?.target?.artifactId === artifactId && item?.resolved !== true)
    .map(item => ({
      start: item?.target?.selector?.start,
      type: typeof item?.body?.type === 'string' && item.body.type !== '' ? item.body.type : '评',
      value: typeof item?.body?.value === 'string' ? item.body.value.trim() : '',
      quote: annotationQuoteOf(item),
    }))
    .filter(item => Number.isSafeInteger(item.start) && item.start >= 1)
    .sort((a, b) => a.start - b.start)
  if (rows.length === 0) return ''
  const tailOf = item => (item.quote !== '' ? `${item.value}（针对：「${item.quote}」）` : item.value)
  const full = `批注×${rows.length}：${rows.map(item => `S${item.start}${TYPE_GLYPH[item.type] ?? TYPE_GLYPH.评}${tailOf(item)}`).join('；')}`
  return full.length <= ANNO_NOTE_MAX ? full : `${full.slice(0, ANNO_NOTE_MAX - 1)}…`
}

// 本路要求合成：用户手写的边注优先（在输入全貌浮层编辑过=已接管该路要求，批注清单不再叠加）；
// 边注为空时自动带批注清单（挂回那一刻批注自动变本路要求）。两条都空回 ''。
export function mergeWireNote(edgeNote, annoNote) {
  const edge = typeof edgeNote === 'string' ? edgeNote.trim() : ''
  if (edge !== '') return edge
  const anno = typeof annoNote === 'string' ? annoNote.trim() : ''
  return anno
}

// ── B5 产物文本预览划选批注：选区偏移与未决区间切分的纯函数（test/preview-anno.test.js）──
// 口径：预览正文划选 → selector.start=相对正文容器的字符偏移（1 起）、selector.exact=quote 引文
// （target 形状与 stage-view 的产物批注一致：artifactId+selector{start,exact,prefix,suffix}）。
// host 对 exact 非空的批注走「引文锚定模式」透传存储（句号模式照旧），client 侧按 quote 自校验。

// 选区 quote 规范化：压缩空白+去首尾+截 120（ShotNode 口播划选同口径）
export function normalizeQuote(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
}

// B5 复验 v2：产物预览划选专用——压缩空白+去首尾，**不截断**（大纲/AI 回复卡的大段划选
// 动辄几百字，截 120 会让高亮只落前 120 字跨度、其余「跳掉」；对位引擎是空白不敏感的，
// 全量 quote 照样定位）。ShotNode 口播划选保持截 120 旧口径不变。
export function normalizeQuoteFull(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

// 未决区间切分：text=预览正文纯文本（textContent 域），annotations=该产物的批注清单。
// B5 复验修正（多行选区全跳）：quote 是规范化文本（换行→空格、去首尾、截 120），与原文逐字比对
// 必然错位——改为**空白不敏感对位**：构建正文的规范化视图+原文位置映射，在视图里定位 quote 后
// 映射回原文 [rawStart, rawEnd] 供高亮包裹（换行差异/选区超 120 截断都不再跳）。
// 尽力而为语义：单条对位失败的条目单独跳过（其余照常标记）；重叠仍降级（返回 null 走列表模式）。
export function markSegmentsOf(text, annotations) {
  const source = String(text ?? '')
  // 规范化视图：压缩每段空白为单空格；posMap[i] = 规范化字符 i 对应的原文起始偏移（空白段映射到段首）
  const normalized = []
  const posMap = []
  let rawIndex = 0
  let pendingSpace = false
  while (rawIndex < source.length) {
    const ch = source[rawIndex]
    if (/\s/.test(ch)) {
      if (pendingSpace !== true && normalized.length > 0) { normalized.push(' '); posMap.push(rawIndex); pendingSpace = true }
      rawIndex += 1
      continue
    }
    normalized.push(ch)
    posMap.push(rawIndex)
    pendingSpace = false
    rawIndex += 1
  }
  const normText = normalized.join('')
  const normEndOf = normIndex => (normIndex < posMap.length ? posMap[normIndex] : source.length)
  const rows = (Array.isArray(annotations) ? annotations : []).map(item => {
    const start = item?.target?.selector?.start
    const quote = normalizeQuote(item?.target?.selector?.exact)
    if (!Number.isSafeInteger(start) || start < 1 || quote === '') return null
    // start 是原文 1 起偏移：映射到规范化视图里最近的锚点（空白差异容忍），向后找 quote 首匹配
    let anchor = 0
    for (let index = 0; index < posMap.length; index += 1) {
      if (posMap[index] >= start - 1) { anchor = index; break }
      anchor = index
    }
    const found = normText.indexOf(quote, anchor)
    if (found < 0) return null // 视图里找不到（quote 与正文完全不符）才放弃这一条
    const rawStart = posMap[found]
    const rawEnd = normEndOf(found + quote.length)
    return { id: typeof item?.id === 'string' ? item.id : '', quote, start: rawStart, end: rawEnd }
  })
  const valid = rows.filter(row => row !== null)
  if (valid.length === 0) return annotations.length > 0 ? null : []
  const segments = valid.sort((a, b) => a.start - b.start)
  for (let index = 1; index < segments.length; index += 1) {
    if (segments[index].start < segments[index - 1].end) return null // 重叠降级
  }
  return segments
}

// 尾部固定「项目目录：」行（AI 调 studio_* 工具的 cwd 依据），截断不吞掉该行。
function withProjectCwd(text, projectCwd) {
  const body = text.length > MAX_PROMPT ? text.slice(0, MAX_PROMPT) : text
  return typeof projectCwd === 'string' && projectCwd !== '' ? `${body}\n项目目录：${projectCwd}` : body
}

// ── B14 阶段边界（软约束）→ S17-D/R0-8 压缩成单行：当前活跃阶段+不越阶要求。与 host 硬门禁
//（write_card 非 cards 阶段直接拒绝）配套：prompt 层先讲清边界，host 层兜底拒绝。
export function stageBoundarySectionOf(stagePack) {
  const name = typeof stagePack?.name === 'string' && stagePack.name.trim() !== '' ? stagePack.name.trim() : ''
  if (name === '') return ''
  return `【阶段边界】当前活跃阶段：${name}。产出不越过该阶段（只产出该阶段及更早阶段的产物）；需要下一阶段产物时，提示用户在侧栏「阶段」列表点「进入下一阶段」，不要自行越阶产出。`
}

export function buildCardPrompt({ episode, row, card, annotations, projectCwd, stagePack = null, playbook = null, playbookName = '' }) {
  const template = typeof episode?.promptTemplate === 'string' && episode.promptTemplate.trim() !== ''
    ? episode.promptTemplate
    : FALLBACK_TEMPLATE
  const design = typeof card?.design === 'string' && card.design.trim() !== '' ? card.design : '（尚无设计，请从零设计）'
  const no = row?.no ?? ''
  const projectDir = typeof projectCwd === 'string' && projectCwd !== '' ? projectCwd : ''
  let text = template
    .replaceAll('{no}', no)
    .replaceAll('{voice}', row?.voice ?? '')
    .replaceAll('{design}', design)
    .replaceAll('{annotations}', annotations.map(formatAnnotation).join('\n'))
    .replaceAll('{cwd}', projectDir)
  text += `\n请用 studio_write_card 工具回写 ${no} 的画面设计`
  // S17-D 剧本注入（镜头卡发起同享）：绑包项目剧本为最高优先级段（全量，不压缩）
  const playbookSection = playbookSectionOf(playbook, playbookName)
  if (playbookSection !== '') text = `${playbookSection}\n\n${text}`
  // B14 阶段边界：与 AI 卡路径同源注入（S17-D 起单行压缩版）
  const boundary = stageBoundarySectionOf(stagePack)
  if (boundary !== '') text += `\n${boundary}`
  return withProjectCwd(text, projectCwd)
}

// AI 元素上游素材收集：容器节点展开成员（条目带容器标题前缀）；直连成员也带其容器前缀。
// C1：文本类素材经 /deepboard-dev/api/file 全文内联进 prompt（读失败回退路径行）；媒体给路径+类型说明。
// 返回 { perInput, promptMaterials, skipped }：perInput=输入全貌浮层每路一张卡的结构化内容，promptMaterials=prompt 素材行，同源组装。
// 扩展名集合导出复用：素材/产物节点按扩展名选预览形态（nodes.jsx）。
export const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
export const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm'])
export const AUDIO_EXTS = new Set(['.mp3', '.wav'])
export const TEXT_ASSET_EXTS = new Set(['.md', '.txt', '.markdown'])

// 媒体素材路径行的类型说明：AI 只拿到路径这一条信息，按类型提示它如何消费。
function mediaHintOf(ext) {
  if (IMAGE_EXTS.has(ext)) return '（图片素材：AI 收到的是路径，可用 Read 工具查看图片内容）'
  if (VIDEO_EXTS.has(ext)) return '（视频素材：AI 收到的是路径，无法直接读取画面内容）'
  if (AUDIO_EXTS.has(ext)) return '（音频素材：内容未内联。若需理解内容，先用 media skill 的转录工具（whisper）得到文字再看，不要凭路径猜内容）'
  return '（文件素材：AI 收到的是路径）'
}

// 素材绝对路径 → 项目内相对路径（/deepboard-dev/api/file 只收项目内相对路径）；不在项目下返回 null。
export function relPathUnder(cwd, assetPath) {
  if (typeof cwd !== 'string' || cwd === '' || typeof assetPath !== 'string' || assetPath === '') return null
  const norm = value => value.replace(/[\\/]+/g, '/').replace(/\/+$/, '')
  const dir = norm(cwd)
  const path = norm(assetPath)
  if (/^[a-z]:/i.test(path) === false && path.startsWith('/') === false) return path // 已是相对路径，直接用
  const isUnder = path.toLowerCase().startsWith(`${dir.toLowerCase()}/`)
  return isUnder === true ? path.slice(dir.length + 1) : null
}

// ── B2 拼包瘦身：文本类输入全文内联上限 ──
// 一句需求 + 上游大文本整篇内联（便签粘贴的长文/产物全文/文本素材）= 包裹几千字，用户体感
// 「一个需求为什么发这么多」。≤ 600 字照旧全文内联（便签要求/短文档零摩擦）；超出转 240 字
// 预览 + 指路行：产物/素材文本给 rel 文件路径（AI 需要时读文件），便签/文本卡指 studio_get_canvas
// 查询（host 摘要对便签/文本节点带 text 全文字段，按需拉取不占每轮包裹）。
export const INLINE_TEXT_LIMIT = 600
export const INLINE_PREVIEW_CHARS = 240
export function compactTextBody(text, readFullHint) {
  if (typeof text !== 'string' || text === '' || text.length <= INLINE_TEXT_LIMIT) return text
  const preview = `${text.slice(0, INLINE_PREVIEW_CHARS).trimEnd()}…`
  return `${preview}\n（全文约 ${text.length} 字未内联——${readFullHint}）`
}

export async function collectAiMaterials({ id, nodes, edges, episode, cwd }) {
  const all = nodes ?? []
  const groupsById = new Map(all.filter(node => node.type === 'group').map(node => [node.id, node]))
  const incoming = (edges ?? []).filter(edge => edge.target === id)
  const rowsByNo = Object.fromEntries((episode?.script?.rows ?? []).map(row => [row.no, row]))
  // describe：单来源 → { lines=prompt 素材行, kind/type 徽章, title=来源标题, body=输入全貌卡内容, isMedia }
  const describe = async (source, prefix) => {
    if (source?.type === 'shot') {
      const rxx = source.data?.rxx
      const card = episode?.cards?.[rxx] ?? null
      const pending = pendingAnnotationsOf(episode, rxx)
      const lines = [
        [
          `${prefix}[${rxx}] 口播：${rowsByNo[rxx]?.voice ?? '（无）'}`,
          `${prefix}画面设计：${typeof card?.design === 'string' && card.design.trim() !== '' ? card.design : '（尚无设计，请从零设计）'}`,
          pending.length > 0
            ? `${prefix}未决批注：\n${pending.map(formatAnnotation).join('\n')}`
            : `${prefix}未决批注：无`,
        ].join('\n'),
      ]
      return { lines, kind: '镜头', title: rxx ?? '镜头', body: lines[0], isMedia: false }
    }
    if (source?.type === 'deliverable') {
      const line = `${prefix}[${source.data?.rxx || '—'}] 成品段`
      return { lines: [line], kind: '成品段', title: source.data?.rxx || '成品段', body: line, isMedia: false }
    }
    if (source?.type === 'sticky' || source?.type === 'text') {
      const text = typeof source.data?.text === 'string' ? source.data.text.trim() : ''
      const badge = source.type === 'text' ? '文本' : '便签'
      // B2 瘦身：超长便签/文本转预览+指路（全文用 studio_get_canvas 查，host 摘要带节点全文）
      const body = compactTextBody(text, '需要全文时用 studio_get_canvas 工具查本画布节点文本')
      return {
        lines: [`${prefix}[${badge}] ${text === '' ? '（空）' : text.slice(0, 80)}`],
        kind: badge,
        title: text === '' ? '（空）' : text.slice(0, 30),
        body,
        isMedia: false,
      }
    }
    if (source?.type === 'asset') {
      const assetPath = typeof source.data?.path === 'string' ? source.data.path : ''
      const base = assetPath.split(/[\\/]/).pop() ?? ''
      const dot = assetPath.lastIndexOf('.')
      const ext = dot >= 0 ? assetPath.slice(dot).toLowerCase() : ''
      // A2 素材备注：非空时拼到素材路 body/行末尾（AI 与输入全貌浮层同源可见）
      const note = typeof source.data?.note === 'string' ? source.data.note.trim() : ''
      const noteSuffix = note !== '' ? `\n素材备注：${note}` : ''
      if (TEXT_ASSET_EXTS.has(ext)) {
        const rel = relPathUnder(cwd, assetPath)
        const content = await fetchFileText(cwd, rel) // rel 为 null（不在项目下）时直接回 null
        if (content !== null && content !== '') {
          // B2 瘦身：超长文本素材转预览+指路（rel 已确保非空，指针给项目内相对路径）
          const body = `${compactTextBody(content, `需要全文时读项目内文件 ${rel ?? assetPath}`)}${noteSuffix}`
          return {
            lines: [`${prefix}[素材] ${base} · 全文:\n${body}`],
            kind: '素材',
            title: base,
            body,
            isMedia: false,
          }
        }
        const line = `${prefix}[素材] ${base} · ${assetPath}（读取失败，仅路径）${noteSuffix}`
        return { lines: [line], kind: '素材', title: base, body: `${assetPath}${noteSuffix}`, isMedia: false }
      }
      const line = `${prefix}[素材] ${base} · ${assetPath}${mediaHintOf(ext)}${noteSuffix}`
      return { lines: [line], kind: '素材', title: base, body: `${assetPath}${noteSuffix}`, isMedia: true }
    }
    // 产物连回 AI 作输入（C9 输入复用）：文本/逐字稿产物全文内联（同文本素材通道）；媒体/文件给路径行。
    // S11/M2 挂回自动带批注：该产物上的未决批注按句号组成本路要求摘要（annoNote 随 perInput 出，
    // 组装时边注优先、批注清单兜底，见 mergeWireNote）。
    if (source?.type === 'artifact') {
      const artKind = typeof source.data?.art === 'string' ? source.data.art : ''
      const artTitle = typeof source.data?.title === 'string' && source.data.title !== '' ? source.data.title : '产物'
      const rel = typeof source.data?.rel === 'string' ? source.data.rel : ''
      const artifactEntry = (Array.isArray(episode?.artifacts) ? episode.artifacts : [])
        .find(item => item !== null && typeof item === 'object' && item?.rel === rel)
      const annoNote = annotationsNoteOf(episode?.annotations, typeof artifactEntry?.id === 'string' ? artifactEntry.id : '')
      const isTextArt = artKind === 'text' || artKind === 'transcript'
      const content = isTextArt && rel !== '' ? await fetchFileText(cwd, rel) : null
      if (content !== null && content.trim() !== '') {
        // B2 瘦身：超长文本产物转预览+指路（全文读产物文件，逐字稿类大文档不再整篇进包裹）
        const body = compactTextBody(content, `需要全文时读产物文件 ${rel}`)
        return {
          lines: [`${prefix}[上轮输出] ${artTitle} · 全文:\n${body}`],
          kind: '上轮输出',
          title: artTitle,
          body,
          isMedia: false,
          annoNote,
        }
      }
      const dot = rel.lastIndexOf('.')
      const ext = dot >= 0 ? rel.slice(dot).toLowerCase() : ''
      const line = `${prefix}[上轮输出] ${artTitle} · ${rel || '（无路径）'}${isTextArt ? '（读取失败，仅路径）' : mediaHintOf(ext)}`
      return { lines: [line], kind: '上轮输出', title: artTitle, body: rel || '（无路径）', isMedia: !isTextArt, annoNote }
    }
    return null
  }
  const perInput = []
  const promptMaterials = []
  let skipped = 0
  for (const edge of incoming) {
    const source = all.find(item => item.id === edge.source)
    if (source?.type === 'group') {
      const title = typeof source.data?.title === 'string' && source.data.title !== '' ? source.data.title : '容器'
      const lines = []
      for (const memberId of Array.isArray(source.data?.members) ? source.data.members : []) {
        const member = await describe(all.find(item => item.id === memberId), `[${title}] `)
        if (member === null) skipped += 1
        else lines.push(...member.lines)
      }
      if (lines.length === 0) continue
      promptMaterials.push(...lines)
      // edgeId：per-wire 本路要求（边注）按连线对齐的依据
      // N1 图卡：容器路带 sourceId（画布其余节点清单要排除直连输入）；容器非产物，无谱系
      perInput.push({ edgeId: edge.id, kind: '容器', title, body: lines.join('\n'), isMedia: false, sourceId: edge.source, lineage: '' })
      continue
    }
    const group = typeof source?.parentId === 'string' ? groupsById.get(source.parentId) : undefined
    const prefix = group !== undefined ? `[${group.data?.title ?? '容器'}] ` : ''
    const described = await describe(source, prefix)
    if (described === null) skipped += 1
    else {
      promptMaterials.push(...described.lines)
      // annoNote：产物批注摘要（S11/M2 挂回自动带），非产物路为 undefined——mergeWireNote 兼容
      // N1 图卡：每路带 sourceId 与产物谱系链（derivedFrom 上溯，如「v2←v1」；非产物路为空串）
      const sourceRel = source?.type === 'artifact' && typeof source.data?.rel === 'string' ? source.data.rel : ''
      perInput.push({
        edgeId: edge.id,
        kind: described.kind,
        title: described.title,
        body: described.body,
        isMedia: described.isMedia,
        sourceId: edge.source,
        lineage: sourceRel !== '' ? lineageChainOf(sourceRel, episode?.artifacts) : '',
        ...(described.annoNote !== undefined ? { annoNote: described.annoNote } : {}),
      })
    }
  }
  // N1 图卡段：发送前现拉的画布邻域快照（纯函数生成，随组装链一路带给 buildAiNodePrompt 与输入全貌浮层）
  const graphCard = buildGraphCard({
    nodeId: id,
    nodes: all,
    edges,
    perInput,
    artifacts: Array.isArray(episode?.artifacts) ? episode.artifacts : [],
  })
  return { perInput, promptMaterials, skipped, graphCard }
}

// ── N1 ② 图卡段：发送前现拉的画布邻域快照（纯函数，可单测）──

// 谱系链：产物 rel → episode.artifacts 条目沿 derivedFrom 上溯 → 「v2←v1」；未登记/无派生回 ''。
export function lineageChainOf(rel, artifacts) {
  if (typeof rel !== 'string' || rel === '') return ''
  const rows = (Array.isArray(artifacts) ? artifacts : []).filter(item => item !== null && typeof item === 'object')
  const entry = rows.find(item => item?.rel === rel)
  if (entry === undefined || typeof entry.id !== 'string' || entry.id === '') return ''
  const byId = new Map(rows.map(item => [item?.id, item]))
  const chain = [entry.id]
  let cursor = byId.get(typeof entry.derivedFrom === 'string' ? entry.derivedFrom : '')
  let guard = 0
  while (cursor !== undefined && typeof cursor.id === 'string' && chain.includes(cursor.id) === false && guard < 64) {
    chain.push(cursor.id)
    cursor = byId.get(typeof cursor.derivedFrom === 'string' ? cursor.derivedFrom : '')
    guard += 1
  }
  return chain.join('←')
}

const GRAPH_TYPE_LABEL = { shot: '镜头', ai: 'AI', deliverable: '成品段', sticky: '便签', text: '文本', asset: '素材', artifact: '产物', group: '容器' }

function collapseGraphText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

function graphBasenameOf(path) {
  return typeof path === 'string' && path !== '' ? path.split(/[\\/]/).pop() ?? '' : ''
}

// 节点标题（链上位置/其余清单的标题半边，统一短摘要口径）
function graphTitleOf(node) {
  const data = node?.data ?? {}
  switch (node?.type) {
    case 'shot': return typeof data.rxx === 'string' && data.rxx !== '' ? data.rxx : String(node?.id ?? '')
    case 'ai': return collapseGraphText(data.instruction).slice(0, 24) || '（无指令）'
    case 'deliverable': return typeof data.rxx === 'string' && data.rxx !== '' ? data.rxx : '—'
    case 'sticky':
    case 'text': return collapseGraphText(data.text).slice(0, 24) || '（空）'
    case 'asset': return graphBasenameOf(data.path) || '（无路径）'
    case 'artifact': return collapseGraphText(data.title) || '产物'
    case 'group': return collapseGraphText(data.title) || '容器'
    default: return String(node?.id ?? '')
  }
}

// 图卡段：邻域视角——①链上位置（上游 AI → 本卡 → 下游消费者一行）②每路输入 kind+标题+摘要
// （文本 200 字截断/媒体路径）+ 产物谱系（derivedFrom 链）③画布其余节点一行统计 + 指路 studio_get_canvas。
// 数据源=当前画布 nodes/edges + perInput（collectAiMaterials 产物，带 sourceId/lineage）；
// 本卡不在画布（空画布边界）回 ''，组装链跳过该段。
export function buildGraphCard({ nodeId, nodes, edges, perInput = [], artifacts = [] }) {
  const all = Array.isArray(nodes) ? nodes : []
  const self = all.find(node => node?.id === nodeId)
  if (self === undefined) return ''
  const byId = new Map(all.map(node => [node?.id, node]))
  const edgeList = (Array.isArray(edges) ? edges : []).filter(edge => edge !== null && typeof edge === 'object')
  const wires = Array.isArray(perInput) ? perInput : []
  // ①链上位置：上游=入边 source 里的 AI 卡；下游=出边目标列表（去重保序，自环不算）
  const upstreamAis = [...new Set(edgeList
    .filter(edge => edge?.target === nodeId && edge.source !== nodeId && byId.get(edge.source)?.type === 'ai')
    .map(edge => edge.source))]
  const downstream = [...new Set(edgeList
    .filter(edge => edge?.source === nodeId && edge?.target !== nodeId)
    .map(edge => edge.target))]
  const lines = [`【图卡】链上位置：${upstreamAis.length > 0 ? upstreamAis.join('、') : '（无上游 AI）'} → ${nodeId} → ${
    downstream.length > 0 ? downstream.map(id => `${id}·${graphTitleOf(byId.get(id))}`).join('、') : '（无下游）'}`]
  // ②每路输入一行：kind+标题 — 摘要（200 字截断）— 谱系（仅有派生链的产物路写）
  const inputLines = wires.map((wire, index) => {
    const summary = collapseGraphText(wire?.body)
    const lineage = typeof wire?.lineage === 'string' ? wire.lineage : ''
    return `${index + 1}. ${wire?.kind ?? '?'} · ${wire?.title ?? '?'} — ${summary.length > 200 ? `${summary.slice(0, 199)}…` : summary}${lineage !== '' ? ` — 谱系：${lineage}` : ''}`
  })
  if (inputLines.length === 0) lines.push('连线输入：（无）')
  lines.push(...inputLines)
  // ③画布其余节点：P37 瘦身——不再逐个列标题（节点越多包裹越肥），改一行类型统计 + 指路
  // studio_get_canvas（全貌按需查询，S12-R0-2 工具已可拉全图）。上下游邻域已在①单独列出。
  const mentioned = new Set([nodeId, ...upstreamAis, ...downstream, ...wires.map(wire => wire?.sourceId).filter(Boolean)])
  const rest = all.filter(node => node?.id !== undefined && mentioned.has(node.id) === false)
  const byType = new Map()
  for (const node of rest) {
    const label = GRAPH_TYPE_LABEL[node?.type] ?? '其它'
    byType.set(label, (byType.get(label) ?? 0) + 1)
  }
  const statText = [...byType.entries()].map(([label, count]) => `${label}×${count}`).join(' · ')
  lines.push(`画布其余节点：共 ${rest.length} 个（${statText === '' ? '无' : statText}）；全貌用 studio_get_canvas 查询，勿凭记忆猜`)
  return lines.join('\n')
}

// ── S12-R0-3 阶段资产包段 → S17-D/R0-8 压缩成指路行（B20：资产包退出 prompt 常驻位）──
// 发送只带两行：阶段名+阶段说明首句（保持阶段语境）+ 指路（产物规范/常见歧义全文用
// studio_get_episode 自取——host 已在响应里带 stagePack 字段，指路是真实可用的契约）。
// 意图优先原则压缩进括号行。B2 砍过的术语表/该连的图维持不进包裹。
function stagePackSectionOf(stagePack) {
  if (stagePack === null || stagePack === undefined || typeof stagePack !== 'object') return ''
  const name = typeof stagePack.name === 'string' && stagePack.name.trim() !== '' ? stagePack.name.trim() : '通用'
  const desc = typeof stagePack.desc === 'string' ? stagePack.desc.trim() : ''
  // 首句=第一个句号前（无句号取前 60 字），保持阶段语境又不整段搬运
  const dot = desc.indexOf('。')
  const firstSentence = dot > 0 ? desc.slice(0, dot + 1) : (desc.length > 60 ? `${desc.slice(0, 59)}…` : desc)
  const lines = [`【阶段资产包 · ${name}】${firstSentence !== '' ? firstSentence : '（阶段说明见 studio_get_episode 的 stagePack 字段）'}`]
  lines.push('（产物规范/常见歧义全文用 studio_get_episode 查询 stagePack 字段；意图优先：用户指令或本路要求已明确任务时以其为准）')
  return lines.join('\n')
}

// ── S17-D 工作流剧本段（playbook，最高优先级段）：绑包项目 AI 发起时注入 prompt 最顶 ──
// {skill}=引用现成技能（优先形态，AI 按技能流程执行）；{inline}=内联剧本原文。
// 剧本是工作流定义而非上下文——任何形态都全量进发送（R0-3/R0-8：剧本不压缩）。
export function playbookSectionOf(playbook, packName = '') {
  if (playbook === null || playbook === undefined || typeof playbook !== 'object') return ''
  const title = typeof packName === 'string' && packName.trim() !== '' ? packName.trim() : '工作流包'
  const skill = typeof playbook.skill === 'string' ? playbook.skill.trim() : ''
  const inline = typeof playbook.inline === 'string' ? playbook.inline.trim() : ''
  if (skill !== '') {
    return `【工作流剧本 · ${title}】处理本任务时优先按技能 ${skill} 的流程执行——该技能是本项目绑定工作流包声明的推进剧本；技能不可用时如实说明并按通用方式完成，不要自创流程。`
  }
  if (inline !== '') {
    return `【工作流剧本 · ${title}】处理本任务时按以下剧本执行（项目绑定工作流包声明）：\n${inline}`
  }
  return ''
}

// S17-D/R0-8 图卡压缩：全貌→两行（首行=链上位置、末行=其余节点统计+指路）。中间的每路输入
// 明细与结构化路径的【输入N】块重复（扁平路径素材行也带 kind+标题），发送不再重复搬运；
// 全貌视角由输入全貌浮层与 studio_get_canvas 承担。
function graphCardCompactOf(graphCard) {
  if (typeof graphCard !== 'string' || graphCard === '') return ''
  const lines = graphCard.split('\n').filter(line => line.trim() !== '')
  if (lines.length === 0) return ''
  if (lines.length === 1) return lines[0]
  return `${lines[0]}\n${lines[lines.length - 1]}`
}

// S16-D 能力挂载注入行：挂载技能（【技能】可用技能）+ 能力包（【能力包】名称：描述）各一行，
// 位置=技能段之后——让 AI 知道自己挂着什么能力。坏项跳过；无描述/提示省略冒号段；空数组零行。
function capabilityLinesOf(attachedSkills, attachedPacks) {
  const lines = []
  for (const row of Array.isArray(attachedSkills) ? attachedSkills : []) {
    if (row === null || typeof row !== 'object' || typeof row.id !== 'string' || row.id === '') continue
    lines.push(typeof row.hint === 'string' && row.hint !== ''
      ? `【技能】处理本任务时可用技能 ${row.id}：${row.hint}`
      : `【技能】处理本任务时可用技能 ${row.id}`)
  }
  for (const row of Array.isArray(attachedPacks) ? attachedPacks : []) {
    if (row === null || typeof row !== 'object' || typeof row.name !== 'string' || row.name === '') continue
    lines.push(typeof row.description === 'string' && row.description !== ''
      ? `【能力包】${row.name}：${row.description}`
      : `【能力包】${row.name}`)
  }
  return lines
}

// ── S17-D/R0-8：【阶段推荐】行退出 prompt（S16-E 的组包提示行退役）——推荐回归视觉层
//（palette ⭐ 徽章，recommendedPacksOf 仍在 lib/stage_packs.js 供 palette 使用）。
// prompt 里推荐行对 AI 无行动价值、对人是预览噪音，B20 点名瘦身对象。

// 组装 AI 卡 prompt（S17-D/R0-8 分层新契约）。两条素材通道：
// - wires（结构化，C1.4 边注）：每路 { kind, title, body, note } → 【输入N · 类型 · 标题 · 本路要求:xxx】块；
// - materials（扁平行，旧口径）：兼容镜头卡等无连线路径与既有测试。
// 分层口径（B20 验收）：必需层（剧本/总要求/技能/输入块/回写定位）永远全量；
// 上下文层压缩——图卡=链上位置+统计两行（明细在输入块里不重复）、阶段资产包=两行指路
//（全文 studio_get_episode 的 stagePack 自取）、阶段边界=单行、【阶段推荐】行整体退出
// prompt（视觉推荐在 palette ⭐ 徽章）；既有产物维持 recent-5+指路。
// S17-D 剧本注入：playbook（绑定包声明）为最高优先级段，置于最顶（全量不压缩）。
// S16-D 能力挂载：attachedSkills/attachedPacks（assembleAiNode 反查清单后的 {id,hint}/{name,description}）
// 在技能段之后注入【技能】/【能力包】行，让 AI 知道卡上挂着什么能力。
export function buildAiNodePrompt({
  instruction, materials = [], wires = [], skipped, projectCwd, skill, stagePack = null, sourceNodeId = '', artifacts = [], graphCard = '',
  attachedPacks = [], attachedSkills = [], playbook = null, playbookName = '',
}) {
  const structured = Array.isArray(wires) && wires.length > 0
  const capLines = capabilityLinesOf(attachedSkills, attachedPacks)
  const playbookSection = playbookSectionOf(playbook, playbookName)
  const graphSection = graphCardCompactOf(graphCard)
  let text
  if (structured) {
    // 结构化口径：【剧本】+【图卡·压缩】+【总要求】+ 每路输入块；无本路要求的路不写「本路要求」小节。
    const sections = []
    if (playbookSection !== '') sections.push(playbookSection)
    if (graphSection !== '') sections.push(graphSection)
    if (instruction !== '') sections.push(`【总要求】${instruction}`)
    if (skill !== null && skill !== undefined && typeof skill.id === 'string' && skill.id !== '') {
      sections.push(typeof skill.hint === 'string' && skill.hint !== ''
        ? `【技能指令】处理本任务时使用技能 ${skill.id}：${skill.hint}`
        : `【技能指令】处理本任务时使用技能 ${skill.id}`)
    }
    if (capLines.length > 0) sections.push(capLines.join('\n'))
    const blocks = wires.map((wire, index) => {
      const note = typeof wire.note === 'string' && wire.note.trim() !== '' ? wire.note.trim() : ''
      const head = `【输入${index + 1} · ${wire.kind} · ${wire.title}${note !== '' ? ` · 本路要求:${note}` : ''}】`
      return `${head}\n${wire.body}`
    })
    if (blocks.length > 0) sections.push(blocks.join('\n\n'))
    if (skipped > 0) sections.push('（未知节点已略过）')
    text = sections.join('\n\n')
  } else {
    const list = materials.map((item, index) => `${index + 1}. ${item}`)
    // 剧本最高优先级段在最顶；图卡压缩段在指令文本之前（扁平路径同口径）
    text = playbookSection !== '' ? `${playbookSection}\n\n${instruction}` : instruction
    if (graphSection !== '') text = `${graphSection}\n\n${text}`
    if (skill !== null && skill !== undefined && typeof skill.id === 'string' && skill.id !== '') {
      text += typeof skill.hint === 'string' && skill.hint !== ''
        ? `\n【技能指令】处理本任务时使用技能 ${skill.id}：${skill.hint}`
        : `\n【技能指令】处理本任务时使用技能 ${skill.id}`
    }
    for (const line of capLines) text += `\n${line}`
    if (list.length > 0) {
      text += `\n\n引用素材（按连线顺序）：\n${list.join('\n')}`
      if (skipped > 0) text += '\n（未知节点已略过）'
    }
  }
  // S12-R0-3 阶段资产包 → S17-D 两行指路版（全文 studio_get_episode 自取）；未传包不生成该段。
  const stagePackSection = stagePackSectionOf(stagePack)
  if (stagePackSection !== '') text += `\n\n${stagePackSection}`
  // B14 阶段边界（软约束）：产出不越过当前活跃阶段——host write_card 硬门禁的 prompt 层前哨
  const boundary = stageBoundarySectionOf(stagePack)
  if (boundary !== '') text += `\n\n${boundary}`
  if (sourceNodeId !== '') {
    text += `\n【回写定位】本轮处理发起自画布元素 ${sourceNodeId}：调用 studio_write_card / studio_write_artifact 时传 sourceNodeId="${sourceNodeId}"，产物会自动连线到发起元素。`
  }
  // C9 谱系：既有产物清单——P37 瘦身：只列最近 5 个（AI 迭代最常改最近产物）+ 统计行 + 指路
  // （改写/换说法/扩写传 sourceArtifactId 关联上游；更早的 id 用 studio_get_canvas 查询）。
  const artifactRowsSource = (Array.isArray(artifacts) ? artifacts : [])
    .filter(item => item !== null && typeof item === 'object' && typeof item.id === 'string' && item.id !== '')
  if (artifactRowsSource.length > 0) {
    const RECENT_MAX = 5
    const recent = artifactRowsSource.slice(-RECENT_MAX)
    const recentRows = recent.map(item => `${item.id} · ${item.title}(${item.turn})`)
    const more = artifactRowsSource.length - recent.length
    const moreLine = more > 0 ? `\n…更早 ${more} 个（id/标题用 studio_get_episode 或 studio_get_canvas 查询）` : ''
    text += `\n\n既有产物：共 ${artifactRowsSource.length} 个，最近 ${recent.length} 个（改写/换说法/扩写传 sourceArtifactId=<其 id> 关联上游）：\n${recentRows.join('\n')}${moreLine}`
  }
  return withProjectCwd(text, projectCwd)
}

// ── C2 迷你流数据通道（retain 快照，retain/release 在此配对，调用方无需关心） ──
// 2026-11-29 rc.5 实探结论：getSnapshot() 顶层只有运行态/错误态（sessionId/pendingSubmissions/
// running/subagent/removed/openState/openError/hasMore/historyWasPartial/loadingOlder/
// historyLoadStatus/promptError/blank/lastAgentError/promptAttempted/awaitingFirstTurn），
// 无消息历史；最近回复走 projections.rows 的 turnOutline 投影（host 截 120 字/条，一行够用）。

// 首行截取：turnOutline 的 prompt/response 取第一行作摘要。
function firstLineOf(text) {
  return typeof text === 'string' && text.trim() !== '' ? text.trim().split(/\r?\n/)[0] : ''
}

// 卡上迷你流：运行态 + 失败态 + 最新回复一行。读失败回 null（卡上保持现状不炸）。
export async function sessionMiniFlow(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return null
  let reference
  try {
    reference = ctx.sessions.retain(sessionId, { source: SESSION_SOURCE })
    await reference.ready
  } catch {
    reference?.release()
    return null
  }
  try {
    const session = reference.binding?.session
    const snapshot = session?.getSnapshot?.() ?? {}
    const outline = session?.projections?.rows?.get?.('turnOutline')?.value
    const last = Array.isArray(outline) && outline.length > 0 ? outline[outline.length - 1] : null
    return {
      running: snapshot.running === true,
      // 快照可判失败：promptError / lastAgentError 非空字符串即红点
      failed: (typeof snapshot.promptError === 'string' && snapshot.promptError !== '')
        || (typeof snapshot.lastAgentError === 'string' && snapshot.lastAgentError !== ''),
      lastReply: firstLineOf(last?.response),
      lastPrompt: firstLineOf(last?.prompt),
      lastTurn: typeof last?.turn === 'number' ? last.turn : null,
    }
  } catch {
    return null
  } finally {
    reference.release()
  }
}

// 「本轮对话」抽屉：同一 retained binding 的 events.readPage() 折叠 user/assistant 消息全文
// （user/message→data.content[{type:'text',text}]；assistant/message→data.message.content）。
// turn 取到当前为止 turn/start 事件的序号；失败抛错（抽屉给「在会话中打开」降级引导）。
export async function readConversation(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') throw new Error('会话未绑定')
  let reference
  try {
    reference = ctx.sessions.retain(sessionId, { source: SESSION_SOURCE })
    await reference.ready
  } catch {
    reference?.release()
    throw new Error('会话不可用')
  }
  try {
    const session = reference.binding?.session
    const snapshot = session?.getSnapshot?.() ?? {}
    const page = await session.events.readPage()
    const messages = []
    let turn = 0
    for (const record of page?.records ?? []) {
      const event = record?.event
      if (event?.type === 'turn/start') { turn += 1; continue }
      if (event?.type !== 'user/message' && event?.type !== 'assistant/message') continue
      const content = event.type === 'user/message' ? event.data?.content : event.data?.message?.content
      const text = (Array.isArray(content) ? content : [])
        .filter(item => item?.type === 'text' && typeof item.text === 'string')
        .map(item => item.text)
        .join('\n')
        .trim()
      if (text === '') continue // 纯工具调用 step 无文本消息，跳过
      messages.push({ role: event.type === 'user/message' ? 'user' : 'assistant', text, turn, time: event.time ?? null })
    }
    return { messages, running: snapshot.running === true }
  } finally {
    reference.release()
  }
}

// 本轮过滤：优先取「最近一次画布发起的 prompt 之后」（time >= 画布发送时刻）；
// 无记录（页面刷新后）回退最后一个 turn。
export function thisRoundMessages(messages, sinceTs) {
  const rows = Array.isArray(messages) ? messages : []
  if (rows.length === 0) return []
  if (typeof sinceTs === 'number' && sinceTs > 0) {
    const sliced = rows.filter(item => typeof item.time === 'number' && item.time >= sinceTs)
    if (sliced.length > 0) return sliced
  }
  const maxTurn = rows.reduce((acc, item) => (typeof item.turn === 'number' && item.turn > acc ? item.turn : acc), 0)
  return rows.filter(item => item.turn === maxTurn)
}
