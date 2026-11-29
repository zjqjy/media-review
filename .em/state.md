# state.md — 项目当前状态（rec 默认只读这个）

> ⚡ ≤50 行单一恢复源；详细历史按需查 features/、decisions.md、problem-log.md

## Meta
- **项目**: media-review（自媒体 skill /media 门面 + feature/dsh-studio 分支：DSH 原生画布工作台插件）
- **类型**: general
- **当前步骤**: **S15 🔄 立项完成（画布粘贴+更新浮条：R3 已落盘，S15-A 开发中）** ∥ **S14 ✅✅ 全链闭环（npm.embedai.top 公网 200，0.2.1 已入源；待好友实测+em verify）** ∥ S11 ✅ S12 ✅ S13 ✅ 开发完成，用户真流线复验修 bug 轮（P19~P33 连修 15 项，已入库 f7248de/60f77e4/d5ded23/e976394）∥ S10-dsh-studio 🔄 收官段（contract v3 已入库，待合并 main）∥ S8 ✅ S9 ✅ S7 🔄 E 终审待用户 ∥ S6 🔄 E 真发待用户 ∥ S1~S5 ✅
- **更新时间**: 2026-11-29
- **会话**: sess-20261129-dsh-studio

## 下一步动作
1. **S15-A 剪贴板粘贴链路**：host upload 端点（raw body+x-filename→01_素材/剪贴板）+ client paste 分流（file→素材卡/text→便签）+ 单测 → `/em verify s15-a`；S15-B 更新自检浮条可并行
2. **S14 收官**：/em verify s14 → 归档；好友实测安装（docs/好友接入.md）；发新版直接 node scripts/release.mjs
3. **用户复验中**（P19~P33 修复待确认）：挂回落位/浮层头部布局/右键新建 AI 绑定/视频有声+seek/系统打开/容器与卡片缩放/删除撤销 Ctrl+Z/**连线端点重连可抓（P29 半径 24+hover 显形）**/**框选 Delete 可删产物与容器（P30，删容器=解散）**/**媒体产物右键挂回挂到 AI（P31）**/**镜头卡可删（P32 摘卡不动画稿）+卡头分节名降噪（P33）**/容器解散不复活/插件崩溃已修
4. **分发**：好友分享包已打好（桌面 dsh-studio-share.zip）；好友反馈后再定公共 npm
5. **/em verify s11 / s12 / s13** 各自验收 → 归档；S10 收官后合并 main 前同步 CLAUDE.md；S7 收尾（用户）→ /em verify s7；S6-E 首次真实发布（用户在场）→ /em verify s6

## 最近关键决策
- [2026-11-29] **S15 立项（画布粘贴+更新浮条）**：图片/文件粘贴→`01_素材/剪贴板/`（时间戳防重）素材卡，文字→便签卡；host upload 端点 raw body+x-filename（免 multipart），20MB 上限；更新自检浮条（registry latest vs info 版本，1h 缓存，只引导面板更新不静默改插件）
- [2026-11-29] **S14 立项（发布管线 R3 落盘）**：半开放私域（Verdaccio 匿名读，私域=URL 私发）/发布命令硬门禁+可疑逐条复核（硬命中=key/token/cookie/私钥拒发；可疑=本机路径/联系方式/内网 IP 列表确认）/npm.embedai.top Caddy 反代 443 自动 https/Docker 部署（DaoCloud 源惯例）/发布命令 Node 同栈+规则表 sensitive-rules.json 数据驱动
- [2026-11-29] **复验修复轮（P32/P33）**:镜头卡=逐字稿映射卡定性(摘卡不动画稿)→可删(🗑/右键/Delete 键,墓碑+Ctrl+Z 覆盖,复制仍不给);顺带修正 P30 真删集口径(只认显式选中,容器未选中成员解放保命);卡头分节名剥离时间区间+截断+tooltip,「未设计」占位瘦身
- [2026-11-29] **复验修复轮（P29~P31）**:P29 连线重连锚点 r10 在 52% 缩放屏显 ~5px 抓不住（CDP 探针实锤）→ reconnectRadius 24+hover 橙环显形+onConnect 同 pair 防重/P30 Delete 哑巴根因=xyflow 以 onBeforeDelete 返回值为准而 DELETABLE 漏 artifact/group → 产物可删+删容器=解散语义/P31 挂回菜单误绑批注口径 → 新 hangable 口径（媒体产物也能挂回/挂到 AI）
- [2026-11-29] **复验修复轮（P19~P28）**：P19 挂回软飞（容器相对坐标→绝对）/P20 浮层头部控制收左侧/P21 右键新建 AI 绑定（ref 漏写）/P22 file 端点补 HTTP Range（视频无声根因）/P23 容器+卡片缩放把手/P24 系统打开降级 explorer /select/P25 胶囊避让宿主按钮列/P26 删除撤销 Ctrl+Z+连线拖端点重连/P27 解散容器进墓碑防复活/P28 TDZ 崩溃（deps 引用后声明符号，M2 同型第二犯）
- [2026-11-29] **S12/S13 开发完成**：S12 N1 脏标记+现拉图卡/N2 studio_get_canvas+五份阶段资产包（删 stageMode 硬编码）/N3 键位重映射+死区修复；S13 T1 kind 硬推断纠正/T2 预览登记表围栏/T3 素材整理三层约定+organize/promote 端点+晋升制
- [2026-11-29] **S11 开发完成**：M1 阶段视图浮层+annotations 域（W3C 形状）/M2 谱系递进链（挂回双挂法+批注自动变本路要求）/M3 右键菜单注册表化（16 动作×8 类型+用技能处理）/M4 shoot 原生读 episode（draft 兼容层零残留）
- [2026-11-29] **P18 拆分定音：三步困难→简单**（S11/S12/S13），每步独立 verify
- [2026-11-28~29] **contract v3 四向交互三批落地**（C6~C9）；p2p 90s 竖屏成片全插件流程实做
- [2026-11-28] **R2 重验失败→交互重设计**（P17）；排查通道=CDP 9222 直抓 console
- [2026-11-28] **S10 立项+首环贯通**：DSH 原生插件形态定稿
- [2026-11-23] **S8 验收收录**：shotcraft 纯动画方向，落地载体 S10
- [2026-11-08] **S8/S9 实测定音**：S9 talkcraft 不收录，方向定 shotcraft
- [2026-11-08] S7 实锤合集：ego stdin vm await 无行号/Pages.spec 契约/gzh 原生粘贴+登录判据
- [2026-11-07~08] S6+S5 定音合集：publish 方案A（ego 直驾+SOP）/三区+读回

## 阻塞项 / 待办
- [ ] P1a 条目边界切字（未修，见 problem-log.md）
- [ ] **P19~P33 复验修复待用户确认**（15 项，249 测试绿，未 commit；problem-log.md 逐条有根因）
- [ ] S12/P23 等残留：镜头卡 origin 持久化/lastSource per-session 化/重跑 prompt 内存登记/storyboard 等四阶段无资产包（后置池）

## 详细资料指针
| 内容 | 文件 |
|------|------|
| 步骤全表 | `features/README.md` |
| 决策全集 | `decisions.md` |
| 问题追踪 | `problem-log.md`（P19~P28 本轮修复；P16/P17/P18 历史） |
| S11/S12/S13 合同 | `features/S{11,12,13}-*/plan.md`（status.json 含 milestone 进度） |
| S10 contract v3 | `features/S10-dsh-studio/plan-v3.md` |
| 崩溃/坐标探针脚本 | `%TEMP%/dsh-crash-probe.mjs`、`dsh-probe.mjs`（CDP 9222） |