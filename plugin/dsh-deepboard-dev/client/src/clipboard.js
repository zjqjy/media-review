// ── B18 画布元素复制粘贴：剪贴板序列化/回放的纯函数集（node 单测直测，不 import React/DOM）──
// 口径（用户拍板）：便签/文本/AI 卡可复制（AI 副本=新卡不绑会话，指令/预设照抄便于复用）；
// 素材/产物卡复制=引用同一文件的登记副本（同 rel 多卡；副本卡删除只删卡不删登记，episode 档案不动）；
// 镜头卡不给复制（P30 先例：同 rxx 两张卡无意义）；容器/网页卡不在本批范围。
// 存储：内存剪贴板 + localStorage 双写（key 前缀 dsh-deepboard-dev. 对齐 B6 存储惯例），刷新后仍可粘。
// 系统剪贴板：Ctrl+C 随 copy 事件把载荷挂到自定义 MIME——外部复制（文字/图片/文件）会覆盖系统
// 剪贴板使自定义格式消失，粘贴自然回落既有行为（截图→素材卡、网址→网页卡、文字→便签），互不打架。

// localStorage 键（dsh-deepboard-dev. 前缀惯例）
export const CLIPBOARD_KEY = 'dsh-deepboard-dev.clipboard'
// 自定义 MIME：copy 事件写入 / paste 事件识别「粘的是画布卡」
export const CLIPBOARD_MIME = 'application/x-dsh-deepboard-dev-card'
// 可复制卡种白名单：镜头卡（P30）/容器（本批不做）/网页卡/未知卡不参与
export const COPYABLE_TYPES = new Set(['sticky', 'text', 'ai', 'asset', 'artifact'])
// 纯内容卡种：跨项目粘贴仍可用的卡（素材/产物引用项目内文件 path/rel，跨项目必断链）
const CONTENT_ONLY_TYPES = new Set(['sticky', 'text', 'ai'])
// 粘贴右下偏移：对齐 duplicateNode 既有 +48 口径（多张逐张再 +48 错开防叠）
export const PASTE_OFFSET = 48

// 按卡种白名单抄 data（与 flowToCanvas 落盘字段同形，round-trip 保真）：
// - AI 卡只抄 instruction/agentPreset，会话绑定（conversation/clonedFrom）不随复制=副本不绑会话；
// - locked/tint/collapsed 等卡面标注不抄（副本应是干净的）；cardWidth/cardHeight=尺寸照抄。
function dataOf(node) {
  const data = node?.data ?? {}
  const size = {}
  if (Number.isFinite(data.cardWidth) && data.cardWidth > 0) size.cardWidth = data.cardWidth
  if (Number.isFinite(data.cardHeight) && data.cardHeight > 0) size.cardHeight = data.cardHeight
  switch (node?.type) {
    case 'sticky':
    case 'text':
      return { text: typeof data.text === 'string' ? data.text : '', ...size }
    case 'ai':
      return {
        instruction: typeof data.instruction === 'string' ? data.instruction : '',
        ...(typeof data.agentPreset === 'string' && data.agentPreset !== '' ? { agentPreset: data.agentPreset } : {}),
        ...size,
      }
    case 'asset':
      return {
        path: typeof data.path === 'string' ? data.path : '',
        ...(typeof data.note === 'string' && data.note !== '' ? { note: data.note } : {}),
        ...size,
      }
    case 'artifact':
      return {
        art: typeof data.art === 'string' ? data.art : 'file',
        title: typeof data.title === 'string' ? data.title : '产物',
        rel: typeof data.rel === 'string' ? data.rel : '',
        ...(typeof data.mime === 'string' && data.mime !== '' ? { mime: data.mime } : {}),
        ...size,
      }
    default:
      return null // 不可复制卡种（shot/group/link/unknown）：上层整单拒绝
  }
}

// serializeCopy(选中节点数组, 全部节点) → 剪贴板载荷 | null（选中里没有可复制卡种时）。
// 混合多选只收可复制卡（镜头卡/容器静默跳过，数量差由调用方提示）。位置双存：
// position=flow 相对位（容器内成员），absPosition=画布绝对位（P19 同款逐级上溯）——
// 粘贴时容器还在用相对位（跟容器走），容器没了用绝对位（不软飞回原点）。
export function serializeCopy(selection, nodes = []) {
  const list = (Array.isArray(selection) ? selection : []).filter(node => COPYABLE_TYPES.has(node?.type))
  if (list.length === 0) return null
  const byId = new Map((Array.isArray(nodes) ? nodes : []).map(node => [node?.id, node]))
  return {
    version: 1,
    copiedAt: Date.now(),
    nodes: list.map(node => {
      const data = dataOf(node)
      return {
        type: node.type,
        data: data ?? {},
        position: { x: Number(node?.position?.x) || 0, y: Number(node?.position?.y) || 0 },
        absPosition: absPositionOf(node, byId),
        parentId: typeof node?.parentId === 'string' ? node.parentId : '',
      }
    }),
  }
}

// 节点绝对坐标：与 graph.js absPositionOf 同口径（容器子节点 position 相对父组，逐级上溯累加）。
// 独立实现避免 client 图模块依赖反向渗进本模块（graph.js imports lib/artifacts.js 一整串）。
function absPositionOf(node, byId) {
  let x = Number(node?.position?.x) || 0
  let y = Number(node?.position?.y) || 0
  let parentId = typeof node?.parentId === 'string' ? node.parentId : ''
  let guard = 0
  while (parentId !== '' && guard < 20) {
    const parent = byId.get(parentId)
    if (parent === undefined) break
    x += Number(parent?.position?.x) || 0
    y += Number(parent?.position?.y) || 0
    parentId = typeof parent?.parentId === 'string' ? parent.parentId : ''
    guard += 1
  }
  return { x, y }
}

// readClipboardPayload(raw)：localStorage/系统剪贴板读出的 JSON → 校验通过的载荷 | null
//（损坏 JSON/version 不符/空节点/非法卡种一律 null，调用方按「剪贴板不可用」处理）
export function readClipboardPayload(raw) {
  if (typeof raw !== 'string' || raw === '') return null
  let parsed
  try { parsed = JSON.parse(raw) } catch { return null }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (parsed.version !== 1) return null
  if (Array.isArray(parsed.nodes) === false || parsed.nodes.length === 0) return null
  const nodes = []
  for (const item of parsed.nodes) {
    if (item === null || typeof item !== 'object') return null
    if (COPYABLE_TYPES.has(item.type) === false) return null
    if (item.data === null || typeof item.data !== 'object' || Array.isArray(item.data)) return null
    nodes.push(item)
  }
  return { version: 1, cwd: typeof parsed.cwd === 'string' ? parsed.cwd : '', nodes }
}

export function saveClipboard(payload, storage = globalThis.localStorage) {
  try { storage?.setItem?.(CLIPBOARD_KEY, JSON.stringify(payload)) } catch { /* 存储不可用：仅内存态 */ }
}

export function loadClipboard(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(CLIPBOARD_KEY) ?? null
    return raw === null ? null : readClipboardPayload(raw)
  } catch { return null }
}

// 粘贴前按项目过滤：素材/产物卡的 path/rel 指向登记项目内的文件，跨项目粘贴必断链——
// 只保留纯内容卡（便签/文本/AI）。载荷无项目戳（旧数据）或同项目时原样返回。
export function payloadForProject(payload, cwd) {
  if (payload === null || payload === undefined) return null
  if (typeof payload.cwd !== 'string' || payload.cwd === '' || typeof cwd !== 'string' || cwd === '') return payload
  if (payload.cwd === cwd) return payload
  const nodes = (Array.isArray(payload.nodes) ? payload.nodes : []).filter(item => CONTENT_ONLY_TYPES.has(item.type))
  return nodes.length > 0 ? { ...payload, cwd, nodes } : null
}

// nextIdOf：与 canvas.jsx nextSimpleId 同款口径（前缀+现有最大序号+1），生成的新 id 天然无墓碑冲突
function nextIdOf(nodes, prefix) {
  let max = 0
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const match = new RegExp(`^${prefix}(\\d+)$`).exec(String(node?.id ?? ''))
    if (match !== null) max = Math.max(max, Number(match[1]))
  }
  return `${prefix}${max + 1}`
}

// pastePlacement(载荷, 现有节点, origin) → { nodes: 待新增的 RF 节点数组 }（含新 id/偏移/类型保真）。
// - origin 非空（右键粘贴）：首张落鼠标位置，后续逐张 +48 错开——统一落根层绝对位。
// - origin 空（Ctrl+V）：各卡按源位 +48/+48 右下偏移（多张保持相对排列不散架）；容器引用只在
//   容器仍在场时保留（成员相对位跟容器走），容器已删=回绝对位（防悬空 parentId 软飞，B10 同款口径）。
// - 新 id 按现有个数顺延（含本批已生成的），同一载荷反复粘贴每次都出新 id。
export function pastePlacement(payload, existingNodes = [], origin = null) {
  const current = Array.isArray(existingNodes) ? [...existingNodes] : []
  const out = []
  const hasOrigin = origin !== null && origin !== undefined
    && Number.isFinite(origin.x) && Number.isFinite(origin.y)
  for (const [index, item] of (payload?.nodes ?? []).entries()) {
    let position
    let parentId
    if (hasOrigin) {
      position = { x: origin.x + index * PASTE_OFFSET, y: origin.y + index * PASTE_OFFSET }
    } else {
      const containerOk = item.parentId !== ''
        && current.some(node => node.id === item.parentId && node.type === 'group')
      if (containerOk) {
        parentId = item.parentId
        position = { x: (Number(item.position?.x) || 0) + PASTE_OFFSET, y: (Number(item.position?.y) || 0) + PASTE_OFFSET }
      } else {
        position = {
          x: (Number(item.absPosition?.x) || 0) + PASTE_OFFSET,
          y: (Number(item.absPosition?.y) || 0) + PASTE_OFFSET,
        }
      }
    }
    const id = nextIdOf(current, item.type)
    const node = {
      id,
      type: item.type,
      position,
      ...(parentId !== undefined ? { parentId, extent: 'parent' } : {}),
      data: { ...(item.data ?? {}) },
    }
    current.push(node)
    out.push(node)
  }
  return { nodes: out }
}
