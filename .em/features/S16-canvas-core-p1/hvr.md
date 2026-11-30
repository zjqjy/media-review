# HVR — S16 画布核心一期（canvas-core P1）

**步骤**: S16-E — 阶段推荐 v1 + 整体验收（A~E 五子步骤全交付）
**验证时间**: 待用户验收（2026-11-30 交付，子 agent 开发）
**验证人**: 用户（验收后回填）
**关联**: `plugin/dsh-studio`（feature/canvas-core 分支）+ `.em/features/S16-canvas-core-p1/`（plan.md / s16-a-spike.md / journal.md S16-A~E 条目）

---

## 验证目标

一期五件套全部经用户过目无异议：A 卡种注册表接缝+跨插件 spike → B EM 只读适配器 → C kb 注册+知识卡回链 → D palette v1+挂载链路 → E 阶段推荐 v1。机器侧前置（测试全绿+构建成功）已由开发侧完成，本清单是宿主侧人工验收项。

---

## 验证请求（用户过目清单）

| # | 检查项 | 核对方式 | 状态 |
|---|--------|---------|------|
| 1 | 卡种注册表重构零回归：275 基线 → 322 全绿，`npm run build` 成功（75 modules）；媒体画布行为不变（镜头卡/批注/挂回/容器/发 AI 全链照旧） | 在 `plugin/dsh-studio` 跑 `node --test test/*.test.js`（应 322 pass 0 fail）与 `npm run build`；再随便开一个媒体项目画布走几轮日常操作（批注镜头卡/挂回/打包容器/发一条处理）确认无异常 | ⬜ |
| 2 | EM 项目卡聚合仪表盘出真实数据：当前步骤一行/步骤 chips（S21~S24）/阻塞徽章（「✖ N 项待办」）/决策行；点步骤 chip 下钻出步骤卡 | 画布工具条「+ EM 项目卡」→ 选本仓目录（含 .em/state.md）→ 卡面应出真实数据（对标 journal 里 S21~S24 的实际状态）；点任一步骤 chip → 右侧落步骤卡，同一步骤再点=定位不重建 | ⬜ |
| 3 | kb-mcp 注册生效 + 知识卡感知落卡 origin 回链：重启 DSH 后**新会话**有 kb 七工具；vault 新卡带 origin 且画布有对应 EM 卡时 ≤30s 自动落知识卡并连线（EM→知识卡） | ①重启 DSH → 新会话问「你有哪些 kb 工具」（应有 search/read/note/review/status/skills_promotable/promote_skill）；②前提=画布已有 EM 项目卡（origin.project 命中该 emCwd）且设置 KB_VAULT 环境变量或 `~/.kb/config.toml` → vault 加一张带 `origin:{project,step}` 的卡，等自动落卡+连步骤卡（无步骤卡连项目卡） | ⬜ |
| 4 | palette v1 三组齐全 + 挂载链路：官方/项目/全局包与技能四段列表；选中 AI 卡点「挂载」→ 卡头能力组 chips（🧩包/🧠技能/🔎kb）出现；发起处理在输入全貌浮层看到【能力包】/【技能】注入行 | 画布工具条「🧩 能力」→ 官方包两组+技能组可见；选中一张 AI 卡挂「媒体能力包」+任一技能 → 卡头出 chips；点「处理」→ 预览浮层核对「【能力包】媒体能力包：…」「【技能】…」行；不挂载的另一张 AI 卡不应有这两行 | ⬜ |
| 5 | 阶段推荐 v1：项目处于调研（research）或镜头设计（cards）阶段时，palette 里媒体包带 ⭐「本阶段推荐」徽章且排官方组最前；未挂载时发起处理的 prompt 出现【阶段推荐】+「尚未挂载」引导行；挂载后该行保留引导消失且【能力包】行不重复 | 把阶段推进到调研或 cards（episode.stages 该阶段 active）→ 开 palette：媒体包带 ⭐ 且在官方组第一位、EM 包无 ⭐；不挂载直接发起处理 → 预览浮层【阶段资产包】段之后有「【阶段推荐】当前阶段建议使用能力包 媒体能力包（…）——尚未挂载…」；挂载后再发起 → 引导段消失，「【能力包】媒体能力包」只出现一次 | ⬜ |
| 6 | spike 结论与插件化路线一致：s16-a-spike.md 的「核心暴露卡种注册 API + 能力包插件 slots.inject 贡献卡种工厂」与 S24 报告 ⑧.3 分期（一期核心内部模块化不拆包、二~三期拆包搬家非重构）一致 | 读 `.em/features/S16-canvas-core-p1/s16-a-spike.md` 第 2/4 节，对照 S24 report ⑧.3（embedded-project-manager 仓库）：一期 node-registry 接口形态与未来 slots 注册同构、host 侧各包本就独立插件零新机制 | ⬜ |

**验收方式**：逐条核对后回填 ✅/❌；对某条有异议直接指出，修订后重验。

---

## 验证结果

（待用户验收后回填）
