# S10 dsh-studio 需求确认（MVP）

> 定位一句话：DSH 原生插件——自媒体一条视频的常驻无限画布工作台，人批注、AI 干活、零切换。
> 装置：npm 插件包（host = 纯 ESM JS 零构建，client = Vite + React + React Flow），`dsh plugin` 装 desktop profile。

## MVP 范围

**做**：常驻画布底座（层架构）+ 阶段轨道（10 阶段显示、仅「脚本」点亮）+ Rxx 脚本卡（从逐字稿 md 解析）+ 批注四件套（评/换/删/亮）+ 「发 AI」（组装上下文直通当前会话）+ `studio_*` 原生工具（AI 读状态/回写脚本卡）+ 回写后画布刷新 + 版本 rev/stale 基础。

**不做**（架构留位）：十阶段门流转执行、口播/音频粗剪、素材节点 DAG 编辑、文档镜头双投影、发布复盘接线、多期管理、toolview 富卡片。

**长期路线（MVP 后，本期不实现）**：① 专属 agent 化——studio 子技能剧本让任意 agent 读 episode.json 即知「现在该干嘛」，工具族扩展到全阶段；② 阶段门流转执行 + stale 增量重做自动化；③ 素材阶段拓扑调度（AI 节点产物自动渲染）；④ 文档镜头双投影；⑤ 多期管理。

## 阶段门表（全量设计，MVP 仅展示层）

| # | 阶段 | 门（人按） | 产物 | MVP |
|---|---|---|---|---|
| 1 | 调研 | 勾定痛点+论据（MVP：画布自由区承载，结构化 UI 后置） | research.md | 锁 |
| 2 | 大纲 | 🔒（同上） | outline.md | 锁 |
| 3 | 逐字稿 | 🔒 → 冻结 Rxx（反复打磨多轮，满意才锁） | script.md（Rxx 行） | 锁 |

**阶段起点语义（2026-11-28 用户修正）**：新建项目 → **调研 active**（一切从流程起点开始，画布自由区就是调研/大纲的工作面）；导入逐字稿 = 捷径——调研/大纲/逐字稿自动标 done（历史在画布可见），脚本 active + 冻结 Rxx。
| 4 | 口播+粗剪 | 🔒音频+时间戳（录音→粗剪→听→改可循环几轮→转写回写逐字稿，定全期音频基础） | audio+srt+script_v2 | 锁 |
| 5 | 脚本 | 🔒 | script_cards（episode.json） | **点亮** |
| 6 | 分镜 | 🔒（三栏对照） | storyboard.json | 锁 |
| 7 | 素材画布 | 每镜头 approved→合成 | canvas+assets | 锁 |
| 8 | 合成+审阅 | 成片/封面/标题简介 | final.mp4+meta | 锁 |
| 9 | 发布 | 确认单→真发（小红书/B站/抖音=视频；公众号/个人博客=文字，复用 publish/blog 子技能） | .publish.json | 锁 |
| 10 | 复盘 | 写回知识库 | 复盘报告 | 锁 |

回流机制：上游 rev 变更 → 下游同 Rxx 标 ⚠️stale（episode.json 记 per-stage per-Rxx revision 号，数字比对）。

## 数据契约

episode 根目录 = DSH 会话工作区 cwd（视频项目根）。两个文件：

**`<cwd>/.studio/episode.json`**（内容状态，host 单写者：工具回写 + API；乐观版本）：

```json
{
  "version": 1, "rev": 12, "title": "一期标题",
  "script": { "mdPath": "相对路径.md", "sha256": "…", "rows": [
      {"no": "R01", "section": "冷开场", "voice": "口播原文", "visual": ""} ] },
  "cards": { "R01": { "rev": 2, "design": "画面设计文本", "source": "ai|human", "updatedAt": "…" } },
  "annotations": [ { "id": "a3", "rxx": "R01", "kind": "comment|replace|del|highlight",
      "quote": "锚定引文（可空）", "text": "批注内容", "resolved": false, "createdAt": "…" } ],
  "stages": { "script": "done", "cards": "active", "outline": "locked", "…" : "locked" },
  "session": { "id": "session-…", "title": "第5期制作" },
  "promptTemplate": "给 R{no} 做画面设计…现有批注：{annotations}"
}
```

**`<cwd>/.studio/canvas.json`**（图结构+布局，last-writer-wins 可接受；正文全在 episode.json）：

```json
{ "nodes": {
    "R01#voice":   { "kind": "voice",       "rxx": "R01", "x": 0, "y": 0 },
    "R01#script":  { "kind": "script_card", "rxx": "R01", "x": 0, "y": 0 },
    "ai1":         { "kind": "ai", "instruction": "按口播节奏剪成 15s…", "x": 0, "y": 0 },
    "d1":          { "kind": "deliverable", "rxx": "R01", "x": 0, "y": 0 } },
  "edges": [ { "from": "R01#voice", "to": "ai1", "seq": 0 },
             { "from": "ai1", "to": "d1" } ],
  "camera": { "x": 0, "y": 0, "zoom": 1 } }
```

## 界面形态与画布图模型（2026-11-28 用户拍板修订）

1. **全屏接管**：synapse 同款——顶部「对话 | 工作台」pill 一键切换，画布吃满主区；DSH 左栏保留（一期选择 + 阶段轨道竖排）。右栏小窗方案否决（画布太小）
2. **自由连线**：节点带端口，拖拽连线表达——依赖（R01 生成需要口播/画面）、返工（要改的前置产物连进来）、多素材合流；连线顺序 = AI 引用顺序
3. **AI 也是画布元素**（`kind:"ai"` 节点）：把任意若干节点连进一个 AI 处理器，写一句话要求，「处理」= client 按连线顺序组装全部上游内容+指令 → `session.prompt('queue')` 直通当前会话 → AI 回写 = 追加产出节点+连边（deliverables 只许追加红线平移）。生态实锤：NINKCH 的 AI 是聊天驱动不落画布，本设计为 DSH 生态内首个画布 AI 元素
4. MVP 的 AI 节点「处理」只走 prompt 直通，不做自动渲染调度（拓扑执行器留给素材阶段）
5. **常驻画布 + 层（2026-11-28 用户拍板）**：画布贯彻整条流水线而非只做素材阶段——Rxx 镜头组从逐字稿定稿起就诞生在画布上，组内纵向层堆叠（口播→脚本→分镜→素材）；阶段轨道切换 = 切所有组里展开哪一层，非当前层折叠窄条，stale 标记打在层间；canvas.json 节点 id 用 `Rxx#voice`/`Rxx#script` 等约定表达层归属
6. **文档镜头（逃生舱）**：长文批注（如整篇逐字稿打磨）在文档视图比画布卡片舒服——数据同一份双投影（画布↔文档），MVP 外，素材阶段前落地
7. **视觉基准**：MiniMax Design（用户附图）+ dsh-synapse 的深色画布观感

## 工具契约（host 经 `tools.register` 注册，schema 自动进提示词）

| 工具 | 入参 | 出参 | 行为 |
|---|---|---|---|
| `studio_get_episode` | 无 | {title, stage, rows[], cards{}, pendingAnnotations[]} | AI 感知现状的唯一定式 |
| `studio_write_card` | {no, design} | {ok, rev, staleWarnings[]} | 追加新 rev 的脚本卡；episode rev+1；校验 Rxx 存在 |

批注只读（annotations 随 get_episode 返回）；AI 绝无写批注/定稿/推进阶段的工具（人专属，与 taskboard 人群验收门同构）。

## HTTP API（host `webServer.register`，prefix `/studio/api`，仅 localhost）

- `GET /studio/api/episode` → episode 全量（画布首屏 + 轮询）
- `PUT /studio/api/annotations` → 人批注增改（body: 全量 annotations，乐观 rev 校验）
- `PUT /studio/api/canvas` → 布局保存
- `GET /studio/api/info` → 插件版本/健康
- 刷新机制：client 2s 轮询 episode + `ctx.sessions` 会话事件订阅即时刷新（只读观察，绝不写自定义事件）

## 交互契约

- 批注四件套沿用 draft 语义：评（comment）/ 换（replace 附期望改法）/ 删（del）/ 亮（highlight）
- 「发 AI」：client 组装 promptTemplate（带 Rxx + 口播原文 + 当前卡 + 未决批注）→ `session.prompt(text,'queue')` 直通当前会话；组装上限 ~4k 字
- md 本体 MVP 只读（逐字稿已定稿）；AI 回写只落 episode.json 的 cards

## 红线

1. 绝不写自定义 session 事件（harness 拒收含未知事件的日志）；会话侧只读
2. AI 不定稿、不批注、不推进阶段——批注/门/验收是人专属写
3. 不另起 HTTP 进程；API 仅本机；canvas.json 只存布局与引用，不存正文（synapse 膨胀教训）
4. peerDependencies 钉 dsh 版本区间；对 0.2.x 实测
5. episode.json 校验失败拒写（中文错误清单），乐观 rev 防覆盖

## 验收标准（MVP 出口）

真实一期逐字稿（用户提供）在 DSH desktop 里跑通一条完整闭环：画布出 Rxx 卡 → 人点批注 → 「发 AI」→ AI 调 studio_write_card 回写 → 画布原地刷新 → 批注可 resolve。全程人不离开 DSH 窗口。

## 补充设计（2026-11-28 用户验收反馈定稿）

1. **打开/新建项目**：向导两动作——「打开项目」（加载已有 .studio）、「新建项目」（**逐字稿可选**；新建后从**调研阶段**开始；稿后经 `POST /studio/api/import-script` 随时补/换，补稿=调研/大纲/逐字稿标 done + 冻结 Rxx 进脚本阶段）。**最近项目列表**：侧栏「一期」下拉列最近打开的项目（localStorage 记目录/标题/时间），一键切换
2. **AI 会话持久绑定**（v1 单绑定，被 3 泛化）：`episode.session {id,title}` 随项目持久化；发 AI 目标解析 = 绑定会话 → 当前会话（toast 建议绑定）→ 报错引导
3. **会话层 conversations[]（多 AI 会话并行，2026-11-28 用户定稿）**：`episode.conversations[] = {id, sessionId, title, role:画面设计|分镜|素材|审阅, createdAt, lastActiveAt}`；canvas 的 AI 节点存 `conversation` 引用；行为五条——建绑三选（当前/新建/选已有）、按元素路由（多会话并行互不串）、历史本体归 DSH 不复制（绝不写会话事件）、元素显会话标题+实时 running 状态点+「在会话中打开」（openSession 跳回）、失效标灰一键重绑；并行回写由单写者+乐观 rev+工具重试兜底
3. 逐字稿 md 允许 cwd 外绝对路径（知识库 vault 直填）；项目目录由向导显式指定，不再绑死会话 cwd

## 补充设计 v2（2026-11-28 用户首环跑通后定稿方向）

**首环实测记录**：便签 → AI 拆稿 → studio_import_script → R01 生成（阶段翻转 cards）→ studio_write_card 回写第 1 版——MVP 主链全通。

1. **回写协议 v2（typed 产物清单，2026-11-28 用户拍板）**：新工具 `studio_write_artifact`——artifacts 数组多形态（text/image/video/audio/file/transcript）；**项目目录树定稿**：`00_口播 / 01_素材{图片,视频,音频} / 02_AI产出/<轮次id>/ / 03_字幕卡 / 04_成片 / 05_发布`（新建项目自动脚手架，旧项目不迁移）；媒体落 `02_AI产出/<轮次id>/`（外部路径 host 复制归档，host 静态服务 `/studio/api/file` 供预览，限 cwd 内只读）；产物节点自动落发起 AI 元素右侧下游 + 自动连线（AI 禁改坐标白名单），同 kind 成列、碰撞 28px 下移；产物登记 episode.artifacts[] 只许追加；媒体预览 image img / video poster / audio controls
2. **画布 → AI 反向增强**：图片素材 prompt 注明「可用 Read 工具查看图片内容」（agent 多模态直读本地文件）
3. **容器**：框选一批节点 →「打包为容器」（xyflow group/parentId 机制）→ 容器可命名 → 连线给 AI = 整批按序输入；collectAiMaterials 展开容器子节点
4. **生态调研**（进行中）：NINKCH canvas_* 产物组织 / ComfyUI typed slots / dsh-artifact 产物协议 / Flora 媒体节点
4. **AI 元素技能选择器（2026-11-28 用户需求）**：内置技能注册表（默认=media 管线八件：aigen/cards/motion/cut/cover/publish/blog/review，各带 id/label/hint；后续支持宿主配置覆盖）；AI 元素（绑定面板 + 卡片）可选技能（默认不指定）；选中技能注入 prompt 首部「【技能指令】处理本任务时使用技能 <id>：<hint>」；conversations[].skill 字段持久化。模型标签纠偏同轮：会话模型由 DSH 侧决定
