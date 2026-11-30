# plan — S16 画布核心一期（EM 能力包试点 + kb + palette + 阶段推荐）

> 讨论ID: 20261130-canvas-core-p1 · 中档 · 2026-11-30 · 分支 feature/canvas-core
> 方案依据：S24 评估报告八章（embedded-project-manager/.em/features/S24-canvas-core-eval/report.md，已验收）——本文件只记一期实施的理解与拆分，不重讨方案。

## 方案

### 需求理解（R0 Q→A，用户已确认）
- **Q: R0-1 范围** → A: **全量一期五件套**：①卡种注册表接缝+client 跨插件注册 spike ②EM 只读适配器 ③kb-mcp 注册+知识卡回链 ④palette v1（拖挂+AI 卡能力组显示）⑤阶段推荐 v1；M~L（2~3 天 agent）
- **Q: R0-2 画布** → A: **同一张画布混排**——EM 卡直接落现有 Code 项目画布，不引入多空间机制（空间机制留演进，报告 §③ 已留路径）
- **kb 现状澄清（用户点破）**：kb 已是 MCP（S23-D kb-mcp 五工具）——二期 kb 工作=注册配置+知识卡落画布，非重造接口

### 范围五件套要点
1. **卡种注册表**：NODE_TYPES 声明式注册（组件+序列化对+菜单/工具贡献），替换 nodes.jsx/graph.js/canvas.jsx 硬编码 switch；现有 10 卡种全走注册表，行为不变=安全网
2. **EM 只读适配器**：host `/studio/api/em/*` 聚合端点（复用 emstate.py + state.md 宽容解析）；卡种=项目卡（聚合：活跃步骤 chips+阻塞徽章+决策一行）+按需下钻步骤/阻塞卡；数据源默认 embedded-project-manager
3. **kb**：kb-mcp 注册进 DSH MCP 配置（先探明 DSH MCP 配置格式）；知识卡种：AI propose 后感知落卡+origin 回链自动连线来源卡
4. **palette v1**：能力清单（官方包+`.canvas-packs/` 本地扫描=`/studio/api/packs` 新端点+技能清单）；拖/点到 AI 卡挂载（持久化+组包注入 pack 上下文）；AI 卡能力组 chips（技能/kb/所属包）
5. **阶段推荐 v1**：包/资产包声明阶段推荐项 → palette 推荐标记 + 组包提示行

### 关键约束（继承 S24）
- 插件化节奏（S24 ⑧.3）：一期核心插件内部模块化不拆包；**S16-A 首件事=client 跨插件卡种注册 spike**（结论落盘，决定二~三期拆包方式）
- 聚合优先：任何域的数据先聚合按需展开，禁止全量铺卡（成为后续所有适配器通则）
- 与 n8n 划界：不做触发器/定时/DAG 执行引擎
- 正式分支 feature/dsh-studio 全程不动；媒体现有功能零回归

## 拆分

| ID | 名称 | 内容 | 依赖 | 验证方式 | 预估 |
|----|------|------|------|---------|------|
| S16-A | 卡种注册表接缝+技术 spike | spike 探明 client 跨插件卡种注册（结论落盘）；NODE_TYPES 注册表重构，10 卡种改走注册表 | — | spike 结论落盘；275 测试全绿+媒体画布回归零变化 | ~0.5 天 |
| S16-B | EM 只读适配器 | /studio/api/em/* 聚合端点；项目卡（聚合）+按需下钻步骤/阻塞卡；EM-SKILL 数据源 | A | Code 画布常驻 1 张 EM 项目卡，数据与 .em 一致；下钻单张步骤卡 | ~0.5 天 |
| S16-C | kb 注册+知识卡回链 | kb-mcp 注册 DSH；知识卡种：propose 后感知落卡+origin 回链 | A | propose 一条→画布落卡连来源卡；AI 可调 kb search | ~0.5 天 |
| S16-D | palette v1+AI 卡能力组 | /studio/api/packs 扫描端点；palette 面板；拖/点挂载（持久化+组包注入）；能力组 chips | A B | palette 列包/技能；拖 EM 包→chips 显示→prompt 带包上下文 | ~0.5~1 天 |
| S16-E | 阶段推荐 v1+整体验收 | 推荐声明→palette 标记+组包提示；五件套真数据全链路演示→HVR→verify s16 | A B C D | 调研阶段推荐标记；用户真数据过目认可 | ~0.5 天 |

依赖链：A → B/C/D（B/C 可并行）→ E。合计 2.5~3 天 agent 工时。

### 关键决策
- [2026-11-30] 范围=全量一期五件套（R0-1 选 A）
- [2026-11-30] 同画布混排+聚合优先（R0-2 选 A + 用户追加「不会一大堆卡」约束）
- [2026-11-30] kb 走 MCP 注册路线（用户点破 kb 已是 MCP，二期开发收缩为知识卡落画布）
