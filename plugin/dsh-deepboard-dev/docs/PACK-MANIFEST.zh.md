# 工作流包 manifest v2 —— pack.json 字段规范

> S17-A 落地件 · 2026-12-03 · 校验实现：`lib/pack_manifest.js`（纯层，node --test 全覆盖）
> 加载入口：`lib/packs.js` 扫描层（L2 声明包）· 消费排期：S17-B 绑定 / S17-C 阶段元素渲染 / S17-D playbook 注入 / S17-F 皮肤

## 包放哪里（L2 声明包）

每包一个目录，目录里一份 `pack.json`：

| 层级 | 位置 | 包 id 前缀 |
|------|------|-----------|
| 项目级 | `<项目>/.canvas-packs/<包名>/pack.json` | `project:` |
| 全局级 | `~/.dsh/canvas-packs/<包名>/pack.json` | `global:` |
| L1 官方包 | 随 dsh-deepboard-dev 插件内置 | `official:` |

扫描全程宽容：目录不存在/坏 JSON/空文件一律跳过，不炸端点。

## 字段总表

```jsonc
{
  // ── 基本身份（v1 就有，v2 原样兼容）──
  "name": "EM 轻流程",              // 展示名；缺省回退目录名
  "description": "填表即用的 EM 工作流",
  "skill": "em",                    // v1 能力包的技能引用位（S16-D 原样透传）
  "recommendStages": ["inbox"],     // v1 阶段推荐（S16-E）：活跃阶段命中 → palette ⭐

  // ── v2 四件套（S17 plan R0-3）──
  "stages": [                       // 阶段列表：项目绑包后侧栏按它渲染（S17-C）
    { "key": "inbox", "label": "收集箱", "description": "素材/想法先扔进来" },
    "triage"                        // 裸字符串简写 = { key: "triage", label: "triage" }
  ],
  "elements": [                     // 新建入口声明：工具条/右键按它过滤（S17-C；R0-5 管入口不管注册）
    { "kind": "em_project", "label": "EM 项目卡", "description": "EM 账本只读映射卡" }
  ],
  "capabilities": [                 // 能力组：palette 展示 + AI 卡挂载（S16-D 机制的包内版）
    { "name": "账本投影", "id": "ledger", "description": "…", "skill": "/em" }
  ],
  "playbook": { "skill": "em" },    // AI 剧本（S17-D 注入，最高优先级段）；二选一：
                                    //   { "skill": "em" }   引用现成技能（优先，零重写）
                                    //   { "inline": "第一步…\n第二步…" } 内联指令兜底
                                    //   裸字符串 "em" = { "skill": "em" } 简写

  // ── v2 皮肤（R0-9，S17-F 消费）──
  "theme": { "--db-accent": "#22c55e", "--db-density": "0.9" }  // CSS 变量覆盖集
}
```

**v1 兼容**：只有 `name/description/skill/recommendStages` 的存量清单是合法 v2（四件套全可选，
不声明 = 该维度不启用），零迁移。`version` 字段可写可不写，校验层不消费。

## 校验口径（宽容 + 可诊断）

- **整包拒收**只有一种：pack.json 解析出非对象（数组/数字/字符串/null）——扫描层跳过该包。
- **字段级坏项逐条丢弃**，包本体保留；非致命问题以 `warnings: [{path, message}]` 随包条目带出
  （`GET /deepboard-dev/api/packs` 可见，S17-B 绑定 UI 消费）。
- 同 key/kind/id 重复 → 静默去重保留首个（不算错误）；坏项的 `path` 用原数组下标定位。
- `playbook` 歧义（skill+inline 并存）与空壳 → 整体丢弃 + 一条 warning：**宁缺勿错，错剧本比没剧本危险**。
- `theme` 只收字符串/数字值（数字转字符串）；嵌套对象/数组值丢弃，多条坏值汇总一条 warning。

## 绑定语义（S17-B 起，本文先立约定）

- 一个项目同时只绑一个包（R0-1 单包互斥），绑定记录在 `<项目>/.deepboard/pack.json`。
- 换绑只动三件事：侧栏阶段显示 / 工具条新建入口 / AI playbook 注入——**画布卡片原地保留，
  永不删数据**（R0-4）。
- 未绑定 = 裸画布：阶段列表隐藏、工具条只留基础件（R0-6）。

## 完整示例

`.canvas-packs/em-lite/pack.json`：

```json
{
  "name": "EM 轻流程",
  "description": "填表即用的 EM 项目工作流（声明包样例）",
  "stages": [
    { "key": "inbox", "label": "收集箱", "description": "素材与想法先扔进来" },
    { "key": "ledger", "label": "账本", "description": "对照 .em 账本推进" }
  ],
  "elements": [
    { "kind": "em_project", "label": "EM 项目卡" },
    { "kind": "em_step", "label": "EM 步骤卡" }
  ],
  "capabilities": [
    { "name": "账本投影", "description": "EM 项目/步骤只读映射卡", "skill": "/em" }
  ],
  "playbook": { "skill": "em" }
}
```

放对目录后无需重启登记——`GET /deepboard-dev/api/packs?cwd=<项目>` 即回该包（画布「🧩 能力」
面板同源）。单测样例：`test/pack_manifest.test.js`。
