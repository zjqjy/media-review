// 会话桥与发 AI 组装：判定当前会话、prompt 队列直通、卡片/AI 元素的 prompt 模板。判定与 retain 语义照抄 synapse。
const SESSION_SOURCE = 'dsh-studio'
export const NO_SESSION = '发送失败：没有正在打开的会话'
export const MAX_PROMPT = 4000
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

export async function sendPrompt(ctx, text, { boundSessionId, onFallback } = {}) {
  const target = sessionTarget(ctx, boundSessionId)
  if (target === null) throw new Error(NO_SESSION)
  if (target.fallback && typeof onFallback === 'function') onFallback()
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
}

export function formatAnnotation(annotation) {
  return `[${KIND_LABEL[annotation.kind] ?? annotation.kind}] ${annotation.quote} → ${annotation.text}`
}

export function pendingAnnotationsOf(episode, rxx) {
  return (episode?.annotations ?? []).filter(item => item.rxx === rxx && item.resolved === false)
}

// 尾部固定「项目目录：」行（AI 调 studio_* 工具的 cwd 依据），截断不吞掉该行。
function withProjectCwd(text, projectCwd) {
  const body = text.length > MAX_PROMPT ? text.slice(0, MAX_PROMPT) : text
  return typeof projectCwd === 'string' && projectCwd !== '' ? `${body}\n项目目录：${projectCwd}` : body
}

export function buildCardPrompt({ episode, row, card, annotations, projectCwd }) {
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
  return withProjectCwd(text, projectCwd)
}

// AI 元素上游素材收集：容器节点展开成员（条目带容器标题前缀）；直连成员也带其容器前缀。
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])

export function collectAiMaterials({ id, nodes, edges, episode }) {
  const all = nodes ?? []
  const groupsById = new Map(all.filter(node => node.type === 'group').map(node => [node.id, node]))
  const incoming = (edges ?? []).filter(edge => edge.target === id)
  const rowsByNo = Object.fromEntries((episode?.script?.rows ?? []).map(row => [row.no, row]))
  const describe = (source, prefix) => {
    if (source?.type === 'shot') {
      const rxx = source.data?.rxx
      const card = episode?.cards?.[rxx] ?? null
      const pending = pendingAnnotationsOf(episode, rxx)
      return [
        [
          `${prefix}[${rxx}] 口播：${rowsByNo[rxx]?.voice ?? '（无）'}`,
          `${prefix}画面设计：${typeof card?.design === 'string' && card.design.trim() !== '' ? card.design : '（尚无设计，请从零设计）'}`,
          pending.length > 0
            ? `${prefix}未决批注：\n${pending.map(formatAnnotation).join('\n')}`
            : `${prefix}未决批注：无`,
        ].join('\n'),
      ]
    }
    if (source?.type === 'deliverable') {
      return [`${prefix}[${source.data?.rxx || '—'}] 成品段`]
    }
    if (source?.type === 'sticky' || source?.type === 'text') {
      const text = typeof source.data?.text === 'string' ? source.data.text.trim() : ''
      return [`${prefix}[便签] ${text === '' ? '（空）' : text.slice(0, 80)}`]
    }
    if (source?.type === 'asset') {
      const assetPath = typeof source.data?.path === 'string' ? source.data.path : ''
      const base = assetPath.split(/[\\/]/).pop() ?? ''
      const dot = assetPath.lastIndexOf('.')
      const ext = dot >= 0 ? assetPath.slice(dot).toLowerCase() : ''
      const hint = IMAGE_EXTS.has(ext) ? '（可用 Read 工具查看图片内容）' : ''
      return [`${prefix}[素材] ${base} · ${assetPath}${hint}`]
    }
    return null
  }
  const materials = []
  let skipped = 0
  for (const edge of incoming) {
    const source = all.find(item => item.id === edge.source)
    if (source?.type === 'group') {
      const title = typeof source.data?.title === 'string' && source.data.title !== '' ? source.data.title : '容器'
      for (const memberId of Array.isArray(source.data?.members) ? source.data.members : []) {
        const lines = describe(all.find(item => item.id === memberId), `[${title}] `)
        if (lines === null) skipped += 1
        else materials.push(...lines)
      }
      continue
    }
    const group = typeof source?.parentId === 'string' ? groupsById.get(source.parentId) : undefined
    const prefix = group !== undefined ? `[${group.data?.title ?? '容器'}] ` : ''
    const lines = describe(source, prefix)
    if (lines === null) skipped += 1
    else materials.push(...lines)
  }
  return { materials, skipped }
}

export function buildAiNodePrompt({ instruction, materials, skipped, projectCwd, skill }) {
  const list = materials.map((item, index) => `${index + 1}. ${item}`)
  let text = instruction
  if (skill !== null && skill !== undefined && typeof skill.id === 'string' && skill.id !== '') {
    text += typeof skill.hint === 'string' && skill.hint !== ''
      ? `\n【技能指令】处理本任务时使用技能 ${skill.id}：${skill.hint}`
      : `\n【技能指令】处理本任务时使用技能 ${skill.id}`
  }
  text += `\n\n引用素材（按连线顺序）：\n${list.join('\n')}`
  if (skipped > 0) text += '\n（未知节点已略过）'
  text += '\n\n请基于以上素材处理，结果用 studio_write_card 回写对应镜头（多镜头时多次调用）'
  return withProjectCwd(text, projectCwd)
}
