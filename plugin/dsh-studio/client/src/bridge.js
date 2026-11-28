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

export function buildCardPrompt({ episode, row, card, annotations }) {
  const template = typeof episode?.promptTemplate === 'string' && episode.promptTemplate.trim() !== ''
    ? episode.promptTemplate
    : FALLBACK_TEMPLATE
  const design = typeof card?.design === 'string' && card.design.trim() !== '' ? card.design : '（尚无设计，请从零设计）'
  const no = row?.no ?? ''
  let text = template
    .replaceAll('{no}', no)
    .replaceAll('{voice}', row?.voice ?? '')
    .replaceAll('{design}', design)
    .replaceAll('{annotations}', annotations.map(formatAnnotation).join('\n'))
  text += `\n请用 studio_write_card 工具回写 ${no} 的画面设计`
  return text.length > MAX_PROMPT ? text.slice(0, MAX_PROMPT) : text
}

export function buildAiNodePrompt({ instruction, materials, skipped }) {
  const list = materials.map((item, index) => `${index + 1}. ${item}`)
  let text = `${instruction}\n\n引用素材（按连线顺序）：\n${list.join('\n')}`
  if (skipped > 0) text += '\n（未知节点已略过）'
  text += '\n\n请基于以上素材处理，结果用 studio_write_card 回写对应镜头（多镜头时多次调用）'
  return text.length > MAX_PROMPT ? text.slice(0, MAX_PROMPT) : text
}
