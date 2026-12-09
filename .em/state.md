# state.md — 项目当前状态（rec 默认只读这个）

> ⚡ ≤50 行单一恢复源；详细历史按需查 features/、decisions.md、problem-log.md

## Meta
- **项目**: media-review（自媒体 skill /media 门面 + dsh-studio：DSH 原生画布工作台插件）
- **类型**: general
- **当前步骤**: **canvas-core 已合并回正式线 → dsh-deepboard@0.4.4**（2026-12-09）：S17 工作流包模型 + S16 画布核心一期全量进 feature/dsh-studio，开发线临时名 dsh-deepboard-dev 已摘（包名/API 前缀 /studio/api/更新源官方 npm 与正式线一致，不再支持并装）；合并 480 测试全绿 + dist 重建；**待发版 npm + 用户侧走查验收**（S17 七条 / S16 hvr 第 2~6 条）∥ S14 ✅ S15 ✅ ∥ S11 S12 S13 ✅ ∥ S10 ✅ 收官（合并即收官）∥ S7/S6 部分待用户 ∥ S1~S5 ✅
- **更新时间**: 2026-12-09
- **会话**: sess-20261129-dsh-studio

## 下一步动作
1. **发版 0.4.4 + 用户侧走查验收**（更新插件到 0.4.4，按 features/S17-workflow-pack-model/requirements.md 七条验证标准逐条过）：①存量 test_dev 打开零感知自动绑媒体包 ②工具条【📦】解绑→侧栏阶段消失、只剩基础入口、侧栏品牌变「画布/未绑定工作流包」 ③裸目录空态页绑包即用 ④**B20：简单发送不再千字包裹** ⑤绑 EM 包（EM 仓库 .canvas-packs/em-ledger）→ 侧栏品牌 EM、+EM 项目卡、AI 发起 prompt 以【工作流剧本】开头 ⑥🎨切 light/auto 生效、dark 观感无差异 ⑦150+ 卡大画布轮询不闪烁 → 走完 `/em verify s17`
2. S16 收官：hvr.md 第 2~6 条用户走查 → /em verify s16
3. S17 遗留：L1 插件化（em_project/em_step 卡种组件搬出核心到 EM 独立 DSH 插件）；S14/S15 em verify 补账；S7/S6 尾巴待用户
4. bug 队列：B19/B20 已修（B20 并入 S17-D）；B21 架构级（状态分层/订阅粒度/重组件懒挂载）仍开放，视实际增长再定

## 最近关键决策
- [2026-12-09] **canvas-core 合并回正式线（0.4.4）**：直接 git merge 不可行（两边把 plugin/dsh-studio 改成了不同目录名，377 条 rename/rename 冲突路径）→ 先在 canvas-core 落「摘 -dev 回正名」对齐提交（目录/包名/entry id/API 前缀/更新源/dev 胶囊全部回正式口径）再合，冲突降到 27 文件 80 块；逐块核对确认 canvas-core 是功能超集（studio 侧冲突行全是被 S17-C/D/F 重设计的旧版或 dev.8 移植的同款测试，零业务逻辑需搬运），解法=canvas-core 为底 + package.json/cordis.patch.yml/bug-queue/DETAIL.zh.md 四处人工定；合并后开发线不再支持与正式版并装（分支策略 2026-11-30 条的「并行隔离」阶段结束）
- [2026-11-30] **S16 立项（画布核心一期 R2 落盘）**：全量一期五件套（R0-1）——卡种注册表+EM 只读适配器+kb-mcp 注册与知识卡回链+palette v1 拖挂与能力组显示+阶段推荐 v1；同画布混排+聚合优先（R0-2，常驻仅 1 张 EM 项目卡，禁止全量铺卡）；kb 已是 MCP（S23-D）→ 只做注册+知识卡落画布；分支 feature/canvas-core，正式分支不动
- [2026-11-30] **S24 评估闭环（EM 仓库账本）**：能力编排画布定调（EM/媒体=可拖入工作流能力包，借 n8n 交互范式，执行核=AI 会话；知识库=AI 能力层）；一期开工首件事=client 跨插件卡种注册 spike（S24 ⑧.3）
- [2026-11-30] **分支策略**：feature/dsh-studio=正式版本分支；feature/canvas-core 承载画布核心开发（一~三期做加法零碰媒体，四期并入时「只开 [media]=现行 Studio」）
- [2026-11-30] **B1/B2/B6 即时修发布**（0.3.8/0.3.9/0.3.10/0.3.11）：AI 最终回复自动落画布文本卡（push-reply 双保险防早推）/拼包瘦身（大文本预览+指路+资产包砍教学段）/侧栏整栏可收起+阶段列表折叠；bug 批量模式运行中（B3/B4/B5 在队）
- [2026-11-29] **S12/S13 开发完成**：S12 N1 脏标记+现拉图卡/N2 studio_get_canvas+五份阶段资产包（删 stageMode 硬编码）/N3 键位重映射+死区修复；S13 T1 kind 硬推断纠正/T2 预览登记表围栏/T3 素材整理三层约定+organize/promote 端点+晋升制
- [2026-11-29] **S11 开发完成**：M1 阶段视图浮层+annotations 域（W3C 形状）/M2 谱系递进链（挂回双挂法+批注自动变本路要求）/M3 右键菜单注册表化（16 动作×8 类型+用技能处理）/M4 shoot 原生读 episode（draft 兼容层零残留）
- [2026-11-29] **P18 拆分定音：三步困难→简单**（S11/S12/S13），每步独立 verify
- [2026-11-28] **S10 立项**：DSH 原生插件形态定稿；contract v3 四向交互（C6~C9）

## 阻塞项 / 待办
- [ ] P1a 条目边界切字（未修，见 problem-log.md）
- [ ] P19~P41 修复已入库并随 0.3.x 实测；如仍有残留走 bug 队列（B3/B4/B5 在队）
- [ ] S12/P23 等残留：镜头卡 origin 持久化/lastSource per-session 化/重跑 prompt 内存登记/storyboard 等四阶段无资产包（后置池）
- [ ] state.md 决策列表只留近期；更早决策在 journal.md/decisions.md

## 详细资料指针
| 内容 | 文件 |
|------|------|
| 步骤全表 | `features/README.md` |
| 决策/时间线 | `journal.md`（本会话 S24 评估在 EM 仓库账本：embedded-project-manager/.em/features/S24-canvas-core-eval/report.md） |
| 问题追踪 | `problem-log.md` + `bug-queue.md`（批量模式） |
| S16 合同 | `features/S16-canvas-core-p1/plan.md` |
| S11~S15 | `features/S{11..15}-*/`（状态见 features/README.md） |
| 崩溃/坐标探针脚本 | `%TEMP%/dsh-crash-probe.mjs`、`dsh-probe.mjs`（CDP 9222） |

<!-- state.md 由 init/new/result/arch 命令自动维护；用户也可直接编辑 -->
