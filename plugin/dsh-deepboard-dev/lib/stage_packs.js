// ── S12-R0-3 阶段资产包：每阶段一份「本阶段规矩」，随组装按当前活跃阶段注入 prompt 尾部 ──
// 设计原则（plan.md N2）：不硬编码任务类型——旧 stageMode 二判断已删，包只带五件套字段：
// 阶段说明（desc）/术语表（glossary）/产物规范（artifactSpec，该阶段用什么工具回写、什么格式）/
// 该连的图（graphTips，上下游建议）/常见歧义提醒（pitfalls）。
// 意图优先原则不进包：由组装段统一追加（client/src/bridge.js 的 stagePackSectionOf）——
// 用户指令或本路要求已明确任务时，以用户意图为准。
// 音轨（voiceover）阶段已撤销不写包；storyboard/assets/publish/review 暂无包——活跃时回通用包。

// ── S17-C 媒体工作流包的阶段声明（单一来源）：client 侧栏（stages.js）与 lib/packs.js 官方包
// 清单共用这一份；绑媒体包 = 侧栏现状十阶段（R0-4「换绑只动三件事」的现状锚）。
// 顺序=流水线（lib/bootstrap.js STAGE_KEYS 同序）；标签与 client/src/stages.js 原文案逐字一致。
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

// 包序=流水线顺序（lib/bootstrap.js STAGE_KEYS 的子集，音轨已撤销跳过）；多阶段同时 active 时取先者。
export const STAGE_PACK_ORDER = ['research', 'outline', 'script', 'cards', 'compose']

export const STAGE_PACKS = {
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
}

// 通用包：无活跃阶段匹配（无 active，或活跃阶段没有对应包）时兜底——只含回写定位与产物规范通用款。
export const GENERIC_STAGE_PACK = {
  name: '通用',
  desc: '当前没有匹配到活跃阶段的专用资产包：按通用规矩处理本任务，用户指令优先。',
  artifactSpec: '产物用 studio_write_artifact 回写画布：text/transcript 传全文 text，image/video/audio/file 传本地文件绝对路径 path；只有当任务确实是镜头画面设计时才用 studio_write_card 回写对应镜头（no=Rxx）。改写/换说法/扩写既有产物时传 sourceArtifactId 挂谱系。',
}

// 当前活跃阶段 key：按流水线顺序取第一个 active 的阶段；没有 active 或活跃阶段不在包序（如音轨）回 ''。
export function activeStageKeyOf(stages) {
  const rows = stages !== null && typeof stages === 'object' && Array.isArray(stages) === false ? stages : {}
  for (const key of STAGE_PACK_ORDER) {
    if (rows[key] === 'active') return key
  }
  return ''
}

// 组装取包：活跃阶段有包给对应包，否则给通用包（canvas.jsx 按 episode.stages 调用后传 buildAiNodePrompt）。
export function stagePackOf(stages) {
  const key = activeStageKeyOf(stages)
  return key !== '' ? STAGE_PACKS[key] : GENERIC_STAGE_PACK
}

// ── S16-E 阶段推荐 v1：能力包 recommendStages 命中当前活跃阶段 → 推荐该项 ──
// 数据侧：官方包清单与本地 pack.json 都可声明 recommendStages（lib/packs.js 透传）。
// 本函数=匹配纯函数（client bundle 可 import——本文件零 node 内建依赖），palette ⭐ 徽章与
// bridge.js 组包提示行共用一个口径。stageKey 传 activeStageKeyOf(stages) 的产物。
// packs 条目坏形（null/非对象/无 recommendStages/非数组）一律跳过；stageKey 空串=无活跃阶段恒空；
// 返回命中条目、保持传入顺序（组内「推荐排最前」由渲染侧稳定排序实现）。
export function recommendedPacksOf(packs, stageKey) {
  if (typeof stageKey !== 'string' || stageKey === '') return []
  return (Array.isArray(packs) ? packs : []).filter(pack =>
    pack !== null && typeof pack === 'object'
    && Array.isArray(pack.recommendStages)
    && pack.recommendStages.includes(stageKey))
}
