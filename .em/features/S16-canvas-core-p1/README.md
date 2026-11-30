# S16-canvas-core-p1 — 画布核心一期：EM 能力包试点 + kb + palette + 阶段推荐

> 状态卡：feature 目录的入口，`/em pi` 与 `/em stat -v` 扫描本行

| 字段 | 值 |
|------|-----|
| 状态 | 🆕 计划完成（R0-R2 确认，S16-A 待执行；分支 feature/canvas-core） |
| 档位 | 中 |
| 日期 | 2026-11-30 |
| HVR | `hvr.md`（verify 后存在） |
| 方案依据 | S24 评估报告（embedded-project-manager/.em/features/S24-canvas-core-eval/report.md，八章已验收） |

## 一句话目标
画布核心一期落地：卡种注册表接缝 + EM 只读适配器（聚合优先）+ kb 注册与知识卡回链 + palette v1（拖挂/能力显示）+ 阶段推荐 v1——Code 画布上看到真实 EM 卡，AI 卡能挂能力，工作流阶段有推荐。

## 关键决策（≤3 条）
- [2026-11-30] 范围=全量一期五件套（R0-1）：EM 只读卡+卡种注册表+kb-mcp 注册+知识卡回链+palette v1（拖挂+能力组显示）+阶段推荐 v1；M~L
- [2026-11-30] 同一张画布混排（R0-2）：EM 卡直接落在现有 Code 画布，不引入多空间机制；**EM 适配器聚合优先**——常驻仅 1 张项目卡（活跃步骤 chips+阻塞徽章），步骤/阻塞卡按需下钻，禁止全量铺卡
- [2026-11-30] 插件化节奏引用 S24 ⑧.3：一期核心插件内部模块化不拆包；**开工第一件事=client 跨插件卡种注册技术 spike**

## 产物清单
- `plan.md` — 方案 + 拆分
- `hvr.md` — 验证请求与结果（待 verify）

<!-- feature 完成时：整个目录由 /em result 提示 mv 到 history/（LIFECYCLE #8） -->
