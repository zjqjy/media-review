# plan.md — S11-stage-interaction（阶段感知交互层首期）

> 状态：**计划落盘（2026-11-29）**，重档讨论流全过（R0 四问 + 头脑风暴六难点 + 社区调研），待开工 M1。
> 缘起：P18 十项拆三步（困难核归 S11）；P17 四向交互不达线后的「阶段感知交互层」落地第一步。
> 设计证据：同目录 mockup 四图（方案 A/B/C 宿主对比、挂回方案 A 自动带批注实拍）。

## 需求理解（R0 记录）

- **R0-1 载体**：A 画布内浮层——点产物/镜头卡放大进入，Esc 回画布，加「半透明对照态」按住看画布（吸收侧栏方案 B 优点）；「复用 draft」收窄为代码逻辑层。
- **R0-2 存储**：C —— **draft 网页退役（DSH 插件不需要网页）**，批注数据走画布/episode 原生存储，`.review.json` 不再是主接口；逐字稿 md 本体保留纯净写回。用户加码：**之前那一套完全不要**——不做 draft 兼容旁车、不做导出翻译层，DSH 原生数据是唯一真源。
- **R0-3 递进链**：挂回菜单双挂法 = ①**旧 AI 结点**（原结点的复制，继承技能/指令/会话绑定续聊）②**新会话**（全新 AI，可带 agentPreset）；批注注入 = **A 自动带**（挂回那一刻批注清单自动变本路要求随线进 prompt）；链向右生长 AI1→v1→AI1′→v2 不打结（版本堆叠+一条线原则沿用 plan-v3 C9）。
- **R0-4 右键**：按元素类型全量 **14 项**（通用 4：系统打开+复制路径/锁定/颜色标签/折叠；产物 4：发给现有 AI/逐句批注入口/diff 对比+回滚/容器打包；便签 1 项含 2 动作：转 AI 指令/转本路要求；AI 3：重跑上一轮/查看输入全貌/切预设；边 1：编辑边注+删线；空白 1：新建便签/文本/AI）——后置池「系统打开」「预设上卡」转正。

## 边界（不做）

- 归 **S12**：AI 画布感知契约（图卡+注入时机）/ prompt 契约矩阵 / 鼠标键盘契约（P18-4 框选平移、P18-5 拖动死区）
- 归 **S13**：产物回挂 kind 修正（可提前热修）/ 音轨槽位
- plan-v3 后置池仍后置：派生虚线 / 自动接力 / undo / 节点搜索

## 方案（头脑风暴六难点定稿，社区调研背书）

1. **批注锚定**：episode 新增 `annotations` 域，采 [W3C Web Annotation Data Model](https://www.w3.org/TR/annotation-model/)（2017 W3C Rec）形状——`{target:{artifactId, selector:{start=句号, exact=句首hash, prefix, suffix}}, body:{type=删/换/评/亮, value, created, creator}}`；位置+引文双 selector 抗稿子编辑，锚不上走引文验证回落。乐观 rev 沿用 host 现有机制。
2. **diff/回滚**：host difflib 出结构化行级 diff（产物文件在盘上、Python 单测可覆盖），client 自渲染（不引第三方渲染组件）；**回滚 = 追加新版本副本**（append-only 谱系，不物理删）。JS 侧事实标准 jsdiff 仅作参考（[kpdecker/jsdiff](https://github.com/kpdecker/jsdiff)）。
3. **右键架构**：xyflow 官方范式 = 事件 prop（`onNodeContextMenu`/`onPaneContextMenu`/`onEdgeContextMenu`/`onSelectionContextMenu`）+ 页内自绘菜单（[Figma 示例](https://github.com/xyflow/xyflow/blob/main/examples/react/src/examples/Figma/index.tsx)同款）；C 批 context-menu.jsx 升级为**按元素类型注册表化**；新增 host 3 端点：open-path / copy-path / presets-list；定位用 [floating-ui](https://floating-ui.com/docs/react)。
4. **预设上卡**：agentPreset 仅**新会话可选**（挂到新 AI / 绑定选择器加预设下拉）；已绑会话档位只读展示（宿主无改档 RPC；节点工具通用形态参考 n8n per-node credentials / ComfyUI 节点内模型下拉）。
5. **逐字稿解析**：host 复用 draft_blocks.py（自定 Rxx 表格格式 + round-trip 逐字节保真是硬需求，标准解析器不认）；client 端 [Intl.Segmenter](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter)（sentence 粒度 Baseline 2024-04）只作自由文本兜底。
6. **shoot 出口**：零兼容层——素材回收/剪辑交接**原生改读 episode**（annotations/定稿域），draft 格式债清零。

## 里程碑拆分

### M1 阶段视图浮层 + 批注域（首实例 = 逐字稿）
- **开发内容**：① host `annotations` 域（schema+乐观 rev+CRUD 端点）② `script-blocks` 端点（复用 draft_blocks.py 出句块）③ 浮层组件（逐句列表+批注四件套+口播-画面-分镜三列对应+逐句进度）④ 半透明对照态 ⑤ 产物/镜头卡点击进入+右键「逐句批注」入口
- **前置**：无
- **验证**：MCP 实测——开浮层逐句批注 → 刷新持久 → 稿子编辑后批注锚定回落生效；既有测试全绿不回退

### M2 谱系线性递进链
- **开发内容**：① 右键挂回菜单（双挂法）② 副本 AI 结点（继承技能/指令/会话绑定，新会话可选 agentPreset）③ 批注清单自动组装为本路要求进 prompt（输入全貌浮层可检查）④ 布局链向右生长（输出列+版本堆叠+一条线原则）
- **前置**：M1（批注域）
- **验证**：MCP 实测——v1 批注 → 挂回 → 处理 → v2 落画布自动连线、批注已消化；全流程不跳会话不跳网页

### M3 右键菜单全量 14 项
- **开发内容**：① 注册表化菜单框架（按元素类型声明动作）② 14 项动作落地（含 diff 对比/回滚 UI、重跑上一轮、查看输入全貌、转 AI 指令/本路要求、颜色标签、锁定、折叠、容器打包、系统打开/复制路径、边注编辑、空白新建）③ host 3 端点 + agentPreset 下拉
- **前置**：M1/M2 已含挂回与批注入口项，本批补全量
- **验证**：MCP 按元素类型逐项走查；host 端点 unittest

### M4 shoot 原生读 episode
- **开发内容**：① 素材回收.py 数据源改读 episode annotations/定稿域（Rxx 匹配语义映射）② 剪辑交接.py 同步切换 ③ tests fixtures 更新 ④ media skill draft 子技能定位改写（CLAUDE.md 文本留 S10 收官批统一动）
- **前置**：M1（annotations 域定型）
- **验证**：`python -m unittest discover tests`；试炼项目跑通素材回收→剪辑交接

## 验收脚本（复验走查）

从 0 走：素材+便签 → AI 拆稿 → v1 → 浮层逐句批注（三列对应）→ Esc/半透明对照看画布 → 右键 v1 挂回原 AI（复制副本）→ 处理 → v2 落画布自动连线、批注已消化 → 右键 v2「与上一版对比」→ 回滚生成 v3 → M4：素材回收按 Rxx 识别呈现批注——**全程不跳网页**。

## 关联

- problem-log：P18 十项（2/3/7/9 本步消化）+ P17（contract 缘起）；plan-v3 后置池转正 2 项（系统打开/预设上卡）
- 账本：state.md「P18 拆分定音」三步（S11/S12/S13）；S12 前置调研（图感知契约）另行
