# dsh-studio

DSH 原生插件：自媒体一条视频的常驻无限画布工作台——人在画布上批注与定稿，改动提示发回当前会话，零窗口切换。episode 状态与画布布局落在会话工作区 `<cwd>/.studio/`（`episode.json` 内容状态 + `canvas.json` 布局），HTTP 走 DSH web server 的 `/studio/api` 前缀，不另起进程。

## 安装

- 正式：`dsh plugin --profile desktop add dsh-studio`
- 开发期：`dsh web --patch <本目录绝对路径>` 热路装载，改完重启 web 即可
- 工作区未初始化时，先在会话里让助手跑 studio 初始化（等价于 `GET /studio/api/bootstrap?md=<逐字稿相对路径>`）

## 里程碑

- M1 已完成：插件骨架可装载（host 纯 ESM + client 占位标），`GET /studio/api/info` 返回版本 JSON
- M2 已完成：episode 底座——逐字稿 md 解析、bootstrap 初始化、episode/canvas 读写与乐观 rev，路由 `GET episode|bootstrap`、`PUT annotations|canvas`
- M3 进行中：画布 MVP（React Flow 全屏接管、Rxx 卡、阶段轨道）
