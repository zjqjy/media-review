// ── S17-E 工作流包声明注册表（核心唯一声明源，R0-3「包逻辑归包」的落地点）──
// 设计口径（S17 plan）：
//   · 核心=中性画布；工作流=可挂载的包。包声明「阶段流水线 / 阶段规矩 / 目录树 / 元素入口 /
//     能力组 / 剧本 / 品牌文案」，核心只按声明渲染与注入，不再散落媒体常量。
//   · 这里放的是 L1 官方包（随插件内置）的**声明数据**；媒体/EM 的具体实现代码（端点、工具、
//     卡种组件）仍在本插件里——本期抽声明面，实现面随「核心零媒体特判」后续分步搬迁。
//   · L2 声明包（`.canvas-packs/<包>/pack.json`）走 lib/packs.js 扫描层，与本文件同构（字段名一致）；
//     差别只是来源：L2 由用户填表，L1 随插件编译。
//   · 纯数据 + 纯函数，无 fs / 无 React：node --test 可断言，client bundle 也可 import（brand 等）。

// ── 通用默认 ──

// promptTemplate 默认值（媒体镜头卡模板）：与 requirements「数据契约」示例一致。
export const DEFAULT_PROMPT_TEMPLATE = '给 R{no} 做画面设计…现有批注：{annotations}'

// ── 媒体工作流包 ──

// 阶段流水线顺序（= 推进序 = 侧栏展示序）。lib/bootstrap.js STAGE_KEYS 由此派生。
export const MEDIA_STAGE_ORDER = Object.freeze([
  'research', 'outline', 'script', 'voiceover', 'cards', 'storyboard', 'assets', 'compose', 'publish', 'review',
])

// 十阶段展示声明（S17-C 起侧栏唯一来源）：key + 中文标签。
export const MEDIA_STAGES = Object.freeze([
  { key: 'research', label: '调研' },
  { key: 'outline', label: '大纲' },
  { key: 'script', label: '逐字稿' },
  { key: 'voiceover', label: '口播+粗剪' },
  { key: 'cards', label: '脚本' },
  { key: 'storyboard', label: '分镜' },
  { key: 'assets', label: '素材' },
  { key: 'compose', label: '合成' },
  { key: 'publish', label: '发布' },
  { key: 'review', label: '复盘' },
])

// 有稿项目的初始阶段态：逐字稿来自定稿 md（done），脚本是当前工作面（active），其余 locked。
export function mediaDefaultStageStates() {
  const stages = {}
  for (const key of MEDIA_STAGE_ORDER) {
    stages[key] = key === 'script' ? 'done' : key === 'cards' ? 'active' : 'locked'
  }
  return stages
}

// 无稿项目（裸目录起步）的初始阶段态：从调研开工，逐字稿可后补。
export function mediaEmptyProjectStageStates() {
  const stages = {}
  for (const key of MEDIA_STAGE_ORDER) stages[key] = 'locked'
  stages.research = 'active'
  return stages
}

// 项目目录树：新建项目自动脚手架；旧项目不迁移。AI 产物统一收口在 02_AI产出。
export const ARTIFACTS_ROOT = '02_AI产出'
export const PROJECT_TREE = Object.freeze([
  '00_口播',
  '01_素材/图片',
  '01_素材/视频',
  '01_素材/音频',
  ARTIFACTS_ROOT,
  '03_字幕卡',
  '04_成片',
  '05_发布',
])

// 每阶段「本阶段规矩」包序=流水线顺序（音轨已撤销跳过）；多阶段同时 active 时取先者。
export const STAGE_PACK_ORDER = Object.freeze(['research', 'outline', 'script', 'cards', 'compose'])

// 阶段规矩五件套：阶段说明（desc）/术语表（glossary）/产物规范（artifactSpec）/该连的图（graphTips）
// /常见歧义（pitfalls）。意图优先原则不进包（组装段统一追加）。
// 音轨（voiceover）阶段已撤销不写包；storyboard/assets/publish/review 暂无包——活跃时回通用包。
export const STAGE_PACKS = Object.freeze({
  research: {
    name: '调研',
    desc: '调研期：收集选题素材、对标拆解与数据结论，为选题和结构提供依据；产物是调研笔记/对标要素清单，还不是成稿。',
    glossary: '对标=可模仿的同类爆款视频；爆款三要素=选题×素材×内容；选题池=可复用创意的登记处；数据窗口=取数的时间范围（D+3/D+7/D+30）。',
    artifactSpec: '调研结论/对标拆解等文字产物用 studio_write_artifact 回写（kind=text 传全文 text）；截图、参考视频等素材文件传本地文件绝对路径 path（kind=image/video/file），不要只丢一个链接。',
    graphTips: '输入常来自便签/素材/复盘产物；调研结论产出后建议连给做大纲的 AI 卡当上游依据；同一主题多来源可打成一个容器。',
    pitfalls: '对标视频只能拆解学习，素材不能直接搬运（版权+判搬运风险）；数据结论要带时间窗口，别拿单条爆款当普遍规律；链接型参考先下载/截图再回写，AI 拿不到链接里的画面。',
  },
  outline: {
    name: '大纲',
    desc: '大纲期：把调研结论收束成本期结构——钩子/正文/收尾，定「每段讲什么」；产物是大纲文档，还不是口播稿。',
    glossary: '钩子=开头几秒的留人段；三段式=钩子→正文→收尾引导；信息密度=单位时长的有效信息量。',
    artifactSpec: '大纲用 studio_write_artifact 回写（kind=text 传全文 text）；在上一版基础上改写/换说法/扩写时传 sourceArtifactId 挂谱系，别另起孤本。',
    graphTips: '上游一般连调研结论产物；大纲产出后连给写逐字稿的 AI 卡；多个候选大纲可并存，选定后在边注写明「以哪版为准」。',
    pitfalls: '大纲只定结构与要点，别写成念稿（那是逐字稿阶段的事）；每段给「讲什么+为什么留人」，别只堆关键词；改版用 sourceArtifactId 续谱系，画布才认这条演进线。',
  },
  script: {
    name: '逐字稿',
    desc: '逐字稿期：按大纲写出全文口播稿，一句一镜头；定稿导入后画布自动生成 Rxx 镜头卡列，进入镜头设计。',
    glossary: '镜头行=逐字稿表格的一行（时间轴/口播/画面）；Rxx=镜头编号（R01 起）；分节=## 标题把镜头分组。',
    artifactSpec: '逐字稿全文用 studio_import_script 工具导入（解析镜头行；markdown 格式=## 分节 + 时间轴/口播/画面表格行；导入只导数据不推进阶段）；分析类旁产物（如可读性检查）才用 studio_write_artifact 回写。',
    graphTips: '上游连大纲产物；导入成功后镜头卡（R01…）按序成列，下游镜头设计 AI 卡逐卡连对应的 Rxx；换稿重新导入会刷新镜头行，导入前先确认脚本卡阶段未定稿。',
    pitfalls: '口播要口语化（念出来不打磕巴），书面语先转口语；一句一镜头，别把两句塞一行；导入不推进阶段（B14）——写画面设计前请用户在侧栏显式推进到分镜，别替用户跳阶段；cards 已 done 时导入会被拒绝，需先回退阶段。',
  },
  cards: {
    name: '分镜（镜头设计）',
    desc: '镜头设计期：逐镜头写画面设计（镜头卡 design）——画面内容/出现的素材/字幕卡样式，供录制与剪辑执行。',
    glossary: '画面设计=单镜头的视觉执行说明；未决批注=人工在镜头卡上留的待处理意见（删/换/评/亮四类）；插播卡/分步卡=录屏用 HTML 信息卡。',
    artifactSpec: '镜头画面设计用 studio_write_card 回写对应镜头（no=Rxx，多镜头多次调用，写前先用 studio_get_episode 确认镜头编号）；镜头设计之外的整体说明类产物才用 studio_write_artifact（text 全文）。',
    graphTips: '上游=逐字稿镜头卡（Rxx）+素材节点+人工批注；画面设计回写后镜头卡更新，可连给成片/录制环节的 AI 卡；整段改版产物挂 sourceArtifactId 续谱系。',
    pitfalls: '只回写任务指定的镜头，别顺手覆盖其它镜头的已有设计；未决批注要逐条消化，别只改正文不理意见；需要看某镜头上下游时调 studio_get_canvas 查邻域，不要凭记忆猜。',
  },
  compose: {
    name: '成片',
    desc: '成片期：按镜头设计把素材拼装成片——粗拼看结构，精剪调节奏；产物是成片文件与发布配套素材。',
    glossary: '粗拼=按镜头顺序先拼结构不调细节；三画幅=B站横屏/小红书竖屏/抖音竖屏；字幕卡=03_字幕卡 目录的样式卡。',
    artifactSpec: '成片视频/封面图/音频等文件产物用 studio_write_artifact 回写（kind=image/video/audio/file，传本地文件绝对路径 path，host 会复制归档进项目 02_AI产出/<轮次>/）；发布文案等文字产物传 text 全文。',
    graphTips: '上游=镜头卡画面设计+素材节点；成片产物可连回 AI 卡做复盘/发布处理；换版本用 sourceArtifactId 挂谱系，画布保留演进线。',
    pitfalls: '文件产物必须传本地绝对路径且文件已存在（host 复制归档），别传网页链接或相对路径；音画不同步先查素材帧率与变速；三画幅尺寸别混用一个文件交差。',
  },
})

// 通用包：无活跃阶段匹配（无 active，或活跃阶段没有对应包）时兜底——只含回写定位与产物规范通用款。
export const GENERIC_STAGE_PACK = Object.freeze({
  name: '通用',
  desc: '当前没有匹配到活跃阶段的专用资产包：按通用规矩处理本任务，用户指令优先。',
  artifactSpec: '产物用 studio_write_artifact 回写画布：text/transcript 传全文 text，image/video/audio/file 传本地文件绝对路径 path；只有当任务确实是镜头画面设计时才用 studio_write_card 回写对应镜头（no=Rxx）。改写/换说法/扩写既有产物时传 sourceArtifactId 挂谱系。',
})

// 媒体工作流包 = 上面全部声明 + 品牌/元素/能力组，收成一个包对象。
// 绑媒体包 = 今天的行为逐项不变（R0-4 换绑只动三件事的现状锚）。
export const MEDIA_WORKFLOW_PACK = Object.freeze({
  id: 'official:media',
  name: '媒体能力包',
  description: '自媒体全流程：剪辑/封面/发布/复盘/对标/生图/录屏卡（本插件自带）',
  source: 'official',
  recommendStages: Object.freeze(['research', 'cards']),
  brand: Object.freeze({ name: 'Studio', sub: '自媒体工作台' }),
  workbench: Object.freeze({
    stageOrder: MEDIA_STAGE_ORDER,
    stages: MEDIA_STAGES,
    defaultStageStates: Object.freeze(mediaDefaultStageStates()),
    emptyProjectStageStates: Object.freeze(mediaEmptyProjectStageStates()),
    projectTree: PROJECT_TREE,
    artifactsRoot: ARTIFACTS_ROOT,
    stageRules: STAGE_PACKS,
    stageRulesOrder: STAGE_PACK_ORDER,
    genericStageRules: GENERIC_STAGE_PACK,
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    hasEpisode: true, // 媒体项目用 .studio/episode.json 记账（阶段态来源 episode）
  }),
  stages: MEDIA_STAGES,
  elements: Object.freeze([
    Object.freeze({ kind: 'asset', label: '素材' }),
    Object.freeze({ kind: 'script', label: '导入逐字稿' }),
  ]),
  capabilities: Object.freeze([]),
  // 媒体包不声明 playbook：AI 按 /media 技能与阶段规矩走（现状），剧本机制留给 EM 等工作流包。
})

// ── EM 工作流包（L1 官方包的声明面；账本投影卡种在 S16-B 已就位）──
// EM 无阶段流水线语义（账本自己的 S<N> 步骤才是主线），故不声明 stages（侧栏阶段段隐藏）；
// 声明元素入口（EM 项目卡/步骤卡）与剧本（引用现成 /em 技能——R0-3：不重造流程逻辑）。
export const EM_WORKFLOW_PACK = Object.freeze({
  id: 'official:em',
  name: 'EM 能力包',
  description: 'EM 项目账本只读映射：项目卡/步骤卡/画布感知落卡',
  source: 'official',
  recommendStages: Object.freeze([]),
  brand: Object.freeze({ name: 'EM', sub: '项目账本工作台' }),
  workbench: Object.freeze({ hasEpisode: false }),
  elements: Object.freeze([
    Object.freeze({ kind: 'em_project', label: 'EM 项目卡' }),
    Object.freeze({ kind: 'em_step', label: 'EM 步骤卡' }),
  ]),
  capabilities: Object.freeze([
    Object.freeze({ id: 'ledger-projection', name: '账本投影', description: 'EM 项目/步骤只读映射卡（活取账本，不落快照）', skill: '/em' }),
  ]),
  playbook: Object.freeze({ skill: 'em' }),
})

// 全部 L1 官方包（顺序=palette 官方组顺序）
export const WORKFLOW_PACKS = Object.freeze([MEDIA_WORKFLOW_PACK, EM_WORKFLOW_PACK])

// 裸画布品牌（未绑工作流包）：核心是中性画布，不该挂任何工作流的名字/副标题。
export const BARE_BRAND = Object.freeze({ name: '画布', sub: '未绑定工作流包' })

// 按 id 取包声明：未知 id 回 null（调用方回退裸画布语义）。
export function workflowPackOf(id) {
  const key = typeof id === 'string' ? id.trim() : ''
  if (key === '') return null
  return WORKFLOW_PACKS.find(pack => pack.id === key) ?? null
}

// 侧栏品牌（R0-4 换绑三件事之外的可见面之一）：绑包=包品牌；未绑/包无品牌=裸画布品牌。
// 返回 { name, sub, packId }（packId 供调试/未来皮肤联动）。
export function brandOf(binding, packs = null) {
  const bound = binding !== null && typeof binding === 'object' && binding.bound === true
  const id = bound && typeof binding.packId === 'string' ? binding.packId.trim() : ''
  if (id === '') return { ...BARE_BRAND, packId: '' }
  const source = Array.isArray(packs) ? packs : WORKFLOW_PACKS
  const pack = source.find(item => item !== null && typeof item === 'object' && item.id === id) ?? null
  const brand = pack !== null && pack.brand !== null && typeof pack.brand === 'object' ? pack.brand : null
  const name = typeof brand?.name === 'string' && brand.name.trim() !== '' ? brand.name.trim() : ''
  const sub = typeof brand?.sub === 'string' && brand.sub.trim() !== '' ? brand.sub.trim() : ''
  // 包存在但没声明品牌：用包名当品牌名（不掉回裸画布品牌，避免「绑了却显示未绑定」）
  if (name === '') {
    const packName = typeof pack?.name === 'string' && pack.name.trim() !== '' ? pack.name.trim() : id
    return { name: packName, sub: '', packId: id }
  }
  return { name, sub, packId: id }
}

// 默认工作流包（存量认领目标）：媒体包。
export const DEFAULT_WORKFLOW_PACK_ID = MEDIA_WORKFLOW_PACK.id