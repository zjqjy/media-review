// ── S11/M3 右键菜单注册表（双菜单收敛为一套框架的核心） ──
// 按元素类型（asset/artifact/shot/sticky/text/ai）+ 连线（edge）+ 空白处（pane）声明动作清单，
// 一处声明、处处渲染：canvas.jsx 组装 env（元素状态 + presets），buildMenu(env) 解析出纯数据 items，
// context-menu.jsx（StudioContextMenu）只管渲染与交互，动作派发由 canvas 的 actions 表承接。
// 本模块是纯数据（不 import React/DOM），node 单测可直接断言 items。
// S13-T3：三层素材约定口径从 lib/asset_organizer.js 引入（host 端点与菜单共用同一份）。
import { RAW_ASSET_CATEGORIES } from '../../lib/asset_organizer.js'

// DSH 内置 agent 预设的中文显示（bind-conversation 同源引用，实为工具呈现模式，与模型无关）
export const PRESET_ZH = { standard: '标准(原生工具)', ptc: '代码透传模式', minimal: '精简', cordis: '完整框架' }

// 颜色标签预设 6 色（染卡边）
export const TINT_COLORS = ['#e05a5a', '#f59e0b', '#f5c85a', '#34c77b', '#5b8dff', '#a76cff']

const labelOf = (item, env) => (typeof item.label === 'function' ? item.label(env) : item.label)
const boolOf = (value, env) => (typeof value === 'function' ? value(env) === true : value === true)

// ── 通用动作（所有元素） ──

// 锁定/解锁：锁定=不可拖不可删（draggable:false + 删除类动作全量隐藏）
const lockItem = {
  id: 'toggle-lock',
  label: env => (env.locked === true ? '解锁' : '锁定'),
  title: env => (env.locked === true ? '解锁后恢复拖动与删除' : '锁定后不可拖动、不可删除'),
}
// 颜色标签：6 色轮换 + 清除（children 由菜单框架渲染成色板行）
const tintItem = {
  id: 'tint',
  label: '颜色标签',
  children: () => [
    ...TINT_COLORS.map(color => ({ id: 'set-tint', swatch: color })),
    { id: 'set-tint', label: '清除', value: '' },
  ],
}
// 折叠卡片：收成小条，点小条展开（折叠态下本项变「展开卡片」，两条路都能回去）
const collapseItem = {
  id: 'toggle-collapse',
  label: env => (env.collapsed === true ? '展开卡片' : '折叠卡片'),
}
// 在系统中打开 / 复制绝对路径：只有登记了文件路径的元素（素材/产物）才有意义
const openPathItem = { id: 'open-path', label: '在系统中打开', when: env => env.hasPath === true, title: '用系统默认程序打开登记的文件' }
const copyPathItem = { id: 'copy-path', label: '复制绝对路径', when: env => env.hasPath === true, title: '复制登记文件的绝对路径到剪贴板' }
// 删除/复制：锁定卡「不出现删除」（权限收敛在注册表一处）。
// P32：镜头卡也给删除（逐字稿映射卡，摘卡不动画稿）。
// B18：复制=剪贴板语义（序列化选中卡，Ctrl+V 粘贴出新卡），旧「就地 +48 副本」退役；
// copyable 白名单卡种才显示（镜头卡/容器/网页卡不参与，P30 先例）；复制只读不改卡，锁定不隐藏。
// 产物卡复制=引用同一文件的登记副本（同 rel 多卡；副本删除只删卡不删登记）。
const deleteItem = { id: 'delete', label: '删除', when: env => env.deletable === true && env.locked !== true }
const copyItem = {
  id: 'copy',
  label: '复制',
  when: env => env.copyable === true,
  title: env => (env.type === 'artifact'
    ? '复制为登记副本（引用同一文件，同 rel 多卡；副本删除只删卡不删登记）'
    : '复制本卡到剪贴板（Ctrl+V 粘贴出新卡）'),
}

// B3 重命名：容器双击标题/右键，产物卡右键——有标题展示面的卡类才给（renamable 由 env 组装）
const renameItem = {
  id: 'rename',
  label: '重命名',
  when: env => env.renamable === true,
  title: '改名后随画布持久化（容器/产物标题）',
}

// ── 产物（artifact）专属 ──

const sendToAiItem = { id: 'send-to-ai', label: '发给现有 AI…', title: '弹目标选择器：画布上任意 AI 卡，选中自动连线作输入' }
const runWithSkillItem = {
  id: 'run-with-skill',
  label: '🔨 用技能处理…',
  title: '选内置技能：自动建 AI 卡绑定该技能并连线本元素，输入可编辑后发送',
}
// 逐句批注 + 挂回双挂法（S11/M1/M2 既有动作迁入注册表，行为不变）
const annotateItem = { id: 'annotate', label: '逐句批注', when: env => env.annotatable === true }
// P31：挂回不再绑「逐句批注」口径（annotatable 只认文本/逐字稿/镜头）——视频等媒体产物同样是
// AI 产出，也要能挂回原 AI 续聊 / 挂到新 AI 迭代（用户复验反馈：媒体产物右键没有挂到 AI）。
// 单独 hangable 口径=一切产物卡+镜头卡；挂回原 AI 找不到时置灰给提示，挂到新 AI 恒可用。
const hangbackCopyItem = {
  id: 'hangback-copy',
  label: '挂回原 AI（复制副本）',
  when: env => env.hangable === true,
  disabled: env => env.hangBackSourceId === '',
  title: env => (env.hangBackSourceId === ''
    ? '原 AI 已删除（或未找到），无法复制挂回；可改用「挂到新 AI」'
    : `复制 ${env.hangBackSourceId}：继承技能/指令/会话绑定，同一会话续聊`),
}
const hangbackNewItem = {
  id: 'hangback-new',
  label: '挂到新 AI（新会话）',
  when: env => env.hangable === true,
  title: '全新 AI 结点+新会话（可带 Agent 预设），同样自动连线本产物作输入',
}
// 与上一版对比：文本类产物专属，有上一版（derivedFrom）才可用
const diffItem = {
  id: 'diff-previous',
  label: '与上一版对比',
  when: env => env.isArtifact === true && env.isTextArt === true,
  disabled: env => env.hasPreviousVersion !== true,
  title: env => (env.hasPreviousVersion === true ? '与派生来源（上一版）做行级对比' : '没有上一版（首版或无派生来源）'),
}
// 回滚此版本：以上一版内容追加新版本副本（append-only，不删旧）
const rollbackItem = {
  id: 'rollback',
  label: '回滚此版本',
  when: env => env.isArtifact === true,
  disabled: env => env.hasPreviousVersion !== true,
  title: env => (env.hasPreviousVersion === true ? '以上一版内容追加新版本副本（旧版保留）' : '已是第一版（或无派生来源），无可回滚'),
}
// 容器：打包本卡（含当前多选）/ 移出所在容器
const packItem = {
  id: 'pack-container',
  label: '打包成容器',
  when: env => env.isArtifact === true && env.inContainer !== true,
  title: '把本卡（连同当前多选）打成一个容器',
}
const unpackItem = { id: 'unpack-container', label: '移出容器', when: env => env.isArtifact === true && env.inContainer === true }
// S13-T3 晋升一等动作：02_AI产出 产物 copyFile 进成品目录（dest 由 host 按类型定：
// text/transcript→03_草稿，媒体/文件→04_成片），02 原件保留（素材回收 Rxx 匹配不断）。
// 只对 episode 登记过的产物出现（promotable=能按 rel 回查到产物条目）。
const promoteItem = {
  id: 'promote',
  label: '📤 晋升到成品目录',
  when: env => env.isArtifact === true && env.promotable === true,
  title: '复制进成品目录（03_草稿/04_成片 按类型），02_AI产出 原件保留，episode 记 promotedFrom',
}
// S13-T3 整理到…：原始素材层归类（host moveFile + 素材卡登记一体跟随）；
// 成品目录不允许从这里写（只允许晋升），子菜单只给三类常用类别，取消=不动作。
const organizeItem = {
  id: 'organize',
  label: '整理到…',
  when: env => env.type === 'asset' && env.hasPath === true,
  title: '把素材归类进 01_素材/<类别>/（host 挪文件并同步本卡登记，不断链）',
  children: () => [
    ...RAW_ASSET_CATEGORIES.map(category => ({ id: 'organize-to', label: category, value: `01_素材/${category}` })),
    { id: 'organize-cancel', label: '取消' },
  ],
}

// ── 便签（sticky）专属 ──

const toAiInstructionItem = { id: 'to-ai-instruction', label: '转为 AI 指令', title: '便签文字填入选中 AI 卡的指令框（无选中则新建 AI 卡）' }
const toWireNoteItem = { id: 'to-wire-note', label: '转为本路要求', title: '便签文字写入它连出的那条连线的边注' }

// ── AI 卡专属 ──

const bindItem = { id: 'bind-conversation', label: '绑定会话' }
const openSessionItem = { id: 'open-session', label: '在会话中打开' }
const rerunItem = { id: 'rerun-last', label: '重跑上一轮', title: '重发本卡最近一次 prompt（内存登记，刷新页面后需重新处理一次）' }
const viewOverviewItem = { id: 'view-overview', label: '查看输入全貌', title: '只读预览将发送的组装内容，不发送' }
// 切换预设：仅未绑定会话的 AI 卡可改（宿主限制：已绑定会话无改档 RPC，置灰）
const switchPresetItem = {
  id: 'switch-preset',
  label: '切换预设',
  disabled: env => env.bound === true,
  title: env => (env.bound === true ? '已绑定会话：预设随会话固定，不可改档（宿主限制）' : '未绑定会话：选择新建会话时使用的 Agent 预设'),
  children: env => [
    { id: 'set-preset', label: '宿主默认', value: '' },
    ...(Array.isArray(env.presets) ? env.presets.map(preset => ({
      id: 'set-preset',
      label: PRESET_ZH[preset?.id] ?? String(preset?.id ?? ''),
      value: preset?.id,
    })) : []),
  ],
}
// 镜头卡提示项：P32 起镜头卡可删，本禁用提示项退役（保留常量防旧引用，注册表不再挂）
const scriptManagedItem = { id: 'script-managed', label: '镜头卡由脚本管理', disabled: true }

// ── 镜头卡（shot）专属 ──

// B12 画布镜头操作：插入/上移/下移（锁定卡不显示，对齐既有 locked 口径——同 deleteItem）。
// 上移/下移在首行/末行置灰；「在此后插入」确认浮层里填口播（必填）+画面（可选）。
const insertShotItem = {
  id: 'insert-shot-after',
  label: '在此后插入镜头',
  when: env => env.type === 'shot' && env.locked !== true,
  title: '在本镜头后插入一个新镜头：后续镜头自动顺延重编号，批注与设计跟内容走',
}
const shotMoveUpItem = {
  id: 'shot-move-up',
  label: '上移',
  when: env => env.type === 'shot' && env.locked !== true,
  disabled: env => env.isFirstShot === true,
  title: env => (env.isFirstShot === true ? '已是第一个镜头' : '本镜头与上一个镜头互换顺序（编号跟着内容走）'),
}
const shotMoveDownItem = {
  id: 'shot-move-down',
  label: '下移',
  when: env => env.type === 'shot' && env.locked !== true,
  disabled: env => env.isLastShot === true,
  title: env => (env.isLastShot === true ? '已是最后一个镜头' : '本镜头与下一个镜头互换顺序（编号跟着内容走）'),
}

// ── 连线（edge） ──
const EDGE_MENU = [
  { id: 'edit-edge-note', label: '编辑边注', editor: true, title: '在下方输入框写本路要求（随画布持久化）' },
  { id: 'delete-edge', label: '删除连线' },
]

// ── 空白处（pane） ──
// B18：粘贴进空白处菜单——剪贴板有卡（env.pasteReady）才启用，落点跟随鼠标位置
const PANE_MENU = [
  { id: 'paste', label: '粘贴', disabled: env => env.pasteReady !== true, title: env => (env.pasteReady === true ? '把剪贴板里的卡粘贴到鼠标位置' : '剪贴板是空的：先复制一张卡') },
  { id: 'new-sticky', label: '新建便签' },
  { id: 'new-text', label: '新建文本' },
  { id: 'new-link', label: '新建网页卡', title: '粘贴 http(s) 链接，画布内实时预览' },
  { id: 'new-ai', label: '新建 AI 处理器' },
]

// 按元素类型的动作清单（顺序=菜单展示序：类型专属在前，通用在后）
// B3：group 首次进菜单（此前容器没有右键菜单）——重命名 + 解散口径的移出提示不给（成员自己右键移出）；
// artifact 补重命名。B18：copyable 卡种全量带「复制」（剪贴板语义，artifact=登记副本口径）。
const NODE_MENUS = {
  asset: [openPathItem, copyPathItem, organizeItem, lockItem, tintItem, collapseItem, deleteItem, copyItem],
  artifact: [sendToAiItem, runWithSkillItem, annotateItem, hangbackCopyItem, hangbackNewItem, diffItem, rollbackItem, promoteItem, packItem, unpackItem, renameItem, openPathItem, copyPathItem, lockItem, tintItem, collapseItem, deleteItem, copyItem],
  group: [renameItem],
  shot: [annotateItem, hangbackCopyItem, hangbackNewItem, insertShotItem, shotMoveUpItem, shotMoveDownItem, lockItem, tintItem, collapseItem, deleteItem],
  sticky: [toAiInstructionItem, toWireNoteItem, lockItem, tintItem, collapseItem, deleteItem, copyItem],
  text: [lockItem, tintItem, collapseItem, deleteItem, copyItem],
  ai: [bindItem, openSessionItem, rerunItem, viewOverviewItem, switchPresetItem, lockItem, tintItem, collapseItem, deleteItem, copyItem],
}

// buildMenu(env)：按类型取声明清单，解析 when/disabled/title/label/children → 纯数据 items。
// env.kind：'node'（配 env.type）| 'edge' | 'pane'；未知类型回空清单（不渲染菜单）。
export function buildMenu(env) {
  const source = env === null || env === undefined
    ? []
    : env.kind === 'edge'
      ? EDGE_MENU
      : env.kind === 'pane'
        ? PANE_MENU
        : (NODE_MENUS[env.type] ?? [])
  const items = []
  for (const item of source) {
    // when 未声明=恒显示；声明了才解析（缺省放行，别把无 when 的项全滤掉）
    if (item.when !== undefined && boolOf(item.when, env) === false) continue
    const resolved = { id: item.id, label: labelOf(item, env) }
    if (item.editor === true) resolved.editor = true
    if (boolOf(item.disabled, env)) resolved.disabled = true
    if (item.title !== undefined) resolved.title = typeof item.title === 'function' ? item.title(env) : item.title
    if (typeof item.children === 'function') resolved.children = item.children(env)
    items.push(resolved)
  }
  return items
}
