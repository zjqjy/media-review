# S10 dsh-studio 子流程拆分（MVP 里程碑）

### M1 插件骨架可装载
- **内容**：`plugin/dsh-studio` npm 包（package.json + cordis.patch.yml + host 纯 ESM）；host 注册 `GET /studio/api/info`；client 占位（ModuleLoader 入口，console/浮动标证明加载）；WSL `dsh web --patch` 装载验证
- **前置**：无
- **验证**：`dsh web` 起服后 `/studio/api/info` 返回版本 JSON，client 侧可见占位
- **优先级**：1

### M2 episode 底座
- **内容**：bootstrap（逐字稿 md → rows 解析 TS 移植 + fixtures 单测）；episode.json/canvas.json 读写（schema 校验、乐观 rev、中文错误清单）；`/studio/api/episode|annotations|canvas` 三路由
- **前置**：M1
- **验证**：vitest 绿（解析+校验+rev 冲突）；curl 起样例 episode 全绿
- **优先级**：2

### M3 画布 MVP（含自由连线）
- **内容**：client 换 Vite+React+React Flow；全屏接管+顶部「对话 \| 工作台」切换；Rxx 卡渲染+镜头组层堆叠骨架；阶段轨道（10 阶段、仅脚本点亮）；**端口拖拽连线**（edges，React Flow）；AI 元素节点创建/接线/落 canvas.json；camera/缩放/布局持久化
- **前置**：M2
- **验证**：样例 episode 画布可视可拖可连线可存，刷新后布局与连线保持
- **优先级**：3

### M4 点评丝滑闭环（含 AI 元素「处理」）
- **内容**：批注四件套 UI（评/换/删/亮，锚 Rxx+quote）；卡片「发 AI」与 AI 元素「处理」（多输入按连线顺序组装）+`session.prompt('queue')`；`studio_get_episode`/`studio_write_card` 工具注册；工具回写→乐观 rev→画布刷新→产出节点追加+连边；卡片 rev/stale 展示
- **前置**：M3
- **验证**：样例 episode 里人工点评→AI（真会话）回写→卡片原地更新；AI 元素多输入处理走通一轮
- **优先级**：4

### M5 真流线实测（用户在场）
- **内容**：真实一期逐字稿；Windows desktop 安装（`dsh plugin --profile desktop add`）；验收标准全条目过（零切换闭环）；坑账回写本文件
- **前置**：M4
- **验证**：.em/features/S10-dsh-studio/hvr.md 证据入档 → /em verify s10
- **优先级**：5

### M6 回写 v2（typed 产物 + 容器 + 目录组织，2026-11-28 拍板定稿）
- **内容**：实施 `.em/features/S10-dsh-studio/plan-v2.md` 全文——studio_write_artifact 工具（typed 产物/落位引擎/登记只追加）、项目目录树脚手架、媒体静态服务、容器（框选打包/解散/AI 作用域）、artifact 四形态预览渲染
- **前置**：M4/M5 各轮热修（已全部提交）
- **验证**：计划文内测试清单全绿；CDP 实测「AI 产物节点落位+连线+图片预览」；基线 102 零回归
- **优先级**：1（当前唯一在实施项）
