# dsh-deepboard

DSH 原生插件：常驻无限画布工作台——人在画布上批注与定稿，改动提示发回当前会话，零窗口切换。episode 状态与画布布局落在会话工作区 `<cwd>/.studio/`（`episode.json` 内容状态 + `canvas.json` 布局），HTTP 走 DSH web server 的 `/studio/api` 前缀，不另起进程。

## 安装

已发布到 npm 官方源（`dsh-deepboard`），不需要自定义安装源。

- 插件面板：**插件 → 添加插件 → 输入 `dsh-deepboard` → 安装 → 重启 DSH**
- 命令行：`dsh plugin --profile desktop add dsh-deepboard`
- 国内网络：npmmirror 会自动同步，安装源保持默认镜像即可
- 开发期：`dsh web --patch <本目录绝对路径>` 热路装载，改完重启 web 即可
- 工作区未初始化时，先在会话里让助手跑 studio 初始化（等价于 `GET /studio/api/bootstrap?md=<逐字稿相对路径>`）

## 更新

canvas 会自动检查 npm 上的最新版本（1 小时缓存），有新版本时右上角浮出提示；更新动作在**插件面板**里确认，插件不会静默改自己。

## 里程碑

- M1 已完成：插件骨架可装载（host 纯 ESM + client 占位标），`GET /studio/api/info` 返回版本 JSON
- M2 已完成：episode 底座——逐字稿 md 解析、bootstrap 初始化、episode/canvas 读写与乐观 rev，路由 `GET episode|bootstrap`、`PUT annotations|canvas`
- M3 已完成：画布 MVP——React Flow 全屏接管、「对话 | 工作台」切换、Rxx 镜头组卡、阶段轨道、端口拖拽连线、AI/成品段节点、camera/布局持久化
- M4 已完成：点评丝滑闭环——批注四件套（评/换/删/亮，选区浮条）、卡片「发给 AI」、AI 元素多输入「处理」（按连线顺序组装 prompt 直通 `session.prompt('queue')`）、`studio_get_episode`/`studio_write_card` 工具注册（AI 只读状态/回写脚本卡）、卡片 rev 与批注计数 chips、409 版本冲突提示
- M5 待办：真实一期逐字稿 + Windows desktop 安装实测（零切换闭环验收）
- S11/M1 已完成：阶段视图浮层 + 批注域——annotations 迁移 W3C Web Annotation 形状（`target:{artifactId,selector:{start,exact,prefix,suffix}}` + `body:{type:删/换/评/亮,value,created,creator}`，旧扁平批注读取时原位迁移），CRUD 路由 `GET|POST|DELETE /studio/api/annotations`（乐观 rev 409）、句块只读端点 `GET /studio/api/script-blocks`（本期逐字稿 / 指定 text-transcript 产物两种来源，分镜列=脚本卡 design 或 md 第四列），client 新增 `stage-view.jsx` 阶段视图浮层（逐句四件套、口播-画面-分镜三列网格、逐句进度、Esc 关闭、半透明对照=按钮锁定+按住 Alt），镜头卡与 text/transcript 产物卡右键「逐句批注」入口（点卡预览行为不变）
- S11/M2 已完成：谱系线性递进链——镜头卡与 text/transcript 产物卡右键「挂回」双挂法：挂回原 AI（复制副本，按 origin.nodeId→画布连线→`GET /studio/api/last-source` 三级回查来源 AI，继承技能/指令/会话绑定同一会话续聊，原 AI 已删置灰给提示）与挂到新 AI（全新结点无会话绑定，自动弹绑定面板走新会话流程，Agent 预设下拉随面板）；副本 AI 落本产物右侧一列（输出列向右生长，AI1→v1→AI1′→v2 不打结）并自动连线 产物→副本AI 作输入路，卡头带「复制自 aiN」副本徽章；发起处理时产物上的未决批注按句号自动组装「批注×N：S1✨钩子保留；S3💬…」进该输入路本路要求（手写边注优先，输入全貌浮层可检查可改、编辑不回写批注本身）
