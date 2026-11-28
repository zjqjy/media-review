# S10 dsh-studio 调研评估卡（三线：官方能力面 / 生态扫描 / 轮子选型）

> 日期 2026-11-28 · 方法：本机已装插件源码反查（ds-harness-remote 0.6.8 / dsh-synapse 0.5.11）+ 官方文档站 + 生态全量扫描（后台 agent，48 次检索）
> 结论先行：**画布、任务状态机、工具注册、prompt 注入四大件全部有成熟轮子可引/可抄；我们的 MVP 核心（人批注层 + Rxx 脚本卡模型 + 卡↔会话双向路由 + episode 语义）生态确认无人做过——恰好是"造"的部分，且是最薄的一层胶水。**

## 一、官方能力面（实锤，全部本地验证过）

| 能力 | API | 出处 |
|---|---|---|
| Agent 工具注册 | `ctx.inject(["tools"], tc => tc.effect(() => tc.get("tools").register(defineTool({name, description, parameters, output:{schema,render}, execute}))))`，schema 自动进系统提示词 | 官方文档 develop/basic/tool + ds-harness-remote dist 实锤 |
| 工具策略钩子 | `tools/pre-execute`（allow/deny/ask）等四钩子；PTC 模式下进程内直调 `await tools.<name>(args)` | 官方 cookbook/adding-a-tool |
| 工具调用 UI 卡 | client 侧注册 `tool.call.toolview` 槽位 → 会话里工具调用渲染成富卡片 | 官方 cookbook |
| 会话直通 | client：`ctx.sessions.retain(id,{source})` → `binding.session.prompt([{type:'text',text}],'queue')`；agent 侧注入模式：`agent.inject`（不唤醒附注）vs `agent.steer`（唤醒式插话） | synapse client.js 实锤 + dsh-advisor 模式 |
| UI 注入 | 右栏 tab（`sidebarRight/sidebarRightTabs`）、会话下方卡槽（`ui-action-cards`）、iframe overlay（synapse 形态）；client 经 `dsh.client` 声明，ui-renderer 绑 React | 官方 packages/client README |
| 事件订阅 | host：`ctx.on('session/created'\|'session/event')`；**红线：绝不写自定义 session 事件（harness 拒收含未知事件类型的日志），只读观察**（dsh-track 血泪警告） | 本地反查 + dsh-track |
| 打包安装 | npm 包 + `cordis.patch.yml` `- insert:` + `package.json.dsh.bundle/client`；`dsh plugin --profile desktop add <pkg>`；无官方脚手架，社区用 tsdown/Vite 自建（DSHX 工具链为 preview 态） | 多插件源码 + DSHX 文章 |

官方文档站（此前的 SPA 抓取失败是误判，实际存在）：`deepseek-harness.github.io/deepseek-harness/en/develop/{basic/{,tool,config,publish},framework,cordis-tutorial/01..07}`。

## 二、生态裁决表（引=装来用 / 抄=抄代码或模式[保留许可声明] / 造=自建）

| 组件 | 裁决 | 对象 | 依据 |
|---|---|---|---|
| 画布引擎 | **引 React Flow**（@xyflow/react，MIT） | dsh-thoughtdag（809★，React Flow+Vite 跑在 DSH 会话上，npm 可装）已验证整条路 | 边/小地图/拖拽白送；S7 素材 DAG 早晚刚需；维护归上游 |
| 领域模式（episode↔会话绑定、canvas_* 工具族、媒体 API 中继防 CORS） | **抄** | NINKCH/dsh-infinite_canvas v0.17.9（Apache-2.0，128★，671 commits，活跃）——短剧工作室：script→分镜→生图→多镜视频→成片，**与本项目同构的产品** | 保留 Apache-2.0 声明；抄模式为主，代码按需 |
| 任务状态机（领任务→in_review→人验收，agent 无验收工具） | **抄** | DSH-taskboard（Apache-2.0，330★）：SQLite 单一权威、乐观版本号、刻意不给人验收工具——与本仓"zone 面板专属写"完全同构，互为印证 | 认可/验收环直接平移 |
| 一键喂 AI 原语 | **抄** | dsh-advisor（MIT，447 commits）：`agent.steer`（唤醒）/`agent.inject`（不唤醒）双模式——卡片点评默认 steer | 与 synapse prompt 队列互补 |
| 会话↔画布双向刷新 | **抄** | dsh-track（BSD-3）：深度链接 `/s/<sessionId>/<messageId>` + 只读 session 事件观察 + 240 测试的纯 DOM 注入纪律 | 卡片↔消息 id 映射要用它 |
| 工具→面板→版本化回写环 | **抄** | dsh-artifact（MIT，小而完整）：artifact 工具族 + 右栏沙箱 iframe 预览 + 20 版本 diff + promptSection 注入 | Rxx 卡编辑环的蓝本 |
| 文档镜头（长文批注逃生舱） | **抄**（候选引 muya） | dsh-marktext（muya WYSIWYG，386★ 活跃）vs 本仓 draft/web/app.js（1245 行，四件套+旁车语义已验证）——**优先自仓 draft 形态**，muya 仅当文档视图要 WYSIWYG 再引 | 数据同一份双投影，不引新编辑器内核 |
| 构建链 | **抄**（tsdown/Vite+esbuild） | thoughtdag / DSH-taskboard 均此路；DSHX（@becomeopc/dshx）类型化工具链为 preview，暂不押注 | 无官方脚手架 |
| **人批注层（删/换/评/亮锚定 Rxx 文本区间）** | **造** | 生态确认无任何插件做人批注——本仓 draft_blocks.py 三级回落（hash→quote→orphan）语义直接平移成 TS | 生态空白，正是差异化价值 |
| **Rxx 脚本卡模型 + episode 阶段状态机** | **造** | NINKCH 有镜头节点但无批注卡；taskboard 是通用软件任务板 | 本仓 Rxx 约定 + 定稿锁是独有资产 |
| **卡↔会话双向路由（选卡→steer→AI 回写→卡原地更新）** | **造** | 原语全齐（steer/inject/prompt/tools/toolview），无现成库，胶水自写 | MVP 的丝滑核心 |
| 发布/复盘/封面/剪辑执行层 | **复用本仓** | publish/blog/review/cover/cut/shoot 全套子技能 + ego 驱动器 | 零改造，agent 按既有 SKILL 剧本跑 |

## 三、风险与红线

1. **DSH 是 developer preview，官方明言 compatibility-breaking**——`peerDependencies` 钉 dsh 版本区间，装位实测对 0.2.x（dsh.so 已有版本闸门拒装的实锤案例）
2. **绝不写自定义 session 事件**（dsh-track 警告：含未知事件类型的日志会被 harness 拒收）——画布刷新走：工具回写（显式）+ session 事件只读观察（被动）
3. synapse 数据膨胀坑（issue #42）：canvas.json 只存布局+引用，文本本体在 md/json 旁车
4. NINKCH 抄袭许可：Apache-2.0 需保留声明（MIT 本仓兼容）
5. 端口/进程纪律：不另起 HTTP 服务，复用 DSH webServer（synapse 边界声明同款）

## 四、来源

主要：github.com/deepseek-ai/deepseek-harness · deepseek-harness.github.io/deepseek-harness/en/develop/basic · /develop/basic/tool · /reference/cookbook/adding-a-tool · github.com/NINKCH/dsh-infinite_canvas · github.com/chenxiachan/thoughtdag（注：作者 chenxiachan 非 liangmianya）· github.com/shengsheng90/DSH-taskboard · github.com/Jannchie/dsh-artifact · github.com/omdsh-dev/dsh-advisor · github.com/fakechris/dsh-track · github.com/Roland0511/dsh-marktext · dshx.io · dsh.so / deepseekspace.com / agentatlas.org（商店核验）· 本机 node_modules 源码反查
