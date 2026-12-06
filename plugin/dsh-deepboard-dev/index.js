import packageMetadata from './package.json' with { type: 'json' }
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, rename, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { EpisodeStore, InputError, ConflictError, NotFoundError, UnavailableError } from './lib/episode.js'
import { ARTIFACTS_ROOT, assertProjectDir, bootstrapStudio, initStudio, resolveScriptFile, STAGE_KEYS } from './lib/bootstrap.js'
import { planArtifactNodes, planDerivedArtifactSlots, planShotNodes } from './lib/artifacts.js'
import { parseScriptMd, scriptBlocksFromMd, scriptBlocksFromRows } from './lib/script_md.js'
import { applyScriptOp, migrateRemap } from './lib/script_ops.js'
import { lineDiff } from './lib/diff.js'
import { pickDirectory } from './lib/pick_directory.js'
import { pickAnyFile, pickAsset, pickFile } from './lib/pick_file.js'
import { displayKindOf } from './lib/artifact_kind.js'
import { assetLayerOf, organizeTargetCategoryOf, promoteDestWhitelist, RAW_ASSETS_ROOT } from './lib/asset_organizer.js'
import { emTitleOf, readEmSummary } from './lib/em_summary.js'
import { listKbCards, readKbCard, resolveKbVault } from './lib/kb_vault.js'
import { listPacks } from './lib/packs.js'
import {
  clearPackBinding, hasMediaTrace, parseStageStateDoc, readStageStateText, resolvePackBinding,
  writePackBinding, writeStageState,
} from './lib/pack_binding.js'
import { advanceStageStates, initialStageStatesOf } from './lib/pack_stages.js'
import { MEDIA_PACK_ID } from './lib/pack_manifest.js'
import { STAGE_PACKS, stagePackOf } from './lib/stage_packs.js'

export const name = packageMetadata.name
export const inject = ['webServer', 'sessions']

const PLUGIN_INFO = Object.freeze({ name: packageMetadata.name, version: packageMetadata.version, ok: true })
const MAX_BODY_BYTES = 256 * 1024
// S15-A 剪贴板上传上限：截图/文件粘贴 20MB（超限 413，client 侧先行提示）
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024
// S15-B 更新自检源：私有源 packument（host 侧 fetch 免浏览器 CSP/CORS——client 页面跨域 fetch 私有源
// 会被页面安全策略拦掉，表现为「检查不到新版本」；走同源代理端点彻底绕开）。
// P39：包名改 scoped（@embedai/dsh-studio）——非 scoped 的 dsh-studio 在公共 npm 被占位（0.0.1），
// 客户端 pnpm 缓存/解析边路场景会混入占位包，scoped 名从根源隔离。
// P41（2026-12-02）：canvas-core 开发线临时包名 dsh-deepboard-dev——与正式线 dsh-deepboard（feature/dsh-studio
// 分支）并行安装互不串台（entry id/localStorage 键前缀/更新源全隔离）；合并回正式线时整体摘掉 -dev 后缀。
// P41b：API 前缀同步隔离 /studio/api→/deepboard-dev/api（webServer 注册仅两处 exact+prefix，其余为 handler
// 内 path 判断）；studio_* 工具走 tools.register 不经 HTTP，零牵连——两插件可在同一 DSH profile 同时启用。
// 更新自检指向私有源同名包（未发布→404→静默无更新提示，属预期行为）。
const REGISTRY_PACKUMENT_URL = 'https://npm.embedai.top/dsh-deepboard-dev'
// B12 镜头操作回执提示：画布增删调序是工作态，不回写逐字稿源 md（重导入 md 会覆盖）
const SCRIPT_OP_NOTE = '镜头调整只进工作台（episode.json），不回写逐字稿源 md；重新导入 md 会以源文件为准覆盖本次调整'
// B17 行编辑回执提示：与镜头操作同款工作态口径——用户直改口播/画面/分镜也不回写源 md
const ROW_EDIT_NOTE = '行编辑只进工作台（episode.json），不回写逐字稿源 md；重新导入 md 会以源文件为准覆盖本次编辑'
// B17 行编辑可改字段：voice/visual=逐字稿行字段；design=脚本卡 cards[no].design（分镜列）
const ROW_EDIT_FIELDS = ['voice', 'visual', 'design']

// 内置技能注册表（MVP 代码默认值，不做用户配置覆盖）。
const BUILTIN_SKILLS = Object.freeze([
  { id: 'media:aigen', label: 'AI 生图（aigen）', hint: '火山 Seedream 生成插画/贴纸/封面配图，先单张验画风再批量' },
  { id: 'media:cards', label: '录屏卡（cards）', hint: 'HTML 插播信息卡/分步卡，oil-cover 视觉体系' },
  { id: 'media:motion', label: '纯动画（motion）', hint: 'Remotion 纯动画素材直出（shotcraft 卡库）' },
  { id: 'media:cut', label: '剪辑粗剪（cut）', hint: '三层漏斗粗剪：静音压缩→转录初选→剪映草稿' },
  { id: 'media:cover', label: '封面（cover）', hint: '成片三画幅封面直出（B站/竖屏/横屏）' },
  { id: 'media:publish', label: '发布（publish）', hint: '小红书/B站/抖音三平台自动发布' },
  { id: 'media:blog', label: '图文分发（blog）', hint: '博客图文教程 + 公众号草稿' },
  { id: 'media:review', label: '复盘（review）', hint: '三平台合参归因 + 改进实验写回' },
])

// 媒体静态服务白名单：扩展名 → mime，名单外一律拒绝。
const MIME_BY_EXT = Object.freeze({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.md': 'text/markdown',
  // 主审解禁(B1 审阅):文本类素材全文内联需要 .txt/.markdown 可经 /deepboard-dev/api/file 读取
  '.txt': 'text/plain', '.markdown': 'text/markdown',
  // P34 网页产物：html 直渲染（iframe src 指向本端点，Content-Type 必须 text/html 浏览器才渲染）
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
})

const plainObject = (properties, required) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
const objectOutput = render => ({ schema: { type: 'object', additionalProperties: true }, render })

function currentStageOf(stages) {
  const entries = Object.entries(stages ?? {})
  return (entries.find(([, state]) => state === 'active') ?? entries[0])?.[0] ?? 'cards'
}

// 画布缺镜头卡时补建（幂等：已有节点只纠正 kind/rxx，坐标不动）。
async function ensureShotNodes(store, rowNos, sourceNodeId) {
  const canvas = await store.readCanvas()
  const missing = rowNos.filter(no => canvas.nodes[no] === undefined)
  const nextNodes = { ...canvas.nodes }
  for (const no of rowNos) {
    const existing = nextNodes[no]
    if (existing !== undefined) {
      if (existing.kind !== 'script_card' || existing.rxx !== no) {
        nextNodes[no] = { ...existing, kind: 'script_card', rxx: no }
      }
      continue
    }
    nextNodes[no] = { kind: 'script_card', rxx: no }
  }
  if (missing.length > 0) {
    const plan = planShotNodes({ nodes: canvas.nodes, rowNos: missing, sourceNodeId })
    for (const [no, position] of Object.entries(plan)) nextNodes[no] = { ...nextNodes[no], ...position }
  }
  await store.saveCanvas({ nodes: nextNodes })
}

// ── B12 画布镜头卡同步：镜头操作（插入/调序）后按精确映射改卡 ──
// 镜头卡 id=镜头编号（kind='script_card'），映射换 id+rxx；边的 from/to、遗留 positions、
// 容器 members 里的镜头引用同步跟改。insert-after 另补建一张新镜头卡（cards 无键自然「未设计」，
// 落位=参照行卡右侧 planShotNodes 同款碰撞口径；画布没镜头卡时落最右新列）。
async function syncShotNodesForOp(store, { remap, createdNo, afterNo }) {
  const canvas = await store.readCanvas()
  const remappedOf = id => (remap instanceof Map && remap.has(id) ? remap.get(id) : null)
  const nextNodes = {}
  for (const [id, node] of Object.entries(canvas.nodes ?? {})) {
    if (node === null || typeof node !== 'object') {
      nextNodes[id] = node
      continue
    }
    if (node.kind === 'script_card') {
      const newId = remappedOf(id) ?? remappedOf(node.rxx) ?? id
      nextNodes[newId] = { ...node, rxx: newId }
      continue
    }
    if (node.kind === 'group' && Array.isArray(node.members)) {
      nextNodes[id] = { ...node, members: node.members.map(member => remappedOf(member) ?? member) }
      continue
    }
    nextNodes[id] = node
  }
  const nextEdges = (Array.isArray(canvas.edges) ? canvas.edges : []).map(edge => {
    if (edge === null || typeof edge !== 'object') return edge
    const from = remappedOf(edge.from) ?? edge.from
    const to = remappedOf(edge.to) ?? edge.to
    return from === edge.from && to === edge.to ? edge : { ...edge, from, to }
  })
  const nextPositions = {}
  for (const [id, position] of Object.entries(canvas.positions ?? {})) {
    nextPositions[remappedOf(id) ?? id] = position
  }
  if (typeof createdNo === 'string' && createdNo !== '' && nextNodes[createdNo] === undefined) {
    nextNodes[createdNo] = { kind: 'script_card', rxx: createdNo }
    const anchor = afterNo !== undefined && nextNodes[afterNo] !== undefined ? afterNo : ''
    const plan = anchor !== ''
      ? planShotNodes({ nodes: nextNodes, rowNos: [createdNo], sourceNodeId: anchor })
      : planShotNodes({ nodes: nextNodes, rowNos: [createdNo] })
    const position = plan[createdNo]
    if (position !== undefined) nextNodes[createdNo] = { ...nextNodes[createdNo], ...position }
  }
  await store.saveCanvas({ nodes: nextNodes, edges: nextEdges, positions: nextPositions })
}

// ── S12-N2 画布图结构摘要：studio_get_canvas 工具与 GET /deepboard-dev/api/canvas-graph 端点共用同一构建器 ──

// host canvas 节点 kind → 中文标签（与 client/src/bridge.js 的 GRAPH_TYPE_LABEL 同一套口径）
const GRAPH_KIND_LABEL = {
  script_card: '镜头', voice: '口播', ai: 'AI', deliverable: '成品段',
  sticky: '便签', text: '文本', asset: '素材', artifact: '产物', group: '容器',
  // S16-B EM 只读适配卡：EM 项目账本在画布上的只读映射卡（可删，不影响 .em）
  em_project: 'EM 项目', em_step: 'EM 步骤',
  // S16-C kb 知识卡：vault 卡片在画布上的只读映射卡（感知落卡自动建，可删，不影响 vault）
  kb_card: '知识卡',
}

// token 预算阈值：节点超过此数时不再回全图，只回 focus 邻域（或无 focus 时只回计数）
const CANVAS_BUDGET_NODE_LIMIT = 50

// 节点标题（短摘要口径：AI 卡截指令前 24 字/便签截文本/素材取文件名）
function canvasNodeTitleOf(id, node) {
  const collapse = value => String(value ?? '').replace(/\s+/g, ' ').trim()
  switch (node?.kind) {
    case 'script_card':
    case 'voice':
    case 'deliverable': return typeof node.rxx === 'string' && node.rxx !== '' ? node.rxx : id
    case 'ai': return collapse(node.instruction).slice(0, 24) || '（无指令）'
    case 'sticky':
    case 'text': return collapse(node.text).slice(0, 24) || '（空）'
    case 'asset': return typeof node.path === 'string' && node.path !== '' ? node.path.split(/[\\/]/).pop() ?? '' : '（无路径）'
    case 'artifact': return collapse(node.title) || '产物'
    case 'group': return collapse(node.title) || '容器'
    // S16-B EM 卡：项目卡=emCwd 末段目录名，步骤卡=步骤编号（S<N>）
    case 'em_project': return emTitleOf(node.emCwd) || 'EM 项目'
    case 'em_step': return typeof node.stepId === 'string' && node.stepId !== '' ? node.stepId : 'EM 步骤'
    // S16-C kb 知识卡：数据只存 vault/file 指针 → 标题取卡文件名主干（活取正文才有真标题）
    case 'kb_card': {
      const file = typeof node.file === 'string' && node.file !== '' ? node.file : ''
      const stem = file !== '' ? file.split('/').pop()?.replace(/\.(md|markdown)$/i, '') ?? '' : ''
      return stem || '知识卡'
    }
    default: return id
  }
}

// 节点清单行：id/类型（kind+中文标签）/标题/坐标（坐标缺省省略）；
// 便签/文本节点带 text 全文（B2：大文本不再整篇进处理包裹，AI 按需经本查询拉全文）
function canvasNodeRowOf(id, node) {
  const x = Number.isFinite(node?.x) ? node.x : null
  const y = Number.isFinite(node?.y) ? node.y : null
  const noteText = node?.kind === 'sticky' || node?.kind === 'text'
    ? (typeof node.text === 'string' ? node.text : '')
    : undefined
  return {
    id,
    kind: typeof node?.kind === 'string' ? node.kind : '',
    label: GRAPH_KIND_LABEL[node?.kind] ?? '其它',
    title: canvasNodeTitleOf(id, node),
    ...(noteText !== undefined ? { text: noteText } : {}),
    ...(x !== null && y !== null ? { x, y } : {}),
  }
}

// focus 一跳邻域：中心节点 + 与其共享一条边的全部节点；边收缩到邻域内部。
function canvasNeighborhoodOf(focus, nodeIds, edgeList) {
  const keep = new Set([focus])
  for (const edge of edgeList) {
    if (edge.from === focus && nodeIds.has(edge.to)) keep.add(edge.to)
    if (edge.to === focus && nodeIds.has(edge.from)) keep.add(edge.from)
  }
  const edges = edgeList.filter(edge => keep.has(edge.from) && keep.has(edge.to))
  return { ids: [...keep].filter(id => nodeIds.has(id)), edges }
}

// 图结构摘要：节点清单/边清单/产物谱系/批注统计（每产物未决数）/轮次历史（turn 列表）。
// focus 有效 → 只回该节点一跳邻域（scope='focus'）；无 focus 且节点超预算 → 只回计数+提示（scope='budget'）。
async function canvasGraphSummary(store, focus = '') {
  const episode = await store.read()
  const canvas = await store.readCanvas()
  const nodeEntries = Object.entries(canvas.nodes ?? {})
    .filter(([, node]) => node !== null && typeof node === 'object')
  const nodeIds = new Set(nodeEntries.map(([id]) => id))
  const edgeList = (Array.isArray(canvas.edges) ? canvas.edges : [])
    .filter(edge => edge !== null && typeof edge === 'object' && nodeIds.has(edge?.from) && nodeIds.has(edge?.to))
  const requestedFocus = typeof focus === 'string' ? focus.trim() : ''
  let scope = 'full'
  let ids = [...nodeIds]
  let keptEdges = edgeList
  if (requestedFocus !== '') {
    if (nodeIds.has(requestedFocus) === false) throw new NotFoundError(`画布节点不存在：${requestedFocus}`)
    scope = 'focus'
    const hood = canvasNeighborhoodOf(requestedFocus, nodeIds, edgeList)
    ids = hood.ids
    keptEdges = hood.edges
  } else if (nodeEntries.length > CANVAS_BUDGET_NODE_LIMIT) {
    scope = 'budget'
    ids = []
    keptEdges = []
  }
  const byId = new Map(nodeEntries)
  // 批注统计：每产物未决数（artifactId=''=本期逐字稿）；已解决不进统计
  const annotations = Array.isArray(episode.annotations) ? episode.annotations : []
  let pendingTotal = 0
  const pendingByArtifact = new Map()
  for (const item of annotations) {
    if (item?.resolved === true) continue
    const artifactId = typeof item?.target?.artifactId === 'string' ? item.target.artifactId : ''
    pendingByArtifact.set(artifactId, (pendingByArtifact.get(artifactId) ?? 0) + 1)
    pendingTotal += 1
  }
  // 轮次历史：按首次出现顺序聚合每轮产物数
  const turnCounts = new Map()
  for (const item of Array.isArray(episode.artifacts) ? episode.artifacts : []) {
    const turn = typeof item?.turn === 'string' ? item.turn : ''
    if (turn === '') continue
    turnCounts.set(turn, (turnCounts.get(turn) ?? 0) + 1)
  }
  return {
    title: episode.title,
    stage: currentStageOf(episode.stages),
    ...(requestedFocus !== '' ? { focus: requestedFocus } : {}),
    scope,
    totalNodes: nodeEntries.length,
    totalEdges: edgeList.length,
    nodes: ids.map(id => canvasNodeRowOf(id, byId.get(id))),
    edges: keptEdges.map(edge => ({
      from: edge.from,
      to: edge.to,
      ...(typeof edge.note === 'string' && edge.note.trim() !== '' ? { note: edge.note } : {}),
    })),
    // 产物谱系：derivedFrom 有才带（AI 据此走上游链）
    artifacts: (Array.isArray(episode.artifacts) ? episode.artifacts : [])
      .filter(item => item !== null && typeof item === 'object' && typeof item.id === 'string' && item.id !== '')
      .map(item => ({
        id: item.id,
        title: item.title,
        rel: item.rel,
        turn: item.turn,
        ...(typeof item.derivedFrom === 'string' && item.derivedFrom !== '' ? { derivedFrom: item.derivedFrom } : {}),
      })),
    annotations: {
      total: annotations.length,
      pending: pendingTotal,
      pendingByArtifact: [...pendingByArtifact.entries()].map(([artifactId, pending]) => ({ artifactId, pending })),
    },
    turns: [...turnCounts.entries()].map(([turn, artifacts]) => ({ turn, artifacts })),
    ...(scope === 'budget'
      ? { hint: `画布节点超过 ${CANVAS_BUDGET_NODE_LIMIT} 个，已按 token 预算只回计数；传 focus=<节点 id> 拉取该节点邻域` }
      : {}),
  }
}

function toolDefinitions({ resolveCwd, storeFor, latestSourceOf, sessionCwdOf }) {
  // cwd 解析三级（B8 串台修复）：① 显式参数（prompt 尾部「项目目录：」行）优先；
  // ② **调用会话归属**——exec.agent.session 是发起本次工具调用的会话本身，取它的 header.cwd
  //   （DSH 工具官方口径，同 dsh-tool-fs 的 sessionResolveOptions），绝不扫「全部会话列表取第一个」
  //   ——那正是多工作区并行时回写串台的根因（第一个会话可能是另一个项目的）；header.cwd 缺失时
  //   回退 client 登记的 sessionId->cwd 表；③ 兜底 resolveCwd（无 agent 上下文的场景，保持旧行为）。
  const cwdFor = async (explicit, exec) => {
    if (typeof explicit === 'string' && explicit.trim() !== '') return assertProjectDir(explicit.trim())
    const session = exec?.agent?.session ?? null
    if (session !== null && typeof session === 'object') {
      const bound = typeof session.header?.cwd === 'string' && session.header.cwd.trim() !== ''
        ? session.header.cwd.trim()
        : ''
      if (bound !== '') return assertProjectDir(bound)
      const sessionId = typeof session.id === 'string' ? session.id.trim() : ''
      const registered = sessionId !== '' && typeof sessionCwdOf === 'function' ? sessionCwdOf(sessionId) : ''
      if (typeof registered === 'string' && registered.trim() !== '') return assertProjectDir(registered.trim())
    }
    return resolveCwd()
  }
  const cwdSchema = { type: 'string', description: '项目目录绝对路径（一期工作目录，来自 prompt 尾部的「项目目录：」行）；省略则用当前会话工作区' }
  return [
    {
      name: 'studio_get_episode',
      description: '读取当前一期视频的工作台状态：标题、当前阶段、逐字稿镜头清单（no+section+口播摘要）、脚本卡全量、未决批注全量、产物清单（id/title/rel/turn/派生来源）。做任何画面设计/改动前先调它感知现状。',
      parameters: plainObject({ cwd: cwdSchema }, []),
      output: objectOutput((_args, value) => [{
        type: 'text',
        text: `${JSON.stringify(value)}\n提示：项目当前无逐字稿时，可用 studio_import_script 工具写入生成的逐字稿`,
      }]),
      execute: async (args, exec) => {
        exec?.signal?.throwIfAborted?.()
        const episode = await storeFor(await cwdFor(args?.cwd, exec)).read()
        return {
          title: episode.title,
          stage: currentStageOf(episode.stages),
          // S17-D prompt 瘦身配套：阶段资产包不随 prompt 常驻（压缩成指路行），AI 按需在此自取
          // 全文（阶段说明/产物规范/常见歧义）。包数据=lib/stage_packs.js（host 与 prompt 注入同源）。
          stagePack: stagePackOf(episode.stages),
          rows: episode.script.rows.map(row => ({ no: row.no, section: row.section, voice: row.voice.slice(0, 40) })),
          cards: episode.cards,
          pendingAnnotations: episode.annotations.filter(item => item.resolved === false),
          // C9 谱系：产物清单（derivedFrom 有才带）——AI 据此判断改写时传 sourceArtifactId
          artifacts: (Array.isArray(episode.artifacts) ? episode.artifacts : []).map(item => ({
            id: item.id,
            kind: item.kind,
            title: item.title,
            rel: item.rel,
            turn: item.turn,
            ...(typeof item.derivedFrom === 'string' && item.derivedFrom !== '' ? { derivedFrom: item.derivedFrom } : {}),
            // S13-T3 晋升标记：成品目录副本带 promotedFrom（02 原件保留，AI 据此识别成品副本）
            ...(typeof item.promotedFrom === 'string' && item.promotedFrom !== '' ? { promotedFrom: item.promotedFrom } : {}),
            createdAt: item.createdAt,
          })),
        }
      },
    },
    {
      name: 'studio_get_canvas',
      description: '按需深查画布结构：节点清单（id/类型/标题/坐标；便签/文本节点带 text 全文）、连线（from/to/note）、产物谱系（id/title/rel/turn/derivedFrom）、批注统计（每产物未决数）、轮次历史（turn 列表）。需要了解画布全貌、某产物/节点的上下游链、之前轮次做过什么、或读取超长便签/文本卡全文时调用，不要凭记忆猜。画布节点超过 50 个时按 token 预算只回邻域+计数，用 focus 参数指定要深查的中心节点 id。一期内容现状（镜头/脚本卡/批注明细）用 studio_get_episode，本工具补画布结构视角。',
      parameters: plainObject({
        cwd: cwdSchema,
        focus: { type: 'string', description: '可选：中心节点 id，只回该节点一跳邻域（上下游直连节点与连线）；画布很大时必传' },
      }, []),
      output: objectOutput((_args, value) => [{
        type: 'text',
        text: value.scope === 'budget'
          ? `${JSON.stringify(value)}\n提示：${value.hint}`
          : JSON.stringify(value),
      }]),
      execute: async (args, exec) => {
        exec?.signal?.throwIfAborted?.()
        const store = storeFor(await cwdFor(args?.cwd, exec))
        return canvasGraphSummary(store, typeof args?.focus === 'string' ? args.focus.trim() : '')
      },
    },
    {
      name: 'studio_write_card',
      description: '把某一镜头（Rxx）的画面设计回写进工作台脚本卡。阶段门禁（硬拒绝）：只有「分镜（镜头设计）」阶段活跃时才允许调用——其它阶段调用直接报错拒绝，请先提示用户在侧栏显式推进阶段。只允许写 cards，不改批注、不定稿、不推进阶段。画布缺该镜头卡时自动补建。写前先用 studio_get_episode 确认镜头编号与当前阶段。',
      parameters: plainObject({
        no: { type: 'string', description: '镜头编号，如 R01' },
        design: { type: 'string', description: '画面设计文本' },
        cwd: cwdSchema,
        sourceNodeId: { type: 'string', description: '可选：发起元素 id，补建镜头卡时落其右侧；省略落画布最右新列' },
      }, ['no', 'design']),
      output: objectOutput((_args, value) => [{
        type: 'text',
        text: `${value.no} 画面设计已回写（第 ${value.cardRev} 版）`,
      }]),
      execute: async (args, exec) => {
        exec?.signal?.throwIfAborted?.()
        const no = typeof args?.no === 'string' ? args.no.trim() : ''
        const design = typeof args?.design === 'string' ? args.design.trim() : ''
        if (no === '') throw new InputError('缺少参数 no：请传镜头编号（如 R01）')
        if (design === '') throw new InputError('缺少参数 design：请传画面设计文本')
        const dir = await cwdFor(args?.cwd, exec)
        const store = storeFor(dir)
        // 阶段中文标签（B14 门禁提示用；包里没有的阶段回退英文键）
        const stageLabelOf = key => STAGE_PACKS[key]?.name ?? key
        let conflict = null
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const snapshot = await store.read()
          try {
            const episode = await store.write(snapshot.rev, ep => {
              // B14 阶段越权硬门禁：非 cards 活跃阶段一律拒绝——AI 不得替用户跳阶段产出画面设计。
              const stage = currentStageOf(ep.stages)
              if (stage !== 'cards') {
                throw new InputError(`当前处于「${stageLabelOf(stage)}」阶段，写画面设计请先推进到分镜（镜头设计）阶段——请用户在侧栏阶段列表点「进入下一阶段」显式推进，不要替用户跳阶段产出`)
              }
              if (!ep.script.rows.some(row => row.no === no)) {
                throw new InputError(`镜头编号不存在：${no}。可用编号：${ep.script.rows.map(row => row.no).join('、') || '（暂无）'}`)
              }
              const previous = ep.cards[no]
              ep.cards[no] = {
                rev: (Number.isSafeInteger(previous?.rev) ? previous.rev : 0) + 1,
                design,
                source: 'ai',
                updatedAt: new Date().toISOString(),
              }
            })
            const cardSource = typeof args?.sourceNodeId === 'string' && args.sourceNodeId !== ''
              ? args.sourceNodeId
              : (latestSourceOf(dir)?.nodeId ?? '')
            await ensureShotNodes(store, [no], cardSource)
            return { ok: true, no, cardRev: episode.cards[no].rev, episodeRev: episode.rev }
          } catch (error) {
            if (error instanceof ConflictError && attempt < 2) { conflict = error; continue }
            throw error
          }
        }
        throw conflict
      },
    },
    {
      name: 'studio_import_script',
      description: '把完整逐字稿文本写入项目（无稿项目的开环入口）：解析镜头行、刷新脚本内容。只导数据、不推进阶段（阶段推进由用户在侧栏显式点「进入下一阶段」）；脚本卡阶段已定稿（cards=done）时拒绝导入。markdown 为逐字稿全文（## 分节 + 时间轴/口播/画面表格行）。',
      parameters: plainObject({
        cwd: cwdSchema,
        markdown: { type: 'string', description: '完整逐字稿文本（## 分节 + 时间轴/口播/画面表格行）' },
        title: { type: 'string', description: '可选：一期标题' },
        sourceNodeId: { type: 'string', description: '可选：发起元素 id，镜头卡落其右侧成列；省略落画布最右新列横排 R 序' },
      }, ['cwd', 'markdown']),
      output: objectOutput((_args, value) => [{
        type: 'text',
        text: `已导入 ${value.count} 个镜头（${value.range}）。注意：导入只更新逐字稿数据，不推进阶段——写画面设计前请用户在侧栏显式推进到分镜（镜头设计）阶段`,
      }]),
      execute: async (args, exec) => {
        exec?.signal?.throwIfAborted?.()
        const markdown = typeof args?.markdown === 'string' ? args.markdown : ''
        if (markdown.trim() === '') throw new InputError('缺少参数 markdown：请传完整逐字稿文本')
        const dir = await cwdFor(args?.cwd, exec)
        const store = storeFor(dir)
        const { rows } = parseScriptMd(markdown)
        const sha256 = createHash('sha256').update(markdown, 'utf8').digest('hex')
        const title = typeof args?.title === 'string' && args.title.trim() !== '' ? args.title.trim() : ''
        const snapshot = await store.read()
        // B14 阶段越权修复：导入只导数据（script 内容与镜头卡），不再自动翻转 stages——
        // 此前「导入即 script=done/cards=active」是 AI 替用户跳阶段的元凶；阶段推进收口到
        // 侧栏「进入下一阶段」（POST /deepboard-dev/api/stages/advance）。
        const episode = await store.write(snapshot.rev, ep => {
          if (ep.stages?.cards === 'done') throw new ConflictError('脚本卡阶段已定稿（done），导入逐字稿前请先回退脚本卡阶段')
          ep.script = { mdPath: '', sha256, rows }
          if (title !== '') ep.title = title
        })
        await ensureShotNodes(store, episode.script.rows.map(row => row.no), typeof args?.sourceNodeId === 'string' ? args.sourceNodeId : '')
        const nos = episode.script.rows.map(row => row.no)
        const range = nos.length === 0 ? '（空）' : nos.length === 1 ? nos[0] : `${nos[0]}…${nos[nos.length - 1]}`
        return { ok: true, count: nos.length, range, episodeRev: episode.rev }
      },
    },
    {
      name: 'studio_write_artifact',
      description: '把产物回写进工作台画布：text/transcript 直写 .md；image/video/audio/file 传本地源文件路径（外部路径可），host 复制归档进项目 02_AI产出/<轮次>/。kind 只作声明用途：登记时 host 按实际文件扩展名硬推断真实类型，AI 传错会静默纠正并在返回体标 corrected:true。登记只追加，画布自动生成产物节点并从发起元素连线；坐标由引擎计算，不要传坐标。改写/换说法/扩写既有产物时传 sourceArtifactId（来自 studio_get_episode 的 artifacts 清单），新产物挂到该谱系并只保留到 AI 的最新一条连线。',
      parameters: plainObject({
        cwd: cwdSchema,
        artifacts: {
          type: 'array',
          description: '产物清单，至少一项',
          items: plainObject({
            kind: { type: 'string', enum: ['text', 'image', 'video', 'audio', 'file', 'transcript'], description: '产物类型' },
            title: { type: 'string', description: '产物标题' },
            id: { type: 'string', description: '可选：产物 id（字母数字下划线连字符）；缺省自动生成' },
            text: { type: 'string', description: 'text/transcript：产物全文' },
            path: { type: 'string', description: 'image/video/audio/file：本地源文件绝对路径' },
            mime: { type: 'string', description: '可选：媒体 mime（辅助扩展名推断）' },
          }, ['kind', 'title']),
        },
        sourceNodeId: { type: 'string', description: '可选：发起产物回写的画布元素 id（如 ai1），产物落其右侧并连线；省略则落画布最右新列' },
        sourceArtifactId: { type: 'string', description: '可选：上游产物 id（改写/换说法/扩写既有产物时传，来自 prompt 的「既有产物清单」）；新产物落其正下方并记 derivedFrom，同时摘除发起元素到上游产物的旧输出线（一条线原则）' },
        groupLabel: { type: 'string', description: '可选：本轮产物打包为容器的标题' },
      }, ['cwd', 'artifacts']),
      output: objectOutput((_args, value) => [{
        type: 'text',
        text: `已回写 ${value.count} 个产物到画布（轮次 ${value.turn}）`,
      }]),
      execute: async (args, exec) => {
        exec?.signal?.throwIfAborted?.()
        const list = Array.isArray(args?.artifacts) ? args.artifacts : []
        if (list.length === 0) throw new InputError('artifacts 不能为空：至少携带一个产物')
        const dir = await cwdFor(args?.cwd, exec)
        const store = storeFor(dir)
        const turn = `t${Date.now().toString(36)}`
        const safeId = /^[A-Za-z0-9_-]{1,64}$/
        const kindExts = { image: '.png', video: '.mp4', audio: '.wav', file: '.bin' }
        const mimeExts = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'video/mp4': '.mp4', 'video/webm': '.webm', 'audio/mpeg': '.mp3', 'audio/wav': '.wav' }
        const prepared = []
        for (const [index, item] of list.entries()) {
          const kind = typeof item?.kind === 'string' ? item.kind : ''
          if (!['text', 'image', 'video', 'audio', 'file', 'transcript'].includes(kind)) {
            throw new InputError(`artifacts[${index}].kind 必须是 text/image/video/audio/file/transcript 之一`)
          }
          const title = typeof item?.title === 'string' && item.title.trim() !== '' ? item.title.trim() : `产物 ${index + 1}`
          let id = typeof item?.id === 'string' && item.id.trim() !== '' ? item.id.trim() : `a${index + 1}`
          if (!safeId.test(id)) throw new InputError(`artifacts[${index}].id 只允许字母数字下划线连字符（≤64 位）：${id}`)
          const mime = typeof item?.mime === 'string' ? item.mime : ''
          let rel = ''
          let ext = ''
          if (kind === 'text' || kind === 'transcript') {
            const text = typeof item?.text === 'string' ? item.text : ''
            if (text.trim() === '') throw new InputError(`artifacts[${index}] ${kind} 类型需要 text 全文`)
            ext = '.md'
            rel = `${ARTIFACTS_ROOT}/${turn}/${id}${ext}`
          } else {
            const src = typeof item?.path === 'string' ? item.path.trim() : ''
            if (src === '') throw new InputError(`artifacts[${index}] ${kind} 类型需要 path 源文件路径`)
            ext = (extname(src) !== '' ? extname(src) : mimeExts[mime] ?? kindExts[kind] ?? '.bin').toLowerCase()
            rel = `${ARTIFACTS_ROOT}/${turn}/${id}${ext}`
          }
          // S13-T1 kind 纠正：登记/显示一律按实际文件扩展名硬推断（AI 传错以实际文件为准，
          // 冲突时静默纠正并在返回体标 corrected:true；落盘分支仍按 AI 声明的语义类走）。
          const realKind = displayKindOf(ext, kind)
          prepared.push({ id, kind: realKind, aiKind: kind, title, rel, mime, text: typeof item?.text === 'string' ? item.text : '', src: typeof item?.path === 'string' ? item.path.trim() : '' })
        }
        await mkdir(join(dir, ARTIFACTS_ROOT, turn), { recursive: true })
        for (const item of prepared) {
          const target = join(dir, item.rel)
          // 落盘分支按 AI 声明的语义类走（text/transcript=直写全文，其余=复制归档）；
          // item.kind 是纠正后的显示类——.md 源文件传 file 会被纠正成 text，但落盘仍是 copyFile。
          if (item.aiKind === 'text' || item.aiKind === 'transcript') {
            await writeFile(target, item.text, 'utf8')
          } else {
            try {
              await copyFile(item.src, target)
            } catch (error) {
              if (error?.code === 'ENOENT') throw new NotFoundError(`素材源文件不存在：${item.src}`)
              throw error
            }
          }
        }
        const origin = { nodeId: typeof args?.sourceNodeId === 'string' ? args.sourceNodeId : '', session: '' }
        const sourceArtifactId = typeof args?.sourceArtifactId === 'string' && args.sourceArtifactId.trim() !== ''
          ? args.sourceArtifactId.trim()
          : ''
        const snapshot = await store.read()
        const episode = await store.write(snapshot.rev, ep => {
          if (!Array.isArray(ep.artifacts)) ep.artifacts = []
          // C9 谱系：sourceArtifactId 必须存在于既有产物；命中时新条目记 derivedFrom
          let upstream = null
          if (sourceArtifactId !== '') {
            upstream = ep.artifacts.find(item => item.id === sourceArtifactId) ?? null
            if (upstream === null) {
              const known = ep.artifacts.map(item => item.id).join('、') || '（暂无）'
              throw new InputError(`sourceArtifactId 不存在：${sourceArtifactId}。既有产物：${known}`)
            }
          }
          const createdAt = new Date().toISOString()
          for (const item of prepared) {
            const entry = { id: item.id, kind: item.kind, title: item.title, rel: item.rel, turn, origin, createdAt }
            if (upstream !== null) entry.derivedFrom = upstream.id
            ep.artifacts.push(entry)
          }
        })
        const canvas = await store.readCanvas()
        // C3 自动连线：AI 未传 sourceNodeId 时，缺省取该 cwd 最近一次处理登记的发起元素
        const fallbackSource = typeof args?.sourceNodeId === 'string' && args.sourceNodeId !== ''
          ? args.sourceNodeId
          : (latestSourceOf(dir)?.nodeId ?? '')
        const sourceNodeId = fallbackSource !== '' && canvas.nodes[fallbackSource] !== undefined
          ? fallbackSource
          : ''
        // C9 谱系落位：按 rel 找到上游产物的画布节点，新产物落其正下方；找不到（画布被删等）回退常规落位
        const upstreamEntry = sourceArtifactId !== ''
          ? (episode.artifacts.find(item => item.id === sourceArtifactId) ?? null)
          : null
        const upstreamNodeId = upstreamEntry !== null
          ? (Object.keys(canvas.nodes).find(id => canvas.nodes[id]?.kind === 'artifact' && canvas.nodes[id]?.rel === upstreamEntry.rel) ?? '')
          : ''
        const { prefix, startSeq, slots: defaultSlots } = planArtifactNodes({ nodes: canvas.nodes, count: prepared.length, sourceNodeId })
        const slots = upstreamNodeId !== ''
          ? planDerivedArtifactSlots({ nodes: canvas.nodes, upstreamNode: canvas.nodes[upstreamNodeId], count: prepared.length })
          : defaultSlots
        const nextNodes = { ...canvas.nodes }
        // C9 一条线原则：AI 对每个谱系只连最新版——新产物接上的同时摘除「AI→上游产物」的旧输出边
        // （只删 from=发起元素 to=上游产物 方向；用户手连的输入边 to=发起元素 不受影响）。
        let nextEdges = [...canvas.edges]
        if (upstreamNodeId !== '' && sourceNodeId !== '') {
          nextEdges = nextEdges.filter(edge => !(edge?.from === sourceNodeId && edge?.to === upstreamNodeId))
        }
        const placed = prepared.map((item, index) => {
          const nodeId = `${prefix}${startSeq + index}`
          const node = { kind: 'artifact', art: item.kind, title: item.title, rel: item.rel, ...slots[index] }
          if (item.mime !== '') node.mime = item.mime
          nextNodes[nodeId] = node
          if (sourceNodeId !== '') nextEdges.push({ from: sourceNodeId, to: nodeId, seq: nextEdges.length })
          return { nodeId, ...slots[index] }
        })
        const groupLabel = typeof args?.groupLabel === 'string' ? args.groupLabel.trim() : ''
        if (groupLabel !== '' && placed.length > 0) {
          const pad = 28
          const minX = Math.min(...placed.map(p => p.x)) - pad
          const minY = Math.min(...placed.map(p => p.y)) - pad
          const width = Math.max(...placed.map(p => p.x)) + 260 + pad - minX
          const height = Math.max(...placed.map(p => p.y)) + 110 + pad - minY
          const gid = `${prefix}grp${startSeq}`
          nextNodes[gid] = { kind: 'group', title: groupLabel, members: placed.map(p => p.nodeId), width, height, x: minX, y: minY }
          for (const p of placed) {
            nextNodes[p.nodeId].x -= minX
            nextNodes[p.nodeId].y -= minY
            nextNodes[p.nodeId].parentId = gid
          }
        }
        await store.saveCanvas({ nodes: nextNodes, edges: nextEdges })
        return {
          ok: true,
          turn,
          count: prepared.length,
          // corrected:true = AI 传的 kind 与实际文件不符，host 已按扩展名纠正登记（S13-T1）
          artifacts: prepared.map(item => ({
            id: item.id,
            kind: item.kind,
            title: item.title,
            rel: item.rel,
            ...(item.kind !== item.aiKind ? { corrected: true } : {}),
          })),
          nodes: placed,
          episodeRev: episode.rev,
        }
      },
    },
    {
      name: 'studio_layout_node',
      description: '显式摆位唯一通道：设置画布节点坐标。日常布局由引擎负责，仅在用户明确要求移动某节点时使用。',
      parameters: plainObject({
        cwd: cwdSchema,
        nodeId: { type: 'string', description: '画布节点 id' },
        x: { type: 'number', description: '新 x 坐标' },
        y: { type: 'number', description: '新 y 坐标' },
        pinned: { type: 'boolean', description: '可选：标记为固定位置' },
      }, ['cwd', 'nodeId', 'x', 'y']),
      output: objectOutput((_args, value) => [{ type: 'text', text: `${value.nodeId} 已移至 (${value.x}, ${value.y})` }]),
      execute: async (args, exec) => {
        exec?.signal?.throwIfAborted?.()
        const nodeId = typeof args?.nodeId === 'string' ? args.nodeId.trim() : ''
        const x = Number(args?.x)
        const y = Number(args?.y)
        if (nodeId === '') throw new InputError('缺少参数 nodeId：请传画布节点 id')
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new InputError('x/y 必须是数字')
        const store = storeFor(await cwdFor(args?.cwd, exec))
        const canvas = await store.readCanvas()
        if (canvas.nodes[nodeId] === undefined) throw new NotFoundError(`画布节点不存在：${nodeId}`)
        const nextNodes = { ...canvas.nodes, [nodeId]: { ...canvas.nodes[nodeId], x, y } }
        if (args?.pinned !== undefined) nextNodes[nodeId].pinned = args.pinned === true
        await store.saveCanvas({ nodes: nextNodes })
        return { ok: true, nodeId, x, y, pinned: nextNodes[nodeId].pinned === true }
      },
    },
  ]
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

// ── S11/M1 批注域公共小件：按目标出句块 ──
// artifactId 空串 = 本期逐字稿（script.rows + 脚本卡 design 作分镜列）；
// 非空 = episode.artifacts 里的 text/transcript 产物（读盘解析，分镜列取 md 第四列）。
// 产物文件与 /deepboard-dev/api/file 同款围栏：必须在项目目录内。
async function blocksForTarget(store, dir, artifactId) {
  const episode = await store.read()
  if (artifactId === '') {
    return {
      title: episode.title,
      blocks: scriptBlocksFromRows(episode.script.rows, row => episode.cards?.[row.no]?.design ?? ''),
    }
  }
  const entry = (Array.isArray(episode.artifacts) ? episode.artifacts : []).find(item => item?.id === artifactId)
  if (entry === undefined) throw new NotFoundError(`产物不存在：${artifactId}`)
  const rel = typeof entry.rel === 'string' ? entry.rel : ''
  if (rel === '') throw new InputError(`产物缺少文件路径：${artifactId}`)
  const baseReal = await realpath(dir)
  const targetReal = await realpath(join(dir, rel)).catch(error => {
    if (error?.code === 'ENOENT') throw new NotFoundError(`产物文件不存在：${rel}`)
    throw error
  })
  if (targetReal !== baseReal && !targetReal.startsWith(baseReal + sep)) {
    const forbidden = new InputError('路径越出项目目录，已拒绝')
    forbidden.status = 403
    throw forbidden
  }
  const text = await readFile(targetReal, 'utf8')
  return {
    title: typeof entry.title === 'string' && entry.title !== '' ? entry.title : artifactId,
    blocks: scriptBlocksFromMd(text, row => row.storyboard ?? ''),
  }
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

// ── S11/M3 右键菜单 host 端点公共小件 ──

// 路径同判：Windows 不区分大小写，其余平台精确比较
function samePath(x, y) {
  const a = resolve(x)
  const b = resolve(y)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

// 产物文件物理路径（围栏同 /deepboard-dev/api/file：realpath 后必须落在项目目录内）。
// diff-artifacts / rollback-artifact 共用；产物缺文件给 NotFound。
async function readArtifactFileReal(dir, entry, artifactId) {
  const rel = typeof entry?.rel === 'string' ? entry.rel : ''
  if (rel === '') throw new InputError(`产物缺少文件路径：${artifactId}`)
  const baseReal = await realpath(dir)
  const targetReal = await realpath(join(dir, rel)).catch(error => {
    if (error?.code === 'ENOENT') throw new NotFoundError(`产物文件不存在：${rel}`)
    throw error
  })
  if (targetReal !== baseReal && !targetReal.startsWith(baseReal + sep)) {
    const forbidden = new InputError('路径越出项目目录，已拒绝')
    forbidden.status = 403
    throw forbidden
  }
  return targetReal
}

// 系统打开（Electron shell）：DSH 主进程内动态 import（pick_file 同款）；宿主不可用降级
// explorer /select（Windows 原生，定位并选中文件——对标场景比 openPath 更好用）。P24：
// 之前 electron import 拿不到 shell 时直接 503「宿主不支持」，用户复验卡死在这——
// pick_file/pick_directory 同款写法一直能用是因为有 PowerShell 降级，open-path 却没有。
async function openInShell(abs) {
  const electronModule = await import('electron').catch(() => null)
  const shell = (electronModule?.default ?? electronModule)?.shell
  if (shell?.openPath !== undefined) {
    const message = await shell.openPath(abs)
    if (typeof message === 'string' && message !== '') throw new NotFoundError(`系统打开失败：${message}`)
    return 'shell'
  }
  // 降级：explorer /select 打开所在目录并选中文件（spawn 脱钩，错误不阻塞响应）
  const { spawn } = await import('node:child_process')
  const child = spawn('explorer.exe', [`/select,${abs}`], { detached: true, stdio: 'ignore' })
  child.unref()
  return 'explorer'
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
  // 处理发起元素登记（C3 自动连线）：per-cwd 的 sessionId -> { nodeId, at }。
  // 工具回写缺省取「该 cwd 最近一次登记」的发起元素；AI 显式传 sourceNodeId 时优先生效。
  const lastSources = new Map()
  const rememberSource = (cwd, sessionId, nodeId) => {
    if (lastSources.has(cwd) === false) lastSources.set(cwd, new Map())
    lastSources.get(cwd).set(sessionId, { nodeId, at: Date.now() })
  }
  const latestSourceOf = cwd => {
    const rows = lastSources.get(cwd)
    if (rows === undefined) return null
    let latest = null
    for (const row of rows.values()) {
      if (latest === null || row.at > latest.at) latest = row
    }
    return latest
  }
  // ── B8 会话→项目归属登记：多工作区并行时，回写/推送必须落「发起会话自己的项目」，
  // 绝不看「用户当前在看哪个」。client 在登记发起元素/绑会话/推回复时带上 cwd+sessionId，
  // host 在此记 sessionId->cwd（内存表，重启即空；仅作 exec 缺 agent 时的兜底）。
  const sessionCwds = new Map()
  const rememberSessionCwd = (sessionId, cwd) => {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') return
    if (typeof cwd !== 'string' || cwd.trim() === '') return
    sessionCwds.set(sessionId.trim(), cwd)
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
  // 显式 cwd（query/body）优先于会话推断。
  const cwdFrom = async explicit => (typeof explicit === 'string' && explicit.trim() !== ''
    ? assertProjectDir(explicit)
    : resolveCwd())

  // S11/M3 open-path 登记校验 → S13-T2 抽公共件：登记表三来源清单——
  // ① episode.artifacts[].rel ② 画布 artifact 节点 rel ③ 画布 asset 节点 path
  // （素材可存项目外绝对路径；项目内相对路径的老素材按项目根折算）。
  // /deepboard-dev/api/open-path 与 /deepboard-dev/api/file 的绝对路径围栏共用本清单。
  const registeredAllowlistOf = async dir => {
    const store = storeFor(dir)
    const episode = await store.read()
    const canvas = await store.readCanvas()
    const allowed = []
    for (const item of Array.isArray(episode.artifacts) ? episode.artifacts : []) {
      if (typeof item?.rel === 'string' && item.rel !== '') allowed.push(join(dir, item.rel))
    }
    for (const node of Object.values(canvas.nodes ?? {})) {
      if (node === null || typeof node !== 'object') continue
      if (node.kind === 'artifact' && typeof node.rel === 'string' && node.rel !== '') allowed.push(join(dir, node.rel))
      if (node.kind === 'asset' && typeof node.path === 'string' && node.path !== '') {
        allowed.push(isAbsolute(node.path) ? node.path : join(dir, node.path))
      }
    }
    return allowed
  }

  // 登记精确匹配：命中回解析后的绝对路径；未登记一律 403（只开登记过的文件，防任意路径探测）。
  const registeredAbsPathOf = async (dir, requested) => {
    if (typeof requested !== 'string' || requested.trim() === '') {
      throw new InputError('缺少 path 参数（已登记文件的绝对路径）')
    }
    const hit = (await registeredAllowlistOf(dir)).find(path => samePath(path, requested.trim()))
    if (hit === undefined) {
      const forbidden = new InputError('路径未登记（只允许打开产物/素材登记过的文件），已拒绝')
      forbidden.status = 403
      throw forbidden
    }
    return resolve(hit)
  }

  const infoHandler = (_req, res) => {
    sendJson(res, 200, PLUGIN_INFO)
  }

  const api = async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://dsh.local')
      const path = url.pathname
      if (path === '/deepboard-dev/api/info' && req.method === 'GET') return sendJson(res, 200, PLUGIN_INFO)
      if (path === '/deepboard-dev/api/skills' && req.method === 'GET') return sendJson(res, 200, { ok: true, skills: BUILTIN_SKILLS })
      if (path === '/deepboard-dev/api/episode' && req.method === 'GET') {
        return sendJson(res, 200, await storeFor(await cwdFrom(url.searchParams.get('cwd'))).read())
      }
      if (path === '/deepboard-dev/api/bootstrap' && req.method === 'POST') {
        const body = await readJson(req)
        const result = await initStudio({ cwd: body?.cwd, mdPath: body?.mdPath, title: body?.title })
        return sendJson(res, 200, { ok: true, episode: result.episode, canvas: result.canvas })
      }
      if (path === '/deepboard-dev/api/bootstrap' && req.method === 'GET') {
        const result = await bootstrapStudio(resolveCwd(), url.searchParams.get('md'))
        return sendJson(res, 200, { ok: true, episode: result.episode, canvas: result.canvas })
      }
      if (path === '/deepboard-dev/api/import-script' && req.method === 'POST') {
        const body = await readJson(req)
        const script = await resolveScriptFile({ cwd: body?.cwd ?? await resolveCwd(), mdPath: body?.mdPath })
        const store = storeFor(script.dir)
        let current
        try {
          current = await store.read()
        } catch (error) {
          // S17-B 裸目录兜底（R0-6）：裸画布项目绑包后直接导入逐字稿 = 就地建账，不必回向导。
          // initStudio 脚手架零覆盖（已存在的目录/文件一律不建不覆）；B14 阶段纪律照旧——
          // 建账后的 store.write 不翻 stages（empty 账本 research active + 导入只导数据）。
          if (error?.missingEpisode !== true) throw error
          await initStudio({ cwd: script.dir })
          current = await store.read()
        }
        // B14 阶段越权修复：与 studio_import_script 工具同口径——导入只导数据，不再翻转 stages。
        const episode = await store.write(current.rev, ep => {
          if (ep.stages?.cards === 'done') throw new ConflictError('脚本卡阶段已定稿（done），换稿前请先回退脚本卡阶段')
          ep.script = { mdPath: script.mdPathRecorded, sha256: script.sha256, rows: script.rows }
          if (typeof body?.title === 'string' && body.title.trim() !== '') ep.title = body.title.trim()
        })
        // 与 studio_import_script 工具同款：导入后补建画布镜头卡（此前 HTTP 路由漏调=镜头卡不出现）
        await ensureShotNodes(store, episode.script.rows.map(row => row.no), typeof body?.sourceNodeId === 'string' ? body.sourceNodeId : '')
        const finalEpisode = await store.read()
        return sendJson(res, 200, { ok: true, episode: finalEpisode })
      }
      if (path === '/deepboard-dev/api/last-source' && req.method === 'POST') {
        const body = await readJson(req)
        const dir = await cwdFrom(body?.cwd)
        const nodeId = typeof body?.nodeId === 'string' ? body.nodeId.trim() : ''
        if (nodeId === '') throw new InputError('nodeId 缺少：处理发起元素 id')
        const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
        rememberSource(dir, sessionId, nodeId)
        // B8：会话→项目归属登记（回写端点按会话归属落盘的兜底数据源）
        rememberSessionCwd(sessionId, dir)
        return sendJson(res, 200, { ok: true })
      }
      if (path === '/deepboard-dev/api/last-source' && req.method === 'GET') {
        // 只读：该 cwd 最近一次处理发起元素（S11/M2 挂回菜单找「原 AI」的兜底链路；内存登记，重启即空）
        const dir = await cwdFrom(url.searchParams.get('cwd'))
        const latest = latestSourceOf(dir)
        return sendJson(res, 200, { ok: true, nodeId: typeof latest?.nodeId === 'string' ? latest.nodeId : '', at: latest?.at ?? null })
      }
      if (path === '/deepboard-dev/api/conversations' && req.method === 'POST') {
        const body = await readJson(req)
        const store = storeFor(await cwdFrom(body?.cwd))
        // B8：会话绑定落库时一并登记会话→项目归属
        if (body?.touch === undefined) rememberSessionCwd(body?.conversation?.sessionId, body?.cwd)
        const current = await store.read()
        const now = new Date().toISOString()
        let episode
        if (body?.touch !== undefined) {
          const touchId = body.touch?.id
          if (typeof touchId !== 'string' || touchId.trim() === '') throw new InputError('touch 需要会话 id')
          episode = await store.write(current.rev, ep => {
            const list = Array.isArray(ep.conversations) ? ep.conversations : []
            const found = list.find(item => item.id === touchId)
            if (found === undefined) throw new InputError(`touch 的会话不存在：${touchId}`)
            found.lastActiveAt = now
          })
        } else {
          const conv = body?.conversation
          const id = typeof conv?.id === 'string' ? conv.id.trim() : ''
          const sessionId = typeof conv?.sessionId === 'string' ? conv.sessionId.trim() : ''
          if (id === '') throw new InputError('conversation 缺少 id')
          if (sessionId === '') throw new InputError('conversation 缺少 sessionId')
          const role = typeof conv?.role === 'string' ? conv.role : '其他'
          const title = typeof conv?.title === 'string' ? conv.title : ''
          const skill = typeof conv?.skill === 'string' ? conv.skill : ''
          episode = await store.write(current.rev, ep => {
            if (!Array.isArray(ep.conversations)) ep.conversations = []
            const found = ep.conversations.find(item => item.id === id)
            if (found === undefined) {
              ep.conversations.push({ id, sessionId, title, role, skill, createdAt: now, lastActiveAt: now })
            } else {
              found.sessionId = sessionId
              found.title = title
              found.role = role
              if (typeof conv?.skill === 'string') found.skill = conv.skill
              found.lastActiveAt = now
            }
          })
        }
        return sendJson(res, 200, { ok: true, conversations: episode.conversations ?? [], episodeRev: episode.rev })
      }
      if (path === '/deepboard-dev/api/session' && req.method === 'POST') {
        const body = await readJson(req)
        const dir = await cwdFrom(body?.cwd)
        const store = storeFor(dir)
        const current = await store.read()
        const raw = body?.session
        if (raw === undefined) throw new InputError('缺少 session 参数（null 表示解绑）')
        // B8：整期会话绑定/解绑时登记会话→项目归属
        if (raw !== null) rememberSessionCwd(raw.id, dir)
        const session = raw === null
          ? null
          : { id: typeof raw.id === 'string' ? raw.id.trim() : '', title: typeof raw.title === 'string' ? raw.title : '' }
        if (session !== null && session.id === '') throw new InputError('session.id 不能为空')
        if (session !== null && JSON.stringify(current.session ?? null) === JSON.stringify(session)) {
          return sendJson(res, 200, { ok: true, unchanged: true, episode: current })
        }
        const episode = await store.write(current.rev, ep => { ep.session = session })
        return sendJson(res, 200, { ok: true, episode })
      }
      // ── B14 显式阶段推进：侧栏「进入下一阶段」/「跳过」的唯一写入口（乐观 rev）。
      // AI 无法调用本端点（HTTP 端点只服务 client 面板），阶段推进从此收口到用户手动操作。
      if (path === '/deepboard-dev/api/stages/advance' && req.method === 'POST') {
        const body = await readJson(req)
        const store = storeFor(await cwdFrom(body?.cwd))
        // 乐观 rev：client 提交的 rev 与盘上最新比对（不匹配 store.write 抛 ConflictError → 409）
        if (!Number.isSafeInteger(body?.rev)) {
          throw new InputError('rev 缺少：乐观版本号（取自最近一次 episode 读取的 rev）')
        }
        const mode = body?.mode === 'skip' ? 'skip' : 'advance'
        const episode = await store.write(body.rev, ep => {
          const stages = ep.stages ?? {}
          const currentKey = STAGE_KEYS.find(key => stages[key] === 'active')
          if (currentKey === undefined) {
            throw new InputError('没有活跃阶段：无可推进（全部完成或尚未开始）')
          }
          const nextKey = STAGE_KEYS[STAGE_KEYS.indexOf(currentKey) + 1]
          // 跳过=显式标记 skipped（spec 口径）；推进=当前阶段记 done
          stages[currentKey] = mode === 'skip' ? 'skipped' : 'done'
          if (nextKey !== undefined) stages[nextKey] = 'active'
          ep.stages = stages
        })
        return sendJson(res, 200, { ok: true, stages: episode.stages, episodeRev: episode.rev })
      }
      if (path === '/deepboard-dev/api/annotations' && req.method === 'GET') {
        // 只读：rev + 全量批注（浮层打开时对齐最新乐观 rev）
        const episode = await storeFor(await cwdFrom(url.searchParams.get('cwd'))).read()
        return sendJson(res, 200, { ok: true, rev: episode.rev, annotations: episode.annotations })
      }
      if (path === '/deepboard-dev/api/annotations' && req.method === 'PUT') {
        const body = await readJson(req)
        const episode = await storeFor(await cwdFrom(body?.cwd)).write(body?.rev, ep => {
          ep.annotations = body?.annotations
        })
        return sendJson(res, 200, episode)
      }
      if (path === '/deepboard-dev/api/annotations' && req.method === 'POST') {
        // 增：单条创建（409=乐观 rev 冲突）。锚定分三模式（B5/B15）：
        // - 句号模式（exact 空，阶段视图/镜头卡口播）：锚定三件套由 host 按句块补齐——client 只给句号 start，
        //   hash 口径不分散到两端；client 已给 exact 时保留（引文回落凭据优先）。
        // - 引文模式（exact 非空，B5 产物预览划选）：start=划选字符偏移（1 起）、exact=quote 引文，
        //   不做句号校验也不补锚定（client 持 quote 自校验，错位时预览内降级只显列表）；仅限产物批注。
        // - 设计引文模式（B15：target.rxx 非空 + exact 非空）：锚定镜头卡画面设计文本片段——
        //   exact 必须出现在 cards[rxx].design（空白不敏感比对），AI 收批注时知道评的是设计里哪一段。
        const body = await readJson(req)
        const dir = await cwdFrom(body?.cwd)
        const store = storeFor(dir)
        const raw = body?.annotation
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new InputError('annotation 必须是对象')
        const artifactId = typeof raw?.target?.artifactId === 'string' ? raw.target.artifactId : ''
        const requestedStart = raw?.target?.selector?.start
        if (!Number.isSafeInteger(requestedStart) || requestedStart < 1) {
          throw new InputError('target.selector.start 必须是正整数（句号/字符偏移）')
        }
        const rawExact = raw?.target?.selector?.exact
        const quoteMode = typeof rawExact === 'string' && rawExact.trim() !== ''
        const requestedRxx = typeof raw?.target?.rxx === 'string' ? raw.target.rxx.trim() : ''
        // B15 设计引文批注：artifactId='' 但 rxx 非空 = 镜头卡画面设计引文（放行）；
        // 其余 artifactId='' 的引文批注仍拒绝（引文锚定仅限产物/设计两个面）。
        if (quoteMode && artifactId === '' && requestedRxx === '') {
          throw new InputError('引文锚定批注仅支持产物（target.artifactId 非空）或镜头画面设计（target.rxx 非空）')
        }
        if (requestedRxx !== '' && artifactId !== '') {
          throw new InputError('target.rxx 与 target.artifactId 互斥：rxx=镜头卡画面设计批注，artifactId=产物批注')
        }
        if (requestedRxx !== '' && quoteMode === false) {
          throw new InputError('设计批注必须带引文（target.selector.exact=画面设计文本片段）')
        }
        let designQuote = ''
        if (requestedRxx !== '') {
          // 设计引文锚定校验：镜头行存在 + 已有画面设计 + 引文在设计中（空白不敏感）
          const current = await store.read()
          if (current.script.rows.some(row => row.no === requestedRxx) === false) {
            throw new InputError(`镜头编号不存在：${requestedRxx}`)
          }
          const designText = typeof current.cards?.[requestedRxx]?.design === 'string' ? current.cards[requestedRxx].design : ''
          if (designText.trim() === '') {
            throw new InputError(`镜头 ${requestedRxx} 还没有画面设计，无法按设计引文锚定批注`)
          }
          const squash = value => String(value).replace(/\s+/g, ' ').trim()
          const designFlat = squash(designText)
          designQuote = squash(rawExact)
          if (designQuote !== '' && designFlat.includes(designQuote) === false) {
            throw new InputError(`引文在设计文本中找不到（空白不敏感比对）：${designQuote.slice(0, 60)}`)
          }
        }
        const { title, blocks } = await blocksForTarget(store, dir, artifactId)
        const block = quoteMode ? null : (blocks[requestedStart - 1] ?? null)
        if (quoteMode !== true && requestedRxx === '' && block === null) {
          throw new InputError(`句号越界：start=${requestedStart}，${title} 共 ${blocks.length} 句`)
        }
        const annotation = {
          id: typeof raw?.id === 'string' && raw.id.trim() !== ''
            ? raw.id.trim()
            : `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          target: {
            artifactId,
            ...(requestedRxx !== '' ? { rxx: requestedRxx } : {}),
            selector: requestedRxx !== ''
              ? {
                start: 1,
                exact: designQuote,
                prefix: typeof raw?.target?.selector?.prefix === 'string' ? raw.target.selector.prefix : '',
                suffix: typeof raw?.target?.selector?.suffix === 'string' ? raw.target.selector.suffix : '',
              }
              : quoteMode
                ? {
                  start: requestedStart,
                  exact: rawExact,
                  prefix: typeof raw?.target?.selector?.prefix === 'string' ? raw.target.selector.prefix : '',
                  suffix: typeof raw?.target?.selector?.suffix === 'string' ? raw.target.selector.suffix : '',
                }
                : {
                  start: block.start,
                  exact: typeof rawExact === 'string' && rawExact !== '' ? rawExact : block.exact,
                  prefix: block.prefix,
                  suffix: block.suffix,
                },
          },
          body: {
            type: raw?.body?.type,
            value: typeof raw?.body?.value === 'string' ? raw.body.value : '',
            created: typeof raw?.body?.created === 'string' && raw.body.created.trim() !== ''
              ? raw.body.created
              : new Date().toISOString(),
            creator: typeof raw?.body?.creator === 'string' && raw.body.creator.trim() !== '' ? raw.body.creator : 'human',
          },
          resolved: raw?.resolved === true,
        }
        // 乐观 rev：比对 client 提交的 rev 与盘上最新 rev（不匹配 store.write 抛 ConflictError → 409）
        const episode = await store.write(body?.rev, ep => {
          if (!Array.isArray(ep.annotations)) ep.annotations = []
          if (artifactId !== '' && (Array.isArray(ep.artifacts) ? ep.artifacts : []).some(item => item?.id === artifactId) === false) {
            throw new InputError(`target.artifactId 不存在：${artifactId}`)
          }
          if (ep.annotations.some(item => item?.id === annotation.id)) throw new ConflictError(`批注 id 重复：${annotation.id}`)
          ep.annotations.push(annotation)
        })
        return sendJson(res, 200, { ok: true, rev: episode.rev, annotations: episode.annotations })
      }
      if (path === '/deepboard-dev/api/annotations' && req.method === 'DELETE') {
        // 删：单条移除（改/解决走 PUT 全量，client 持最新列表）
        const body = await readJson(req)
        const store = storeFor(await cwdFrom(body?.cwd))
        const id = typeof body?.id === 'string' ? body.id.trim() : ''
        if (id === '') throw new InputError('缺少 id 参数（要删除的批注 id）')
        // 乐观 rev：比对 client 提交的 rev 与盘上最新 rev（不匹配 store.write 抛 ConflictError → 409）
        const episode = await store.write(body?.rev, ep => {
          const list = Array.isArray(ep.annotations) ? ep.annotations : []
          const next = list.filter(item => item?.id !== id)
          if (next.length === list.length) throw new NotFoundError(`批注不存在：${id}`)
          ep.annotations = next
        })
        return sendJson(res, 200, { ok: true, rev: episode.rev, annotations: episode.annotations })
      }
      if (path === '/deepboard-dev/api/script-blocks' && req.method === 'GET') {
        // 只读句块：artifact 缺省=本期逐字稿；artifact=<产物 id>=产物稿（浮层逐句批注数据源）
        const dir = await cwdFrom(url.searchParams.get('cwd'))
        const artifactId = (url.searchParams.get('artifact') ?? '').trim()
        const { title, blocks } = await blocksForTarget(storeFor(dir), dir, artifactId)
        return sendJson(res, 200, { ok: true, artifactId, title, total: blocks.length, blocks })
      }
      // ── B12 画布镜头操作（在此后插入/上移/下移）：rows 数组操作算出旧→新精确映射，
      // cards 键/W3C 批注句号/画布镜头卡 id+rxx 一次性迁移——批注与设计跟内容走。
      // 明示口径：改动只进 episode.json 工作态，**不回写 episode.script.mdPath 源 md**
      //（重导入 md 会以源文件为准覆盖本次调整）。 ──
      if (path === '/deepboard-dev/api/script/op' && req.method === 'POST') {
        const body = await readJson(req)
        const op = body?.op
        if (op === null || typeof op !== 'object' || Array.isArray(op)) {
          throw new InputError('缺少 op 参数：{ type:\'insert-after\', no, voice, visual? } 或 { type:\'up\'|\'down\', no }')
        }
        const store = storeFor(await cwdFrom(body?.cwd))
        const snapshot = await store.read()
        const result = applyScriptOp(snapshot.script.rows, op)
        if (result.error !== undefined) throw new InputError(result.error)
        if (result.unchanged === true) {
          return sendJson(res, 200, { ok: true, unchanged: true, note: SCRIPT_OP_NOTE })
        }
        const episode = await store.write(snapshot.rev, ep => {
          ep.script = { ...ep.script, rows: result.rows }
          const migrated = migrateRemap(result.remap, { cards: ep.cards, annotations: ep.annotations }, result.startRemap)
          ep.cards = migrated.cards
          ep.annotations = migrated.annotations
        })
        await syncShotNodesForOp(store, {
          remap: result.remap,
          createdNo: result.createdNo ?? null,
          afterNo: result.createdNo !== undefined
            ? result.rows[Math.max(result.rows.findIndex(row => row.no === result.createdNo) - 1, 0)]?.no
            : undefined,
        })
        return sendJson(res, 200, {
          ok: true,
          rows: result.rows,
          remap: Object.fromEntries(result.remap),
          createdNo: result.createdNo ?? null,
          episodeRev: episode.rev,
          note: SCRIPT_OP_NOTE,
        })
      }
      // ── B17 阶段视图行内编辑：口播/画面/分镜三列的用户直改通道（此前唯一写路是 AI 工具/批注代笔）──
      // 口径：只改文字不动句号编号（无 remap，批注句号锚/画布镜头卡全不动）；design 编辑记
      // source='human'（用户编辑不写 AI 来源，studio_write_card 同款形状）、不推进阶段；
      // 乐观 rev 冲突回 409 并附最新 episode（client 拿它即时对齐重试）。HTTP 端点只服务 client
      // 面板（同 stages/advance 口径，AI 工具不可达），阶段门禁是 AI 侧行为，用户直改不受限。
      // 明示口径（note 随回执）：改动只进 episode.json 工作态，不回写逐字稿源 md。
      if (path === '/deepboard-dev/api/script/row-edit' && req.method === 'POST') {
        const body = await readJson(req)
        const no = typeof body?.no === 'string' ? body.no.trim() : ''
        const field = typeof body?.field === 'string' ? body.field : ''
        if (no === '') throw new InputError('缺少 no 参数（镜头编号，如 R01）')
        if (ROW_EDIT_FIELDS.includes(field) === false) {
          throw new InputError('field 必须是 voice/visual/design 之一（voice/visual=逐字稿行字段，design=脚本卡画面设计）')
        }
        if (typeof body?.text !== 'string') throw new InputError('text 必须是文本（清空传空串）')
        if (!Number.isSafeInteger(body?.rev)) {
          throw new InputError('rev 缺少：乐观版本号（取自最近一次 episode 读取的 rev）')
        }
        const store = storeFor(await cwdFrom(body?.cwd))
        let episode
        try {
          episode = await store.write(body.rev, ep => {
            if (ep.script.rows.some(row => row.no === no) === false) {
              throw new InputError(`镜头编号不存在：${no}。可用编号：${ep.script.rows.map(row => row.no).join('、') || '（暂无）'}`)
            }
            if (field === 'design') {
              // 分镜列=脚本卡 cards[no].design：版本递增+human 来源（缺卡=首版新建，阶段视图「—」占位编辑后即有卡）；
              // B15 设计引文批注锚的是旧 design 文本，改文后失配走既有降级语义（落库不拦、显示侧降级列表）
              const previous = ep.cards[no]
              ep.cards[no] = {
                rev: (Number.isSafeInteger(previous?.rev) ? previous.rev : 0) + 1,
                design: body.text,
                source: 'human',
                updatedAt: new Date().toISOString(),
              }
            } else {
              // 口播/画面：行字段原地改写——map 重建 rows，编号/顺序/其余行/分镜列全不动
              ep.script = {
                ...ep.script,
                rows: ep.script.rows.map(row => (row.no === no ? { ...row, [field]: body.text } : row)),
              }
            }
          })
        } catch (error) {
          if (error instanceof ConflictError) {
            // 乐观冲突：409 带最新 episode（client 直接并屏对齐，重试即用新 rev）
            const latest = await store.read()
            return sendJson(res, 409, { error: error.message, rev: latest.rev, episode: latest })
          }
          throw error
        }
        return sendJson(res, 200, { ok: true, no, field, rev: episode.rev, episode, note: ROW_EDIT_NOTE })
      }
      if (path === '/deepboard-dev/api/canvas' && req.method === 'GET') {
        return sendJson(res, 200, await storeFor(await cwdFrom(url.searchParams.get('cwd'))).readCanvas())
      }
      if (path === '/deepboard-dev/api/canvas' && req.method === 'PUT') {
        const body = await readJson(req)
        await storeFor(await cwdFrom(body?.cwd)).saveCanvas(body)
        return sendJson(res, 200, { ok: true })
      }
      // ── S12-N2 画布图结构摘要：AI 查询工具 studio_get_canvas 的数据源（与工具共用 canvasGraphSummary）──
      if (path === '/deepboard-dev/api/canvas-graph' && req.method === 'GET') {
        const dir = await cwdFrom(url.searchParams.get('cwd'))
        const summary = await canvasGraphSummary(storeFor(dir), url.searchParams.get('focus') ?? '')
        return sendJson(res, 200, summary)
      }
      // ── S16-B EM 只读适配器：EM 项目账本聚合摘要（画布 EM 卡活取数据源；聚合优先，禁止全量铺卡）──
      // 围栏：不限定项目目录内（EM 项目本来就在别处），但 emCwd 必须绝对路径且存在（含 .em/state.md）——
      // 参数缺失/相对路径 400、目录缺失/非 EM 项目 404（InputError/NotFoundError 惯例，解析宽容在 lib/em_summary.js）。
      if (path === '/deepboard-dev/api/em/summary' && req.method === 'GET') {
        const summary = await readEmSummary(url.searchParams.get('emCwd') ?? '')
        return sendJson(res, 200, { ok: true, summary })
      }
      // ── S16-C kb 知识卡只读适配器：vault 最近卡列表 + 单卡读取（画布 kb_card 活取数据源）──
      // vault 全程只读；vault 来源：URL 参数 > KB_VAULT 环境变量 > ~/.kb/config.toml（运行时读配置，
      // 不硬编码；都没有 → KbNotConfiguredError 400「kb 未配置」）。file 围栏：realpath 后必须落在
      // vault 内，防穿越。解析宽容在 lib/kb_vault.js（纯解析层 lib/kb_cards.js，client 可共用）。
      if (path === '/deepboard-dev/api/kb/recent' && req.method === 'GET') {
        const vault = await resolveKbVault(url.searchParams.get('vault') ?? '')
        const since = Number(url.searchParams.get('since') ?? '')
        const cards = await listKbCards(vault, { since: Number.isFinite(since) && since > 0 ? since : 0 })
        return sendJson(res, 200, { ok: true, vault, cards })
      }
      if (path === '/deepboard-dev/api/kb/card' && req.method === 'GET') {
        const vault = await resolveKbVault(url.searchParams.get('vault') ?? '')
        const card = await readKbCard(vault, url.searchParams.get('file') ?? '')
        return sendJson(res, 200, { ok: true, card })
      }
      // ── S16-D 能力包清单：官方包+本地目录包扫描（palette 数据源；技能复用 BUILTIN_SKILLS 现成清单）──
      // cwd=项目目录（宽容：缺失/相对/不存在 → 只回官方+全局包不 400，扫描层 lib/packs.js 自容错）。
      if (path === '/deepboard-dev/api/packs' && req.method === 'GET') {
        const packs = await listPacks({ projectCwd: url.searchParams.get('cwd') ?? '' })
        return sendJson(res, 200, { ok: true, packs, skills: BUILTIN_SKILLS })
      }
      // ── S17-B 工作流包绑定：项目级单包互斥（R0-1），绑定文件 <cwd>/.deepboard/pack.json（R0-2）──
      // GET 带一次性存量认领副作用（R0-7）：无绑定文件且 .studio/episode.json 存在 → 写 official:media
      // 绑定（落盘显式文件为准，此后不被推断回去）。坏绑定文件不自动改写（binding.corrupt=true 报告，
      // 修复走 PUT 覆盖 / DELETE 删除这两个显式端点）。
      if (path === '/deepboard-dev/api/pack-binding' && req.method === 'GET') {
        const dir = await cwdFrom(url.searchParams.get('cwd'))
        const binding = await resolvePackBinding(dir)
        return sendJson(res, 200, { ok: true, binding })
      }
      if (path === '/deepboard-dev/api/pack-binding' && req.method === 'PUT') {
        const body = await readJson(req)
        const dir = await cwdFrom(body?.cwd)
        const packId = typeof body?.packId === 'string' ? body.packId.trim() : ''
        if (packId === '') throw new InputError('缺少 packId（要绑定的包 id，如 official:media；清单见 GET /deepboard-dev/api/packs）')
        const packs = await listPacks({ projectCwd: dir })
        if (packs.some(pack => pack?.id === packId) === false) {
          throw new InputError(`未知包 id：${packId}（本项目可用清单见 GET /deepboard-dev/api/packs?cwd=）`)
        }
        const written = await writePackBinding(dir, packId)
        return sendJson(res, 200, { ok: true, binding: { bound: true, packId: written.packId, boundAt: written.boundAt, source: 'file', corrupt: false } })
      }
      if (path === '/deepboard-dev/api/pack-binding' && req.method === 'DELETE') {
        const dir = await cwdFrom(url.searchParams.get('cwd'))
        await clearPackBinding(dir)
        return sendJson(res, 200, { ok: true, binding: { bound: false, corrupt: false } })
      }
      // ── S17-C 包阶段态：非媒体包（或媒体裸目录无 episode）的阶段进度存 .deepboard/stages.json。
      // GET 惰性初始化（首次访问落盘 first-active 其余 locked）；媒体包+有 episode → source:'episode'
      // （阶段态走 episode.stages 现状，本端点不碰）；未绑/包未声明 stages → source:'none'（侧栏隐藏）。
      const declaredPackStagesOf = async dir => {
        const binding = await resolvePackBinding(dir)
        if (binding.bound !== true) return { binding: null, pack: null, declared: [] }
        const packs = await listPacks({ projectCwd: dir })
        const pack = packs.find(item => item?.id === binding.packId) ?? null
        const declared = Array.isArray(pack?.stages) ? pack.stages : []
        return { binding, pack, declared }
      }
      const packStageStateOf = async dir => {
        const { binding, pack, declared } = await declaredPackStagesOf(dir)
        if (binding === null || declared.length === 0) return { source: 'none' }
        if (binding.packId === MEDIA_PACK_ID) {
          // 媒体阶段态以 episode.stages 为准（现状锚）；裸目录无 episode 落包自管
          try {
            const episode = await storeFor(dir).read()
            if (episode?.stages !== null && typeof episode.stages === 'object') return { source: 'episode' }
          } catch (error) {
            if (error?.missingEpisode !== true) throw error
          }
        }
        const onDisk = parseStageStateDoc(await readStageStateText(dir))
        if (onDisk !== null && onDisk.packId === binding.packId) {
          return { source: 'pack', packId: onDisk.packId, stages: onDisk.stages, rev: onDisk.rev }
        }
        // 首次访问 / 换绑后重置：惰性初始化落盘（显式文件为准）
        const created = await writeStageState(dir, binding.packId, initialStageStatesOf(declared), 1)
        return { source: 'pack', packId: created.packId, stages: created.stages, rev: created.rev }
      }
      if (path === '/deepboard-dev/api/pack-stages' && req.method === 'GET') {
        const dir = await cwdFrom(url.searchParams.get('cwd'))
        return sendJson(res, 200, { ok: true, ...(await packStageStateOf(dir)) })
      }
      if (path === '/deepboard-dev/api/pack-stages/advance' && req.method === 'POST') {
        const body = await readJson(req)
        const dir = await cwdFrom(body?.cwd)
        const mode = body?.mode === 'skip' ? 'skip' : 'advance'
        const current = await packStageStateOf(dir)
        if (current.source !== 'pack') {
          throw new InputError(current.source === 'episode'
            ? '媒体项目阶段态走 episode.stages：请用 /deepboard-dev/api/stages/advance'
            : '当前项目无包自管阶段（未绑定或绑定包未声明 stages）')
        }
        if (!Number.isSafeInteger(body?.rev)) throw new InputError('rev 缺少：乐观版本号（取自最近一次 pack-stages 读取）')
        if (body.rev !== current.rev) {
          const error = new ConflictError(`版本冲突：stages.json 当前 rev=${current.rev}，提交基于 rev=${body.rev}；请先重新读取`)
          error.currentRev = current.rev
          throw error
        }
        const { binding, declared } = await declaredPackStagesOf(dir)
        const declaredKeys = declared.map(stage => (typeof stage === 'string' ? stage : stage?.key)).filter(key => typeof key === 'string' && key !== '')
        let next
        try {
          next = advanceStageStates(current.stages, declaredKeys, mode)
        } catch (error) {
          throw new InputError(error?.message ?? '阶段推进失败')
        }
        const written = await writeStageState(dir, binding.packId, next, current.rev + 1)
        return sendJson(res, 200, { ok: true, source: 'pack', packId: written.packId, stages: written.stages, rev: written.rev })
      }
      if (path === '/deepboard-dev/api/pick-directory' && req.method === 'POST') {
        return sendJson(res, 200, await pickDirectory())
      }
      if (path === '/deepboard-dev/api/pick-file' && req.method === 'POST') {
        return sendJson(res, 200, await pickFile())
      }
      if (path === '/deepboard-dev/api/pick-asset' && req.method === 'POST') {
        return sendJson(res, 200, await pickAsset())
      }
      // S17-E'：任意文件选择（裸画布/中性项目的导入入口——不限制扩展名）
      if (path === '/deepboard-dev/api/pick-any-file' && req.method === 'POST') {
        return sendJson(res, 200, await pickAnyFile())
      }
      // 素材归档导入（A1）：把项目外选中的素材复制进 <cwd>/01_素材/外部导入/，节点改存项目内绝对路径，
      // 预览/AI 读取全链（relPathUnder→/deepboard-dev/api/file）即通；重名自动加序号 -2/-3。
      if (path === '/deepboard-dev/api/import-asset' && req.method === 'POST') {
        const body = await readJson(req)
        const dir = await cwdFrom(body?.cwd)
        const src = typeof body?.path === 'string' ? body.path.trim() : ''
        if (src === '') throw new InputError('缺少 path 参数（素材绝对路径）')
        const info = await stat(src).catch(error => {
          if (error?.code === 'ENOENT') throw new NotFoundError(`素材文件不存在：${src}`)
          throw error
        })
        if (!info.isFile()) throw new InputError(`path 不是文件：${src}`)
        const neutral = body?.neutral === true || (await hasMediaTrace(dir)) === false
        const importDir = neutral ? join(dir, '文件', '外部导入') : join(dir, '01_素材', '外部导入')
        await mkdir(importDir, { recursive: true })
        const base = basename(src)
        const dot = base.lastIndexOf('.')
        const stem = dot > 0 ? base.slice(0, dot) : base
        const ext = dot > 0 ? base.slice(dot) : ''
        let target = join(importDir, base)
        for (let n = 2; n < 1000; n += 1) {
          const exists = await stat(target).then(() => true).catch(error => {
            if (error?.code === 'ENOENT') return false
            throw error
          })
          if (!exists) break
          target = join(importDir, `${stem}-${n}${ext}`)
        }
        await copyFile(src, target)
        // rel 按实际落点实算（neutral 分流后可能是 文件/外部导入/，硬编码 01_素材 会错位）
        const rel = relative(dir, target).split(sep).join('/')
        return sendJson(res, 200, { ok: true, abs: target, rel })
      }
      // ── S15-A 剪贴板上传：图片/文件粘贴 → 落 01_素材/剪贴板/ → 建素材卡 ──
      // raw body（binary）+ x-filename 头传文件名（免 multipart 依赖）；20MB 上限；时间戳防重。
      if (path === '/deepboard-dev/api/upload' && req.method === 'POST') {
        const dir = await cwdFrom(url.searchParams.get('cwd'))
        const rawName = (req.headers['x-filename'] ?? 'paste.bin').toString()
        // 文件名安全化：只留字母数字点横线下划线中文，其余换下划线；空名兜底
        const safe = rawName.replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^\.+/, '') || 'paste.bin'
        const dot = safe.lastIndexOf('.')
        const stem = dot > 0 ? safe.slice(0, dot) : safe
        const ext = dot > 0 ? safe.slice(dot) : ''
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) // YYYYMMDDHHmmss
        const pasteDir = join(dir, '01_素材', '剪贴板')
        await mkdir(pasteDir, { recursive: true })
        let target = join(pasteDir, `${stamp}_${safe}`)
        for (let n = 2; n < 1000; n += 1) {
          const exists = await stat(target).then(() => true).catch(error => {
            if (error?.code === 'ENOENT') return false
            throw error
          })
          if (!exists) break
          target = join(pasteDir, `${stamp}_${stem}-${n}${ext}`)
        }
        const chunks = []
        let length = 0
        for await (const chunk of req) {
          length += chunk.length
          if (length > MAX_UPLOAD_BYTES) {
            res.statusCode = 413
            return sendJson(res, 413, { ok: false, error: '粘贴内容超过 20MB 上限' })
          }
          chunks.push(chunk)
        }
        await writeFile(target, Buffer.concat(chunks))
        return sendJson(res, 200, { ok: true, abs: target, rel: `01_素材/剪贴板/${basename(target)}` })
      }
      // ── S15-B/P38 更新自检代理：host 侧拉私有源 packument，只回 dist-tags.latest ──
      // client 页面跨域 fetch 私有源会被浏览器安全策略拦（表现为「检查不到新版本」），走同源端点彻底绕开。
      if (path === '/deepboard-dev/api/latest-version' && req.method === 'GET') {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 10000)
        try {
          const response = await fetch(REGISTRY_PACKUMENT_URL, {
            headers: { accept: 'application/json' },
            signal: controller.signal,
          })
          if (response.ok === false) throw new Error(`HTTP ${response.status}`)
          const meta = await response.json()
          const latest = meta?.['dist-tags']?.latest
          return sendJson(res, 200, { ok: true, latest: typeof latest === 'string' ? latest : '' })
        } catch (error) {
          return sendJson(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) })
        } finally {
          clearTimeout(timer)
        }
      }
      // ── B1 回复落画布：AI 卡处理轮次结束后，client 把本轮最终回复 POST 上来落成文本产物卡 ──
      // 与 studio_write_artifact 的 text 分支同款落盘/登记/落位：.md 进 02_AI产出/<轮次>/，
      // episode 记条目（origin 带发起卡与会话），画布生成产物节点并从发起卡连线（2s 轮询自动并屏）。
      if (path === '/deepboard-dev/api/push-reply' && req.method === 'POST') {
        const body = await readJson(req)
        const dir = await cwdFrom(body?.cwd)
        const text = typeof body?.text === 'string' ? body.text : ''
        if (text.trim() === '') throw new InputError('text 缺少：AI 最终回复全文')
        const requestedNode = typeof body?.nodeId === 'string' ? body.nodeId.trim() : ''
        const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
        // B8：推送落盘也登记会话→项目归属（client 传的 cwd=发起画布自己的项目，以此为准）
        rememberSessionCwd(sessionId, dir)
        const store = storeFor(dir)
        const turn = `t${Date.now().toString(36)}`
        const id = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
        const rel = `${ARTIFACTS_ROOT}/${turn}/${id}.md`
        const title = typeof body?.title === 'string' && body.title.trim() !== ''
          ? body.title.trim()
          : `AI 回复 · ${new Date().toTimeString().slice(0, 5)}`
        await mkdir(join(dir, ARTIFACTS_ROOT, turn), { recursive: true })
        await writeFile(join(dir, rel), text, 'utf8')
        const snapshot = await store.read()
        const episode = await store.write(snapshot.rev, ep => {
          if (!Array.isArray(ep.artifacts)) ep.artifacts = []
          ep.artifacts.push({ id, kind: 'text', title, rel, turn, origin: { nodeId: requestedNode, session: sessionId }, createdAt: new Date().toISOString() })
        })
        const canvas = await store.readCanvas()
        // 与工具同口径：发起卡必须在画布上才连线，缺省回退最近一次处理登记的发起元素
        const sourceNodeId = requestedNode !== '' && canvas.nodes[requestedNode] !== undefined
          ? requestedNode
          : (latestSourceOf(dir)?.nodeId ?? '')
        const effectiveSource = sourceNodeId !== '' && canvas.nodes[sourceNodeId] !== undefined ? sourceNodeId : ''
        const { prefix, startSeq, slots } = planArtifactNodes({ nodes: canvas.nodes, count: 1, sourceNodeId: effectiveSource })
        const nodeId = `${prefix}${startSeq}`
        const nextNodes = { ...canvas.nodes, [nodeId]: { kind: 'artifact', art: 'text', title, rel, ...slots[0] } }
        const nextEdges = [...canvas.edges]
        if (effectiveSource !== '') nextEdges.push({ from: effectiveSource, to: nodeId, seq: nextEdges.length })
        await store.saveCanvas({ nodes: nextNodes, edges: nextEdges })
        return sendJson(res, 200, { ok: true, turn, artifactId: id, nodeId, rel, episodeRev: episode.rev })
      }
      // ── S11/M3 右键菜单 host 端点 ──
      // 在系统中打开：client 先算出登记绝对路径，host 复核登记 + 围栏后交 Electron shell。
      if (path === '/deepboard-dev/api/open-path' && req.method === 'POST') {
        const body = await readJson(req)
        const dir = await cwdFrom(body?.cwd)
        const abs = await registeredAbsPathOf(dir, body?.path)
        await stat(abs).catch(error => {
          if (error?.code === 'ENOENT') throw new NotFoundError(`文件不存在：${abs}`)
          throw error
        })
        const via = await openInShell(abs)
        // P41d 探针：排查「资源管理器反复自动打开」——记录每次系统打开的路径与通道，下次复现即可实锤触发源
        ctx.logger?.info?.(`[open-path] 系统打开 ${abs}（via ${via}）`)
        return sendJson(res, 200, { ok: true, path: abs })
      }
      // 与上一版对比：两个产物 id → 行级 diff 行块（rows=[{type:'same'|'add'|'del', text, a?, b?}]）
      if (path === '/deepboard-dev/api/diff-artifacts' && req.method === 'GET') {
        const dir = await cwdFrom(url.searchParams.get('cwd'))
        const episode = await storeFor(dir).read()
        const artifactById = id => (Array.isArray(episode.artifacts) ? episode.artifacts : []).find(item => item?.id === id)
        const baseId = (url.searchParams.get('base') ?? '').trim()
        const targetId = (url.searchParams.get('target') ?? '').trim()
        const base = artifactById(baseId)
        const target = artifactById(targetId)
        if (base === undefined) throw new NotFoundError(`产物不存在：${baseId}`)
        if (target === undefined) throw new NotFoundError(`产物不存在：${targetId}`)
        const baseReal = await readArtifactFileReal(dir, base, baseId)
        const targetReal = await readArtifactFileReal(dir, target, targetId)
        const [baseText, targetText] = await Promise.all([readFile(baseReal, 'utf8'), readFile(targetReal, 'utf8')])
        return sendJson(res, 200, {
          ok: true,
          base: { id: base.id, title: base.title, rel: base.rel },
          target: { id: target.id, title: target.title, rel: target.rel },
          rows: lineDiff(baseText, targetText),
        })
      }
      // 回滚此版本：以上一版文件内容追加新版本副本（append-only，旧条目一律不删不改），
      // 新条目 derivedFrom 记被回滚卡（谱系保持线性 v1→v2→v3），画布自动落卡到被回滚卡正下方（不连线）。
      if (path === '/deepboard-dev/api/rollback-artifact' && req.method === 'POST') {
        const body = await readJson(req)
        const dir = await cwdFrom(body?.cwd)
        const store = storeFor(dir)
        const current = await store.read()
        const artifactId = typeof body?.artifactId === 'string' ? body.artifactId.trim() : ''
        const entry = (Array.isArray(current.artifacts) ? current.artifacts : []).find(item => item?.id === artifactId)
        if (entry === undefined) throw new NotFoundError(`产物不存在：${artifactId}`)
        const parentId = typeof entry.derivedFrom === 'string' ? entry.derivedFrom : ''
        const parent = parentId !== '' ? current.artifacts.find(item => item?.id === parentId) ?? null : null
        if (parent === null) throw new InputError('该产物没有上一版（首版或无派生来源），无可回滚')
        const parentReal = await readArtifactFileReal(dir, parent, parentId)
        const turn = `t${Date.now().toString(36)}`
        const taken = new Set(current.artifacts.map(item => item?.id))
        let newId = `rb${Date.now().toString(36)}`
        while (taken.has(newId)) newId = `rb${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`
        const dot = parent.rel.lastIndexOf('.')
        const ext = dot >= 0 ? parent.rel.slice(dot) : '.bin'
        const rel = `${ARTIFACTS_ROOT}/${turn}/${newId}${ext}`
        const title = typeof body?.title === 'string' && body.title.trim() !== '' ? body.title.trim() : `${parent.title}（回滚）`
        await mkdir(join(dir, ARTIFACTS_ROOT, turn), { recursive: true })
        await copyFile(parentReal, join(dir, rel))
        const episode = await store.write(current.rev, ep => {
          ep.artifacts.push({
            id: newId,
            kind: entry.kind,
            title,
            rel,
            turn,
            derivedFrom: entry.id,
            origin: { nodeId: '', session: '' },
            createdAt: new Date().toISOString(),
          })
        })
        // 画布落位：被回滚卡正下方（planDerivedArtifactSlots 同款防撞），找不到卡（已删）就不落
        const canvas = await store.readCanvas()
        const clickedNodeId = Object.keys(canvas.nodes)
          .find(id => canvas.nodes[id]?.kind === 'artifact' && canvas.nodes[id]?.rel === entry.rel) ?? ''
        let nodeId = ''
        if (clickedNodeId !== '') {
          const { prefix, startSeq } = planArtifactNodes({ nodes: canvas.nodes, count: 1, sourceNodeId: clickedNodeId })
          const [slot] = planDerivedArtifactSlots({ nodes: canvas.nodes, upstreamNode: canvas.nodes[clickedNodeId], count: 1 })
          nodeId = `${prefix}${startSeq}`
          const node = { kind: 'artifact', art: entry.kind, title, rel, ...slot }
          if (typeof entry.mime === 'string' && entry.mime !== '') node.mime = entry.mime
          await store.saveCanvas({ nodes: { ...canvas.nodes, [nodeId]: node } })
        }
        return sendJson(res, 200, {
          ok: true,
          artifact: { id: newId, kind: entry.kind, title, rel, turn, derivedFrom: entry.id },
          nodeId,
          episode,
        })
      }
      // ── S13-T3 素材整理（登记感知）：moveFile + 画布素材节点登记一体跟随（M2 断链课：挪文件必同步登记） ──
      // from 必须是画布已登记素材（asset 节点 path，绝对/项目内相对均可）且在项目内；
      // to 只允许 01_素材/<单级类别>/（原始素材层只进不改，AI 只能归类）；
      // 成品目录（03_草稿/04_成片）只允许晋升写入 → 403。目标重名自动加序号 -2/-3，绝不覆盖。
      if (path === '/deepboard-dev/api/organize-asset' && req.method === 'POST') {
        const body = await readJson(req)
        const dir = await cwdFrom(body?.cwd)
        const from = typeof body?.from === 'string' ? body.from.trim() : ''
        const to = typeof body?.to === 'string' ? body.to.trim() : ''
        if (from === '') throw new InputError('缺少 from 参数（已登记素材的路径）')
        if (to === '') throw new InputError('缺少 to 参数（目标目录，如 01_素材/口播）')
        const category = organizeTargetCategoryOf(to)
        if (category === null) {
          // 403 分两种文案：写成品目录（越层禁令）与目标不在原始素材层（归类口径）
          const forbidden = new InputError(assetLayerOf(to) === 'deliverable'
            ? '成品目录（03_草稿/04_成片）只允许晋升写入，整理工具不得写入'
            : `整理目标只允许 ${RAW_ASSETS_ROOT}/<类别>/（原始素材层归类）`)
          forbidden.status = 403
          throw forbidden
        }
        const store = storeFor(dir)
        const canvas = await store.readCanvas()
        // from 登记校验：精确匹配画布素材节点登记（samePath 同判口径：Windows 不分大小写）
        const fromAbs = resolve(isAbsolute(from) ? from : join(dir, from))
        const hitNodeIds = Object.entries(canvas.nodes ?? {})
          .filter(([, node]) => node !== null && typeof node === 'object'
            && node.kind === 'asset' && typeof node.path === 'string' && node.path !== ''
            && samePath(isAbsolute(node.path) ? node.path : join(dir, node.path), fromAbs))
          .map(([id]) => id)
        if (hitNodeIds.length === 0) {
          const forbidden = new InputError('from 未登记为画布素材（只允许整理画布登记过的素材），已拒绝')
          forbidden.status = 403
          throw forbidden
        }
        const baseReal = await realpath(dir)
        const fromReal = await realpath(fromAbs).catch(error => {
          if (error?.code === 'ENOENT') throw new NotFoundError(`素材文件不存在：${fromAbs}`)
          throw error
        })
        // 项目外素材不支持整理（挪走会丢用户原文件；外部素材走「+素材」的复制归档通道）
        if (fromReal !== baseReal && !fromReal.startsWith(baseReal + sep)) {
          const forbidden = new InputError('项目外素材不支持整理（用「+素材」导入会复制归档进项目）')
          forbidden.status = 403
          throw forbidden
        }
        const targetDir = join(dir, RAW_ASSETS_ROOT, category)
        await mkdir(targetDir, { recursive: true })
        const targetDirReal = await realpath(targetDir)
        if (targetDirReal !== baseReal && !targetDirReal.startsWith(baseReal + sep)) {
          const forbidden = new InputError('归类目标越出项目目录，已拒绝')
          forbidden.status = 403
          throw forbidden
        }
        const base = basename(fromReal)
        const dot = base.lastIndexOf('.')
        const stem = dot > 0 ? base.slice(0, dot) : base
        const ext = dot > 0 ? base.slice(dot) : ''
        let target = join(targetDirReal, base)
        for (let n = 2; n < 1000; n += 1) {
          const exists = await stat(target).then(() => true).catch(error => {
            if (error?.code === 'ENOENT') return false
            throw error
          })
          if (!exists) break
          target = join(targetDirReal, `${stem}-${n}${ext}`)
        }
        await rename(fromReal, target)
        // 登记跟随：所有指向旧路径的素材节点一体改存新绝对路径（rel/path 一体，防素材卡断链）
        const nextNodes = { ...canvas.nodes }
        for (const id of hitNodeIds) nextNodes[id] = { ...nextNodes[id], path: target }
        await store.saveCanvas({ nodes: nextNodes })
        return sendJson(res, 200, {
          ok: true,
          from: fromReal,
          abs: target,
          rel: `${RAW_ASSETS_ROOT}/${category}/${basename(target)}`,
          category,
          nodes: hitNodeIds,
        })
      }
      // ── S13-T3 晋升一等动作：02_AI产出 产物 → 成品目录（copyFile，02 原件不动——素材回收.py 的
      // Rxx 文件名匹配以 02 原件为准，链路不断）；dest 白名单按类型：text/transcript → 03_草稿（定稿），
      // 媒体/文件 → 04_成片；白名单外 403。episode 追加 promotedFrom 标记条目（append-only，不动原条目）。
      if (path === '/deepboard-dev/api/promote-artifact' && req.method === 'POST') {
        const body = await readJson(req)
        const dir = await cwdFrom(body?.cwd)
        const store = storeFor(dir)
        const current = await store.read()
        const artifactId = typeof body?.artifactId === 'string' ? body.artifactId.trim() : ''
        const entry = (Array.isArray(current.artifacts) ? current.artifacts : []).find(item => item?.id === artifactId)
        if (entry === undefined) throw new NotFoundError(`产物不存在：${artifactId}`)
        const whitelist = promoteDestWhitelist(entry.kind)
        let dest = typeof body?.dest === 'string' ? body.dest.trim().replace(/\\/g, '/').replace(/\/+$/, '') : ''
        if (dest === '') dest = whitelist[0] // 缺省按类型取首选成品目录
        if (whitelist.includes(dest) === false) {
          const forbidden = new InputError(`dest 不在晋升白名单：${entry.kind} 类型只允许 ${whitelist.join(' / ')}`)
          forbidden.status = 403
          throw forbidden
        }
        const srcReal = await readArtifactFileReal(dir, entry, artifactId)
        const baseReal = await realpath(dir)
        const destDir = join(dir, dest)
        await mkdir(destDir, { recursive: true })
        const destDirReal = await realpath(destDir)
        if (destDirReal !== baseReal && !destDirReal.startsWith(baseReal + sep)) {
          const forbidden = new InputError('晋升目标越出项目目录，已拒绝')
          forbidden.status = 403
          throw forbidden
        }
        // 目标重名自动加序号 -2/-3（import-asset 同款），绝不覆盖既有成品
        const base = basename(srcReal)
        const dot = base.lastIndexOf('.')
        const stem = dot > 0 ? base.slice(0, dot) : base
        const ext = dot > 0 ? base.slice(dot) : ''
        let target = join(destDirReal, base)
        for (let n = 2; n < 1000; n += 1) {
          const exists = await stat(target).then(() => true).catch(error => {
            if (error?.code === 'ENOENT') return false
            throw error
          })
          if (!exists) break
          target = join(destDirReal, `${stem}-${n}${ext}`)
        }
        await copyFile(srcReal, target)
        const episode = await store.write(current.rev, ep => {
          const taken = new Set((Array.isArray(ep.artifacts) ? ep.artifacts : []).map(item => item?.id))
          let newId = `pm${Date.now().toString(36)}`
          while (taken.has(newId)) newId = `pm${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`
          ep.artifacts.push({
            id: newId,
            kind: entry.kind,
            title: entry.title,
            rel: `${dest}/${basename(target)}`,
            turn: entry.turn,
            promotedFrom: entry.id,
            origin: { nodeId: '', session: '' },
            createdAt: new Date().toISOString(),
          })
        })
        const promoted = episode.artifacts[episode.artifacts.length - 1]
        return sendJson(res, 200, {
          ok: true,
          artifact: {
            id: promoted.id,
            kind: promoted.kind,
            title: promoted.title,
            rel: promoted.rel,
            promotedFrom: promoted.promotedFrom,
          },
          abs: target,
          episode,
        })
      }
      // ── S13-T2 登记表围栏：项目内相对路径照旧（realpath 项目围栏）；绝对路径只放行
      // 画布登记过的素材/产物（registeredAllowlistOf 三来源精确匹配），表外绝对路径照旧 403——
      // 路径穿越口子不开，MIME 白名单保持不动。 ──
      if (path === '/deepboard-dev/api/file' && req.method === 'GET') {
        const dir = await cwdFrom(url.searchParams.get('cwd'))
        const requested = url.searchParams.get('path') ?? ''
        if (requested.trim() === '') throw new InputError('缺少 path 参数（项目内相对路径，或画布已登记素材/产物的绝对路径）')
        const baseReal = await realpath(dir)
        let targetReal
        if (isAbsolute(requested)) {
          // 绝对路径：登记表精确匹配放行（未登记 403），再复核文件存在
          const hit = await registeredAbsPathOf(dir, requested)
          targetReal = await realpath(hit).catch(error => {
            if (error?.code === 'ENOENT') throw new NotFoundError(`文件不存在：${requested}`)
            throw error
          })
        } else {
          // 项目内相对路径：照旧走 realpath 项目围栏
          targetReal = await realpath(join(dir, requested)).catch(error => {
            if (error?.code === 'ENOENT') throw new NotFoundError(`文件不存在：${requested}`)
            throw error
          })
          if (targetReal !== baseReal && !targetReal.startsWith(baseReal + sep)) {
            const forbidden = new InputError('路径越出项目目录，已拒绝')
            forbidden.status = 403
            throw forbidden
          }
        }
        const mime = MIME_BY_EXT[extname(targetReal).toLowerCase()]
        if (mime === undefined) {
          const bad = new InputError(`不支持的文件类型：${extname(targetReal) || '（无扩展名）'}`)
          bad.status = 400
          throw bad
        }
        // P22：支持 HTTP Range（206/Content-Range/Accept-Ranges）——没有它浏览器 <video> 无法 seek，
        // moov 在文件尾/多音轨封装的 MP4（B 站下载常例）会「画面能播没声音」。
        const stat = await import('node:fs/promises').then(fs => fs.stat(targetReal))
        const fileSize = stat.size
        const rangeHeader = req.headers.range
        if (typeof rangeHeader === 'string' && /^bytes=/.test(rangeHeader)) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
          let start = match && match[1] !== '' ? Number(match[1]) : 0
          let end = match && match[2] !== '' && match[2] !== '' ? Number(match[2]) : fileSize - 1
          if (!Number.isSafeInteger(start) || start < 0 || start >= fileSize) start = 0
          if (!Number.isSafeInteger(end) || end >= fileSize || end < start) end = fileSize - 1
          res.writeHead(206, {
            'content-type': mime,
            'content-length': String(end - start + 1),
            'content-range': `bytes ${start}-${end}/${fileSize}`,
            'accept-ranges': 'bytes',
            'cache-control': 'no-store',
          })
          createReadStream(targetReal, { start, end }).on('error', () => res.end()).pipe(res)
          return
        }
        res.writeHead(200, {
          'content-type': mime,
          'content-length': String(fileSize),
          'accept-ranges': 'bytes',
          'cache-control': 'no-store',
        })
        const stream = createReadStream(targetReal)
        stream.on('error', () => res.end())
        stream.pipe(res)
        return
      }
      return sendJson(res, 404, { error: '接口不存在' })
    } catch (error) {
      if (typeof error?.status === 'number') return sendJson(res, error.status, { error: error.message })
      if (error instanceof NotFoundError && error.missingEpisode === true) {
        return sendJson(res, 404, {
          error: error.message,
          usage: '工作台未初始化：在画布向导里填「项目目录 + 逐字稿 md 路径」即可；agent 兼容：GET /deepboard-dev/api/bootstrap?md=<逐字稿相对路径>',
        })
      }
      if (error instanceof InputError) return sendJson(res, 400, { error: error.message })
      if (error instanceof ConflictError) return sendJson(res, 409, { error: error.message })
      if (error instanceof NotFoundError) return sendJson(res, 404, { error: error.message })
      if (error instanceof UnavailableError) return sendJson(res, 503, { error: error.message })
      ctx.logger?.error?.(error instanceof Error ? error : new Error(String(error)))
      return sendJson(res, 500, { error: 'dsh-deepboard-dev 数据暂时不可用' })
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/deepboard-dev/api/info', handler: infoHandler }), 'deepboard-dev: info')
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/deepboard-dev/api', handler: api }), 'deepboard-dev: api')

  // tools 注册双保险：主路 ctx.inject(['tools'])（remote 同款）；inject 缺失时兜底 ctx.tools 直注。tools 不进导出 inject，免得旧 harness 缺服务时 apply 挂起。
  const definitions = toolDefinitions({
    resolveCwd,
    storeFor,
    latestSourceOf,
    // B8：client 登记的 sessionId->cwd 表（exec 缺 header.cwd 时的归属兜底）
    sessionCwdOf: sessionId => sessionCwds.get(sessionId) ?? '',
  })
  let toolsRegistered = false
  try {
    ctx.inject?.(['tools'], tc => {
      const tools = tc.get('tools')
      if (tools?.register === undefined) return
      toolsRegistered = true
      for (const definition of definitions) tc.effect(() => tools.register(definition))
    })
  } catch {}
  if (!toolsRegistered && typeof ctx.inject !== 'function') {
    for (const definition of definitions) {
      try { ctx.tools?.register?.(definition) } catch {}
    }
  }
}
