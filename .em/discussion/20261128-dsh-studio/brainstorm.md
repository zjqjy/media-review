# S10 dsh-studio 头脑风暴（难点与决议）

| # | 难点 | 方案 | 决议 |
|---|---|---|---|
| 1 | 开发循环：desktop 插件改一次重启一次，慢 | 官方 dev-load：`pnpm dsh web --patch <绝对路径>`（web profile 热路）先跑通 M1~M4，M5 再装 desktop 实测 | 采用；WSL 里 `npx @deepseek-ai/dsh web` 可作自动化冒烟，desktop 侧留用户 |
| 2 | UI 宿主形态 | **全屏接管（用户拍板 2026-11-28）**：synapse 同款顶部「对话 \| 工作台」pill 一键切换，画布吃满主区；右栏小窗否决（画布太小）。client 形态随 React Flow 走 Vite 构建 | 已定，出 PNG 示意图两张（mockups/） |
| 3 | client 构建：React Flow 需要 React+打包，而 host 想零构建 | host 与 client 分治：host 纯 ESM JS（node --check 即验，synapse 同款零构建）；client Vite+React+React Flow（thoughtdag/taskboard 同款） | 采用 |
| 4 | 「发 AI」原语：session.prompt 队列 vs agent.steer/inject | MVP 用 synapse 实锤的 `session.prompt(text,'queue')`（空闲即跑、忙碌排队）；steer/inject（advisor 模式）作后续增强（区分唤醒/静默） | 采用 |
| 5 | 并发与一致性：工具回写 vs API 写 vs 人多端 | episode.json host 进程单写者 + 乐观 rev（PUT/工具均带 rev 校验，不符 409）；canvas.json 布局 last-writer-wins（synapse 同款取舍） | 采用 |
| 6 | 逐字稿 md 解析移植（Python→TS） | 只需只读解析：`## 分节` + 表格行（时间轴/口播/画面三列），Rxx 按出现顺序编号——照抄 工作台.py parse_md 的正则口径，配 fixtures 单测 | 采用；md round-trip 渲染不移植（MVP 不写 md） |
| 7 | Windows/WSL 边界：DSH desktop 在 Windows，仓库在 F: | 开发在 WSL 对 /mnt/f；episode 根=cwd 由 DSH 提供（Windows 路径），host 侧全走 node:path，不硬编码盘符；M5 在 Windows desktop 实测 | 采用 |
| 8 | 画布数据膨胀 | canvas.json 只有 positions/camera；卡片正文全在 episode.json；单文件上限意识（synapse issue #42） | 已入红线 |
| 9 | prompt 组装失控（上下文过大） | 只装当前 Rxx：口播原文+当前卡+该卡未决批注+模板；~4k 字上限；模板可改存 episode.json | 采用 |
| 10 | 插件身份与风格 | 提交信息与注释克制、自然、不带 AI 痕迹（用户 2026-11-28 明确）。注意：CLAUDE.md 旧开发约定是「AI: <动作>」前缀——本分支起废弃该风格，合并回 main 时同步改 CLAUDE.md | 全程执行 |
| 11 | AI 元素节点（用户 2026-11-28 提出） | AI 也是画布元素：任意若干节点连进一个 AI 处理器（多输入，连线顺序=引用顺序），一句话要求，处理=组装 prompt 直通会话，回写=追加产出节点+连边。生态实锤 NINKCH 的 AI 是聊天驱动不落画布（canvas_* 工具族操作画布）→ 本设计为 DSH 生态首个画布 AI 元素，ComfyUI/Flora 式接线模式 | 进 requirements 图模型 v2；MVP 只做 prompt 直通，不做拓扑调度 |

生态可抄清单（实现时对照源码，许可保留）：NINKCH/dsh-infinite_canvas（episode↔会话绑定、canvas_* 工具族、媒体中继）、DSH-taskboard（乐观版本号+人验收门）、dsh-track（只读事件观察+深度链接）、dsh-advisor（steer/inject）、thoughtdag（React Flow 装配）。
