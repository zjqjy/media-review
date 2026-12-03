// ── S16-A 卡种注册表：卡种的唯一数据接缝 ──
// canvas doc（host 落盘的画布文档）↔ React Flow node 的双向映射规则，按卡种一条 def 声明。
// 新卡种（二~三期的 EM/能力包等）只在此注册一条 def + 在 nodes.jsx 给一个组件（登记进
// NODE_COMPONENTS），graph.js / canvas.jsx 不用再改——这里是加卡种时唯一要动的数据层文件。
//
// 为什么数据层与组件层分文件：graph.js 被 node --test 直接 import，Node 解析不了 JSX，
// 卡面组件必须留在 nodes.jsx；本文件纯 JS、零 import，测试可独立加载，注册表与视图解耦。
//
// 跨插件注册（外部插件向核心画布贡献卡种）的机制形态与迁移路径，见
// .em/features/S16-canvas-core-p1/s16-a-spike.md：本注册表的接口形态与未来
// slots 注册同构，届时迁移是搬家非重构。
//
// 每条 def：
// - kinds：canvas doc 的 node.kind 列表（deriveFlow 按 kind 查 NODE_TYPE_BY_KIND）；
// - toFlow(id, docNode, position)：doc 条目 → RF 节点（deriveFlow 用）；
// - toDoc(rfNode, position)：RF 节点 → doc 条目；返回 null = 不落盘（如 link 的空 url）。
// 逐条复刻 S16-A 之前 graph.js else-if 链的行为（默认值/条件字段/键序照抄），round-trip 逐字节一致。

// S16-D 能力挂载数组清洗：字符串数组 → 去坏项（非字符串/空串），全空回 undefined=
// 调用方省略字段（doc 落盘不残留、RF data 不挂空数组）。attachedPacks/attachedSkills 共用。
const attachedIdsOf = value => {
  if (Array.isArray(value) === false) return undefined
  const ids = value.filter(item => typeof item === 'string' && item !== '')
  return ids.length > 0 ? ids : undefined
}

export const NODE_TYPE_DEFS = {
  // 镜头卡：doc 侧是 voice/script_card 两个 kind，deriveFlow 里按 rxx 合并成一张 shot 卡
  //（合并特例保留在 deriveFlow 内，不查本表——toFlow 描述的是合并后单卡的形状，id 即 rxx）。
  shot: {
    kinds: ['voice', 'script_card'],
    toFlow: (id, _docNode, position) => ({ id, type: 'shot', position, data: { rxx: id } }),
    toDoc: (rfNode, position) => ({ kind: 'script_card', rxx: rfNode.id, ...position }),
  },
  ai: {
    kinds: ['ai'],
    toFlow: (id, docNode, position) => {
      const data = {
        instruction: typeof docNode.instruction === 'string' ? docNode.instruction : '',
        conversation: typeof docNode.conversation === 'string' ? docNode.conversation : undefined,
        // S11/M2 挂回副本标记：复制自哪个 AI 结点（卡头「复制自」徽章展示用）
        clonedFrom: typeof docNode.clonedFrom === 'string' && docNode.clonedFrom !== '' ? docNode.clonedFrom : undefined,
        // S11/M3 切换预设：未绑定会话的 AI 卡可挂 agentPreset（新建会话时生效）
        ...(typeof docNode.agentPreset === 'string' && docNode.agentPreset !== '' ? { agentPreset: docNode.agentPreset } : {}),
      }
      // S16-D 能力挂载：attachedPacks/attachedSkills 字符串数组随 round-trip（空/坏项省略，落盘不残留）
      const packs = attachedIdsOf(docNode.attachedPacks)
      if (packs !== undefined) data.attachedPacks = packs
      const skills = attachedIdsOf(docNode.attachedSkills)
      if (skills !== undefined) data.attachedSkills = skills
      return { id, type: 'ai', position, data }
    },
    toDoc: (rfNode, position) => {
      const entry = {
        kind: 'ai',
        instruction: rfNode.data?.instruction ?? '',
        conversation: typeof rfNode.data?.conversation === 'string' ? rfNode.data.conversation : '',
        ...position,
      }
      // S11/M2：挂回副本的来源 AI 标记随 round-trip 落盘（非空才写，落盘不残留）
      if (typeof rfNode.data?.clonedFrom === 'string' && rfNode.data.clonedFrom !== '') entry.clonedFrom = rfNode.data.clonedFrom
      // S16-D：能力挂载随 round-trip 落盘（非空字符串数组才写，清空后落盘不残留）
      const packs = attachedIdsOf(rfNode.data?.attachedPacks)
      if (packs !== undefined) entry.attachedPacks = packs
      const skills = attachedIdsOf(rfNode.data?.attachedSkills)
      if (skills !== undefined) entry.attachedSkills = skills
      return entry
    },
  },
  deliverable: {
    kinds: ['deliverable'],
    toFlow: (id, docNode, position) => ({ id, type: 'deliverable', position, data: { rxx: typeof docNode.rxx === 'string' ? docNode.rxx : '' } }),
    toDoc: (rfNode, position) => ({ kind: 'deliverable', rxx: rfNode.data?.rxx ?? '', ...position }),
  },
  sticky: {
    kinds: ['sticky'],
    toFlow: (id, docNode, position) => ({ id, type: 'sticky', position, data: { text: typeof docNode.text === 'string' ? docNode.text : '' } }),
    toDoc: (rfNode, position) => ({ kind: 'sticky', text: typeof rfNode.data?.text === 'string' ? rfNode.data.text : '', ...position }),
  },
  text: {
    kinds: ['text'],
    toFlow: (id, docNode, position) => ({ id, type: 'text', position, data: { text: typeof docNode.text === 'string' ? docNode.text : '' } }),
    toDoc: (rfNode, position) => ({ kind: 'text', text: typeof rfNode.data?.text === 'string' ? rfNode.data.text : '', ...position }),
  },
  asset: {
    kinds: ['asset'],
    toFlow: (id, docNode, position) => ({
      id,
      type: 'asset',
      position,
      data: {
        path: typeof docNode.path === 'string' ? docNode.path : '',
        // A2 素材备注：canvas 节点 note 字段随 round-trip 往返
        note: typeof docNode.note === 'string' ? docNode.note : '',
      },
    }),
    toDoc: (rfNode, position) => {
      const entry = { kind: 'asset', path: typeof rfNode.data?.path === 'string' ? rfNode.data.path : '', ...position }
      // A2 素材备注：非空才写 note 字段（清空后落盘不残留）
      if (typeof rfNode.data?.note === 'string' && rfNode.data.note !== '') entry.note = rfNode.data.note
      return entry
    },
  },
  artifact: {
    kinds: ['artifact'],
    toFlow: (id, docNode, position) => ({
      id,
      type: 'artifact',
      position,
      data: {
        art: typeof docNode.art === 'string' ? docNode.art : 'file',
        title: typeof docNode.title === 'string' ? docNode.title : '产物',
        rel: typeof docNode.rel === 'string' ? docNode.rel : '',
        mime: typeof docNode.mime === 'string' ? docNode.mime : '',
      },
    }),
    toDoc: (rfNode, position) => {
      const entry = {
        kind: 'artifact',
        art: typeof rfNode.data?.art === 'string' ? rfNode.data.art : 'file',
        title: typeof rfNode.data?.title === 'string' ? rfNode.data.title : '',
        rel: typeof rfNode.data?.rel === 'string' ? rfNode.data.rel : '',
        ...position,
      }
      if (typeof rfNode.data?.mime === 'string' && rfNode.data.mime !== '') entry.mime = rfNode.data.mime
      return entry
    },
  },
  link: {
    kinds: ['link'],
    // S15 网页链接卡：URL 粘贴/AI 挂链接 → iframe 实时预览
    toFlow: (id, docNode, position) => ({
      id,
      type: 'link',
      position,
      data: { url: typeof docNode.url === 'string' ? docNode.url : '' },
    }),
    toDoc: (rfNode, position) => {
      // S15 网页链接卡往返：url 非空才落盘（空壳不残留）——null = 不落盘
      const url = typeof rfNode.data?.url === 'string' ? rfNode.data.url : ''
      if (url !== '') return { kind: 'link', url, ...position }
      return null
    },
  },
  // ── S16-B EM 只读适配器（聚合优先：项目卡常驻 1 张 + 步骤卡按需下钻）──
  // 数据只存 emCwd/stepId，摘要活取不做持久化快照（.em 账本随时在变，卡面永远反映最新态）——
  // 组件 mount + 每 2s 轮询节拍（订阅 poll-clock，S17-A）fetch /deepboard-dev/api/em/summary（nodes.jsx）。只读映射卡可删，不影响 .em。
  em_project: {
    kinds: ['em_project'],
    toFlow: (id, docNode, position) => ({
      id,
      type: 'em_project',
      position,
      data: { emCwd: typeof docNode.emCwd === 'string' ? docNode.emCwd : '' },
    }),
    toDoc: (rfNode, position) => ({ kind: 'em_project', emCwd: typeof rfNode.data?.emCwd === 'string' ? rfNode.data.emCwd : '', ...position }),
  },
  em_step: {
    kinds: ['em_step'],
    toFlow: (id, docNode, position) => ({
      id,
      type: 'em_step',
      position,
      data: {
        emCwd: typeof docNode.emCwd === 'string' ? docNode.emCwd : '',
        stepId: typeof docNode.stepId === 'string' ? docNode.stepId : '',
      },
    }),
    toDoc: (rfNode, position) => ({
      kind: 'em_step',
      emCwd: typeof rfNode.data?.emCwd === 'string' ? rfNode.data.emCwd : '',
      stepId: typeof rfNode.data?.stepId === 'string' ? rfNode.data.stepId : '',
      ...position,
    }),
  },
  // ── S16-C kb 知识卡（vault 只读映射卡）：数据只存 vault/file 指针不存内容，卡面活取
  // /deepboard-dev/api/kb/card（nodes.jsx KbCardNode）。无创建入口——只有感知落卡（canvas 30s 轮询，
  // origin 命中画布 EM 卡才落）。只读映射卡可删，删除不动 vault。
  kb_card: {
    kinds: ['kb_card'],
    toFlow: (id, docNode, position) => ({
      id,
      type: 'kb_card',
      position,
      data: {
        vault: typeof docNode.vault === 'string' ? docNode.vault : '',
        file: typeof docNode.file === 'string' ? docNode.file : '',
      },
    }),
    toDoc: (rfNode, position) => ({
      kind: 'kb_card',
      vault: typeof rfNode.data?.vault === 'string' ? rfNode.data.vault : '',
      file: typeof rfNode.data?.file === 'string' ? rfNode.data.file : '',
      ...position,
    }),
  },
  group: {
    kinds: ['group'],
    toFlow: (id, docNode, position) => {
      const sized = Number.isFinite(docNode.width) && Number.isFinite(docNode.height)
        && docNode.width > 0 && docNode.height > 0
        ? { style: { width: docNode.width, height: docNode.height } }
        : {}
      return {
        id,
        type: 'group',
        position,
        zIndex: -1,
        data: {
          title: typeof docNode.title === 'string' ? docNode.title : '容器',
          members: Array.isArray(docNode.members) ? docNode.members : [],
        },
        ...sized,
      }
    },
    toDoc: (rfNode, position) => {
      const entry = {
        kind: 'group',
        title: typeof rfNode.data?.title === 'string' ? rfNode.data.title : '容器',
        members: Array.isArray(rfNode.data?.members) ? rfNode.data.members : [],
        ...position,
      }
      if (Number.isFinite(rfNode.style?.width) && rfNode.style.width > 0) entry.width = rfNode.style.width
      if (Number.isFinite(rfNode.style?.height) && rfNode.style.height > 0) entry.height = rfNode.style.height
      return entry
    },
  },
  // 注意：unknown 不在本表——它不是注册卡种，是未注册 kind 的兜底视图（rawNodes 保底 + kind 标签），
  // 兜底分支保留在 graph.js 里；组件表（nodes.jsx NODE_COMPONENTS）仍需给 unknown 组件。
}

// kind → { type, ...def }：deriveFlow 按 doc 的 node.kind 查这里（Map，不踩 Object 原型键）。
export const NODE_TYPE_BY_KIND = new Map(
  Object.entries(NODE_TYPE_DEFS).flatMap(([type, def]) => def.kinds.map(kind => [kind, { type, ...def }]))
)