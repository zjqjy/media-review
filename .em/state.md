# state.md — 项目当前状态（rec 默认只读这个）

> ⚡ ≤50 行单一恢复源；详细历史按需查 features/、decisions.md、problem-log.md

## Meta
- **项目**: media-review（自媒体 skill /media 门面 + feature/dsh-studio 分支：DSH 原生画布工作台插件）
- **类型**: general
- **当前步骤**: **S11-stage-interaction ✅ 开发完成·待真流线复验**（M1~M4 四子 agent 串行交付逐一复核：192 插件测试+504 python 测试全绿；改动未 commit）∥ S12-ai-canvas-contract 📋 计划落盘·待开工 N1（R0 四问定稿）∥ S13-p18-cleanup 📋 计划落盘·三件定稿（待开工排 S12 后；T1 kind 可提前热修）∥ S10-dsh-studio 🔄 收官段（contract v3 已入库 bd53168，待用户真流线复验+合并 main）∥ S8 ✅ S9 ✅ S7 🔄 E 终审待用户 ∥ S6 🔄 E 真发待用户 ∥ S1~S5 ✅
- **更新时间**: 2026-11-29
- **会话**: sess-20261129-dsh-studio

## 下一步动作
1. **S11 真流线复验（用户）**：按 plan.md 验收脚本走查（浮层逐句批注→挂回→v2 自动连线→diff/回滚→右键全量→素材回收/剪辑交接）→ /em verify s11 → 分批 commit 入库（M1~M4 改动全在工作区）
2. **S12 待开工 N1**：计划已落盘（plan.md：N1 脏标记+现拉+图卡 / N2 查询工具+资产包 / N3 交互重映射+死区），排 S11 后
3. **S13 待开工 T1**：计划已落盘（kind 修正/预览登记表围栏/素材整理三层约定+晋升制；T1 可提前热修），排 S12 后
4. S10 收官后：合并回 main 前同步 CLAUDE.md（提交风格新规：克制无 AI 前缀，brainstorm #10 有案）
5. S7 收尾（用户）→ /em verify s7；S6-E 首次真实发布（用户在场）→ /em verify s6

## 最近关键决策
- [2026-11-29] **S11 计划落盘·待开工**：六难点社区调研定稿（批注采 W3C Web Annotation 形状 / host difflib+append-only 回滚 / xyflow 页内菜单+注册表 / 预设仅新会话 / draft_blocks 复用+Segmenter 兜底）+ M1~M4 拆分（M4=shoot 原生读 episode，素材回收/剪辑交接改数据源）；draft 兼容层零残留
- [2026-11-29] **P18 拆分定音：三步困难→简单**：S11-stage-interaction（阶段视图公用核+逐字稿逐句批注+谱系线性递进链；R0-1 已定载体 A 画布内浮层+引擎复用 draft+半透明对照态）/ S12-ai-canvas-contract（图卡+注入时机+prompt 矩阵+鼠标键盘契约，开工前先仓库调研）/ S13-p18-cleanup（kind 修正可提前热修+音轨槽位）；每步独立 verify：build→MCP 实测→用户复验→commit
- [2026-11-29] **P18 成片验收十项只记不修**：产物回挂类型错/逐字稿缺逐句批注/谱系被 AI 卡扇形绑架（要线性递进+右键挂原 AI）/框选吃掉平移/拖动死区/阶段 prompt 引导错/AI 挂回体验差/阶段管理联动重构/成果展示+批注面板系统设计（口播-画面-分镜三列对应）/音轨阶段缺槽位；修复前每条过 R0
- [2026-11-28~29] **contract v3 四向交互定稿并三批全落地**：wire 即数据+节点即窗口+产物自动落画布+hover/右键编辑，C6 链式级联/C7 失败态重试/C8 预览全类型/C9 产物谱系（版本堆叠不画派生线+一条线原则+sourceArtifactId）；MCP 自动化实测全过（TDZ 真凶/墓碑吞重建/boot 守卫反效果等 8 bug 修），146 测试绿；p2p 90s 竖屏成片全插件流程实做（AI 操作者+用户验收）
- [2026-11-28] **R2 真流线重验失败→转交互重设计**（P17）：四向交互整体不达线不逐条 patch，先调研 tldraw/Flora/n8n/NodeTool 范式再定 contract；排查通道沉淀=DSH --remote-debugging-port=9222 + chrome-devtools MCP 直抓 console，不再要用户截图
- [2026-11-28] **S10 立项+首环贯通**：DSH 原生插件形态定稿（全屏接管+常驻画布+层架构；目录树/自动连线/02_AI产出 落盘；AI 禁改坐标）；便签→AI 拆稿→write_card 回写 MVP 主链实通，11 轮验收热修
- [2026-11-23] **S8 验收收录定音**：shotcraft 纯动画方向正式收录，「只抽资产不改内核」，落地载体 S10
- [2026-11-08] **S8/S9 实测定音**：S8 两级测试全过+坑#4 Remotion 下载器不走代理→代理 curl+place_headless.py 根治；S9 talkcraft 全链通但用户裁定不收录，方向定 shotcraft 纯动画，9 条 Win 坑可继承、许可红线消解
- [2026-11-08] S7 实锤合集：ego stdin vm await SyntaxError 无行号/新文章顶红 pages.spec 6→7 契约/preview 页绝不进 source//gzh 驱动器=ProseMirror keyboard.paste 原生粘贴+登录判据 URL token+「新的创作」/插图人工兜底
- [2026-11-07~08] S6+S5 定音合集：publish 方案A agent 直驾 ego-browser+SOP 教材化（只抄知识不抄运行时）/ego 权限弹窗手术须强杀全进程/话题联想点选成芯片；三区定音=R 后三组+认可可退回+读回掐段重组+草稿纯成果区

## 阻塞项 / 待办
- [ ] P1a 条目边界切字（未修，见 problem-log.md）
- [ ] P19 挂回副本软飞（容器相对坐标当绝对坐标用）——**已修 197 绿**，待用户重启复验确认（problem-log.md P19）
- [x] 8790 服务已换新血（2026-11-23 重启，装位现行版）

## 详细资料指针
| 内容 | 文件 |
|------|------|
| 步骤全表 | `features/README.md` |
| 决策全集 | `decisions.md` |
| 问题追踪 | `problem-log.md`（P16 已修 9 待复验 / P17 contract v3 缘起 / P18 十项待 R0） |
| S10 contract v3 | `features/S10-dsh-studio/plan-v3.md`（plan-v2/hvr/mockup 同目录） |
| S1 计划 | `features/S1-draft-workbench/plan.md` |
| S2 计划 | `features/S2-shoot-pipeline/plan.md` |
| S3 cover-skill 计划 | `features/S3-cover-skill/plan.md` |
| S4 delivery-loop 计划 | `features/S4-delivery-loop/plan.md` |
| S5 三区+读回 计划 | `features/S5-three-zone-workbench/plan.md` |
| S7 blog-gzh 计划 | `features/S7-blog-gzh/plan.md` |
| S8 shotcraft-test（已归档） | `history/S8-video-shotcraft-test/plan.md`（HVR/实测报告同目录） |
