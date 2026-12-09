# S16-A Spike：DSH client 跨插件卡种注册机制结论

> 日期：2026-11-30 · 分支：feature/canvas-core · 交付物配套：`plugin/dsh-studio/client/src/node-registry.js`（卡种注册表接缝）
> 目的：为二~三期把 EM/媒体拆成独立能力包插件探路——回答「外部插件如何向核心画布贡献新卡种」。

## 1. 已核实的 DSH client 插件机制

依据（DSH 本体随附文档，本次逐条核对原文）：

- `D:\ZouJinQiang\App\deepseekh\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-agent-preset\skills\dsh-doc\references\ui-plugin.md`
- 同目录 `references/practices.md`

### 1.1 client 插件的加载形态

- 每个插件在浏览器侧的**共享模块表**注册一个 **lazy factory，id = 包名**；React 本身也从模块表取，插件不重复装 React、不引 CDN/UMD（ui-plugin.md「Client module」节）。
- 编译产物用部署方的 Client build 工具产出该格式；**非基线运行时依赖声明在 `dsh.client.external`**（同节）。
- dsh-studio 现状与此一致：client 构建为单 bundle（`dist/client.js`）注册进模块表，无额外运行时依赖。

### 1.2 UI 贡献走 slots（生命周期归 owner）

- 官方原话（practices.md UI 节）：`ctx.slots.inject(ownerKey, () => ctx.slots.register(...))`——回调里的注册在 **owner 声明塌缩时随之销毁、恢复时重装**。
- ui-plugin.md 同样要求：slot 的 props 与选项，能跑 `cordis_inspect_query`（`Slots.listSubTree`）就运行时查，否则读 owner 包 README/源码。

### 1.3 官方同款先例（本次要复刻的模式）

practices.md UI 节明文：

> Add a Chat row by registering an event definition with `ctx.uiConversation.events.register()` and its view in the `conversation.chat.node` slot under the definition's `kind`, which is the renderer key; the Conversation layer owns paging, Turn and Step placement, and incremental assembly.

即：**Conversation 层管摆放（paging/Turn/Step/增量装配），插件按 `kind` 贡献类型化渲染器**。这正是「核心画布暴露卡种槽位、能力包插件注册卡种工厂」要复刻的结构——注册表 + 按类型 key 的槽位贡献。

## 2. Spike 结论：二~三期拆包方式

1. **核心画布（dsh-studio）暴露自定义卡种槽位 + 注册 API**，复刻 `uiConversation.events.register()` 模式：核心定义「卡种注册表」服务（register(卡种 key, { 数据映射 def, 组件工厂 })），画布渲染层按 key 取组件；与 Conversation 的差异只在「摆放」由画布落位引擎管，同样归核心。
2. **EM/媒体能力包插件用 `ctx.slots.inject` 贡献卡种工厂**：owner 塌缩（插件停用/卸载）时卡种注册随之销毁，恢复时重装——卡种生命周期与插件生命周期绑定，不留死卡种。
3. **host 侧无需新机制**：各包（EM/媒体）本就是独立插件、自带 webServer 端点（`/em/*` 等已在各自包内），client 拆包只影响浏览器侧贡献通道，host 数据面零改动。

## 3. 未验证项（如实记录）

以下两点本次 spike **未**运行时验证，二~三期开工前需补：

1. **自定义 slot 的 props 契约**、以及**第三方插件能否自持 slot key**（不靠核心逐个预声明）：文档要求以 `cordis_inspect_list` / `cordis_inspect_query`（`Service`、`Event`、`Slots.listSubTree`）运行时确认，当前会话无此工具，只能留待插件开发会话验证。
2. **多插件 client bundle 的加载顺序**对卡种注册时序的影响：能力包后于核心画布激活时，注册 API 必须容忍「核心先在、卡种后到」（lazy factory 到位再补渲染）；是否天然如此需实测。

## 4. 对一期的意义

- **一期不拆插件**：EM 适配器 = dsh-studio 核心插件内部模块（S16-B），不引入跨插件注册通道。
- 一期已交付的 `node-registry.js`（`NODE_TYPE_DEFS` / `NODE_TYPE_BY_KIND`：每卡种一条 `{ kinds, toFlow, toDoc }` 数据 def）**接口形态与未来 slots 注册同构**——def 即卡种工厂的数据半边，组件表 `NODE_COMPONENTS` 即渲染半边。
- 届时迁移 = **搬家非重构**：把 def 从静态表挪进「核心暴露的注册 API」的注册调用里，EM 包插件换成 slots.inject 贡献；graph.js 查表点（`NODE_TYPE_BY_KIND.get(kind)` / `NODE_TYPE_DEFS[type]`）不用再动。
