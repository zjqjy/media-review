# state.md — 项目当前状态（rec 默认只读这个）

> ⚡ ≤50 行单一恢复源；详细历史按需查 features/、decisions.md、problem-log.md

## Meta
- **项目**: media-review（自媒体 skill /media 门面 + dsh-studio：DSH 原生画布工作台插件）
- **类型**: general
- **当前步骤**: **S17 🔄 开发中（A+B+C 已完成入库发版 0.3.18-dev.4；下一步 S17-D playbook 注入+prompt 新契约（B20 验收）；其后 E∥F；deep 20261203）**——绑定 `.deepboard/pack.json` 已通/侧栏阶段与工具条入口已随包（绑媒体=现状锚，未绑=隐藏，声明包=.deepboard/stages.json 包自管）/媒体自身包化=核心瘦身/皮肤三层（R0-9）/prompt 分层（B20 并入）∥ S16 🔄 开发全完成→HVR 验收中（A~E 已入库，hvr 第 1 条机器侧预验 394/394；第 2~6 条待用户走查）——本分支插件临时名 **dsh-deepboard-dev@0.3.18-dev.4**（P41/P41b 全隔离可并启）∥ feature/dsh-studio=正式版本分支（dsh-deepboard@**0.4.1** 已发官方 npm，含 B19 IME 修复）∥ S14 ✅ S15 ✅ ∥ S11 S12 S13 ✅ ∥ S10 🔄 收官段 ∥ S7/S6 部分待用户 ∥ S1~S5 ✅
- **更新时间**: 2026-12-03
- **会话**: sess-20261129-dsh-studio

## 下一步动作
1. **S17-D playbook 注入 + prompt 新契约**（注入段注册表；绑包项目 AI 卡发起自动注入 playbook 最高优先级段；资产包/图卡链/推荐行迁入段注册表按需化；素材行精简；预览=全貌、发送=精简 → B20 验收；plan 见 features/S17-workflow-pack-model/）
2. **S17-E 媒体包化迁移 + EM 包骨架**∥ **S17-F 皮肤系统**——D 完成后可并行
3. S17-A/B/C 用户侧验证（更新插件到 0.3.18-dev.4）：①test_dev 打开自动绑媒体包+侧栏现状不变 ②「📦 工作流包」解绑→侧栏阶段消失、工具条只剩基础入口 ③裸目录空态页绑包→侧栏出包声明阶段、推进走 stages.json ④大画布轮询不闪烁
4. S16 收官：hvr.md 第 2~6 条用户走查 → /em verify s16
1. **S16-A 卡种注册表接缝+client 跨插件 spike**（S24 ⑧.3 首件事）→ `/em verify s16-a`；依赖链 A→B/C/D→E 见 `features/S16-canvas-core-p1/plan.md`（方案依据 S24 报告，在 EM 仓库账本）
2. bug 队列 B3/B4/B5（容器重命名/缩放单轴/划选批注）在正式分支走「统一修」
3. S14/S15 em verify 补账；S10 收官合并 main；S7/S6 尾巴待用户

## 最近关键决策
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
