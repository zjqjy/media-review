
## [2026-11-05] 会话: S1 用户试用反馈四连修复 + R4 复验通过
- 产出: P2 闭环（打开净化/拖拽手柄化/版本快照+diff+回滚/hover 批注卡片），65 单测过，ego R4 全过
- 下一步: 真实一期试用 → AI 直改接缝

## [2026-11-05] 会话: P3 点点点乱序二次修复（拖拽通道整体拆除）
- 产出: 块内禁拖+drop处理器删除+只留↑↓，ego R5 四断言全过；P2 修复不彻底的教训：修「误操作类」bug 要关死整条通道，不是堵单个入口
- 下一步: 用户继续逐字稿_v1.md 审稿轮

## [2026-11-05] 会话: S2 shoot-pipeline 重档 5 阶段讨论完，方案落盘
- 产出: features/S2-shoot-pipeline/{plan,split,requirements}.md+README+status.json；四子系统（呈现批注/素材关联/剪辑编排/agent协议）拆 S2-A~E
- 关键决策: 用户点名不要 workbench（素材关联自立新子技能 shoot）；素材归位混合模式（命名约定优先+AI兜底+人工确认）；quote 锚定复用 S1 回落；单旁车 shoot.json 分节+agent 回写限状态字段；③只做编排不造剪机
- 下一步: S2-A 开发 → /em verify s2

## [2026-11-05] 会话: P4 工具条压字二次返工（竖排装订沟）
- 产出: 竖排 left:100% 锁进沟内+🗑确认，几何断言改在显示态量；教训=E2E 布局断言必须强制显示后量
- 下一步: 用户恢复顺序后继续审稿

## [2026-11-05] 会话: P5 真凶=refreshBlockEl 补位逻辑把下一块甩到文档末尾
- 产出: replaceWith 一行修；R7 按真实用户流全过；盘上数据复核无损；教训=显示层与数据层分开断言、用户流要含失焦重绘
- 下一步: 用户刷新继续审稿（稿子数据无损，刷新即恢复正确顺序）

## [2026-11-05] 会话: S2 shoot-pipeline 开发完成（多 agent 并行）+ P1a 闭环 + E2E 关账
- 产出: 五子流程全交付（draft 呈现批注/定稿锁/清单导出 + shoot 子技能 + AGENT_PROTOCOL.md/shoot_validate）；289 单测绿；ego 全链路 E2E 判定可用（沙箱=用户 20261101_ego 期素材只读复制）；跨 agent 回写实测通过（外部 agent 仅凭协议卡领 t01 card→产卡→白名单回写→自检 0）
- E2E 揪出修复: 面板挂接 match 不升 manual / 呈现批注 id 删后可复用 / 缺拍口径混入 AI 批注；集成修补: shoot_io 类型守卫（E 侧 fuzz 发现）/ emit 覆盖分支漏发校验器 / 校验器 --root 统一项目根锚点
- 顺带闭环: P1a 条目切字（srt_cut VAD 焊回+三处接线，阈值待真实素材标定）；新增 P6（cut/scripts/select.py 遮蔽标准库地雷）
- 教训: 并行 agent 上限 2；任务书要文件域互斥+schema 冻结；「已覆盖」分支也要走资源发射（首写分支独有逻辑是经典漏洞）
- 下一步: 真实一期试用新链路；P1a 阈值标定

## [2026-11-05] 会话: P7 僵尸服务吞保存闭环（Windows 双绑定）+ 用户真实试用首战
- 现象链: 8791 孤儿页签「点添加没反应」→ 8765 双进程监听 → 保存显示成功但历史 0
- 根因: allow_reuse_address=1 在 Windows 允许双绑定同端口，爬位+1 永不触发，旧代码僵尸进程吃掉保存
- 修复: DraftServer/ShootServer 关 reuse（爬位实测 8877→8878）+ 历史空态文案 + tests/test_server_port_climb.py；292 全绿；装位同步
- 下一步: 用户重启 draft 服务后继续逐字稿审稿；从下一次改字保存起历史开始积累

## [2026-11-05] 会话: P8 手动添加素材闭环（用户真实项目试用 shoot 面板）
- 反馈: 素材面板空态只指 CLI——素材不按 R 命名约定时人被流程卡死
- 修复: /api/footage/add（登记+挂接+幂等+根外拒收）+ /api/browse + 面板「＋添加素材」浏览弹层；素材回收降级为批量提效路径；SKILL 同步；294 全绿；装位同步
- 教训: 提效路径和兜底路径都要一等公民——用户素材永远不按你的约定来

## [2026-11-05] 会话: P9 剪辑批注可再编辑 + 任务区工具挂靠（用户真实项目试用）
- 反馈: ✂️批注确定后想再改无入口（黄条是死区）；任务看不出归哪个工具做
- 修复: 黄条点击即编辑（与按钮同入口）+ 任务行 🔧 工具徽标（cards/vibe-motion/aigen/人工）+ 任务区常驻图例（05_剪辑交接→cut→post）；294 绿；装位同步
- 教训: 展示态本身也要是编辑入口，死区=功能不存在

## [2026-11-05] 会话: P10 旧进程 unknown endpoint 闭环（API 版本握手）
- 反馈: 「＋添加素材」弹层报 unknown endpoint——页面新（静态现读盘）进程旧（路由启动时冻结）
- 修复: 服务端 API_VERSION=2 随 /api/project 下发 + 前端 MIN_API_VERSION 比对（旧进程状态栏+toast 明示重启）+ api() 把 unknown endpoint 翻译成人话；294 绿；装位同步
- 教训: 能力握手一开始就要设计——「页面新进程旧」已砸三次（P7/孤儿页签/本案）

## [2026-11-05] 会话: P11 工作区素材池（用户真实项目试用反馈）
- 反馈: 点批注右列被过滤得只剩已挂素材，工作区其余全被藏住——误以为不能重复挂
- 事实: 多对多本就支持（f08 同挂 R01/R08）；坏在 UX 把素材池藏起来了
- 修复: 点批注默认仍显全部素材（已挂所选的高亮描边+chip 加粗），筛选器三档（全部/已挂所选/未挂，带计数）+ 空态指引切回全部；294 绿；装位同步
- 教训: 过滤器不该牺牲全局视野——「看局部」应是主动选择不是默认惩罚

## [2026-11-05] 会话: P12 素材预览（用户真实项目试用反馈）
- 交付: GET /media（Range/206 分块流式，3G 大文件不爆内存，路径限项目根内）+ 面板预览弹层（▶预览/点文件名，video/img 直连，←/→ 或按钮在当前筛选内连续看，Esc 关）；API_VERSION→3；测试 +1 类（200/206/尾切片/416/400/404），295 绿；装位同步+服务换血重启（8790 v3 实测 R04 画面A 79.5MB Range 正常）
- 注: 预览列表口径=当前筛选（配合 P11 工作区池，挑素材连续看）

## [2026-11-06] 会话: 剪映粗拼草稿直出（shoot 链路终点，用户需求）
- 需求: 选用满意后直接做成剪映草稿方便精细剪辑
- 交付: shoot/scripts/剪映草稿.py（build_plan 编排纯函数：批注数值序/跨批注共用只落首条/孤儿追加尾部/缺盘跳过告警；generate 复用 jy_draft 家底[resolve_draft_root/防覆盖盖戳/root_meta 登记Registers/fps 收敛]，懒加载+select 地雷防护）+ /api/jy_draft（API_VERSION→4）+ 面板「🎬生成剪映草稿」按钮；Rxx 2 秒导航标签每段开头；被改过的同名稿自动落 v2 绝不覆盖
- 分工写死: cut/jy_draft=转录剪切稿 AI 粗剪；shoot/剪映草稿=选用素材表人挑粗拼；editNotes 是参考不自动截段
- 测试: +10（编排纯函数/dry-run 零写盘/错误路径/真 mp4 全链路[imageio_ffmpeg 造彩条→临时草稿根→登记断言]）305 绿；装位同步；8790 换血 v4，真实项目 dry-run 编排 7 段正常

## [2026-11-07] 会话: 用户 /em result 报 shoot 链路试用反馈五连（P13 开放）
- 反馈: ①交付全量——Rxx 全部剪辑要求一锅端，只剪部分得在对话里口头强调 ②拍摄任务分 AI 制作/本人拍摄，应支持并行 ③素材回收 AI 自动扫描挂接费时，要求去掉、面板手动挂优先 ④剪辑成果不自动挂回工作台 ⑤缺「工作台→AI 对话→回到工作台」闭环
- 动作: 记录 problem-log P13（开放）；候选升 S3 特性，/em new 澄清后定方案
- 下一步: /em new 开 S3 交付/回收闭环

## [2026-11-07] 会话: S3 cover-skill（封面子技能）方案落盘
- 产出: features/S3-cover-skill/{plan.md,README.md,status.json}；五子步骤 S3-A~E（上游基线/脚本换血/SKILL+路由/单测/验收退役）
- 关键决策: 方案 A 原地改造取上游 GitHub 最新基线（选帧 know-how 保真+LICENSE 保留）；分析双模式同一把 ARK key（agent 默认零成本/api=doubao 视觉回退，跑不动明说不静默）；生图 Seedream+参考帧；ZenMux/credential-ui 整层退役；精简移植+旧 skill 验证后删 ~/.agents/skills/oil-cover；cover 占 S3，P13 立项编 S4
- 下一步: S3-A 开发 → /em verify s3-a

## [2026-11-07] 会话: S4 delivery-loop 澄清定稿+中档落盘，开工（与 S3-cover 并行会话同日）
- 编号: 原拟 S3，让位并行会话的 cover-skill（上方 journal 在案），P13 立项改 S4
- 澄清: 逐个 Rxx 剪是常态全剪是例外；用户否决面板直达渲染（执行者必须是对话 AI）；成果=粗拼小样 mp4 批注上直接预览
- 产出: features/S4-delivery-loop/plan.md；拆 S4-A~E（A schema v2+校验器 / B 粗拼小样核 / C 面板闭环 / D 剧本协议+--only / E 回归装位）
- 关键决策: 桥=shoot.json 新增 cutQueue（面板专属写）/deliverables（agent 只许追加）两节；小样含跨批注共用素材（预览要看全）；素材回收 AI 兜底从剧本删除
- 下一步: S4-A 开发

## [2026-11-07] 会话: S4 delivery-loop 开发完成（当日立项当日交付，356 绿）
- 交付: schema v2（cutQueue/deliverables，读端兼容 v1，双校验器对拍）+ 粗拼小样.py 渲染核（720p 快渲/无音轨补静音/图片展帧/挂回+消化队列/sha 拒写）+ /api/cut_queue（API_VERSION→5）+ 面板闭环（✂️剪这个/待剪栏+复制指令/▶小样预览复用 P12 弹层/任务分组/到位率提示）+ SKILL 去 AI 兜底+剪待剪剧本+挂成果规则 + AGENT_PROTOCOL v2（deliverables 追加白名单/cutQueue 只读）+ 剪映草稿 --only
- 真项目 dry-run 揪出潜伏 bug: 剪映草稿 generate 不传 state 时 find_sidecar 元组未解包（服务端恒传 state 掩盖）；+51 测试全过；装位同步
- 编号事故: 立项时与并行会话（S3-cover-skill）撞号，让位改 S4——journal 先说话再动盘的教训
- 下一步: 用户面板点「✂️剪这个」+ 对话跑 --queue 真渲一个小样验收；8790 旧进程（v4）需重启换血 v5

## [2026-11-07] 会话: S3 cover-skill 开发交付（A~E 全子步骤，与 S4 同日双交付）
- 交付: skill/media/cover/（SKILL.md agent SOP+api 回退+红线；generate_cover.py Ark 化——双模式分析/--prompt-file/--prescan/候选链降级/错误人话/`.cover` 工作目录；上游 tarball 最新基线含 gemini-3.8 时代 prompt 演进+references 更新）+ media 门面路由（cover 行+触发词）+ tests/test_cover_skill.py 20 测，全仓 376 绿；装位同步 diff 一致
- E2E（真实一期 R04_分屏并行_v2）: prescan 8 帧零 API → agent 读 cover-rules 挑 candidate_02 写 prompt → Seedream 5-0-flash-260915 三画幅直出 → 3x4/4x3 返工一次（CSS 数值被 Seedream 当文字渲染，旧图成套归档 v1-css-leak/）→ 全验收；产物 %TEMP%\cover_e2e
- E2E 揪出三坑并闭环: ①Seedream 数值串泄漏——prompt/backfill 全面去 CSS 值 ②本机无 ffprobe——ffmpeg stderr Duration 行兜底 ③ffmpeg 不在 PATH——imageio_ffmpeg 二进制回落；旧 ~/.agents/skills/oil-cover 保留不删（用户改判：留着不影响）
- 教训: 上游 prompt 骨架是给 gpt-image 系调的，换生图模型必须真渲验收再定稿；移植技能的第一性是"切成宿主能跑的"，本机依赖探测要进门就做
- 下一步: 用户看 E2E 封面验收；真实项目直接 /media cover

## [2026-11-07] 会话: 用户 /em result 判 S4 失败 → 工作台 R0 重定义（P14+P15）
- 判定: S4 管道闭环跑通（排队→对话→挂回→预览），但执行语义错位——「剪这个」产出=选用素材硬拼预览，用户要的是真剪（P14）；更深一层：工作台定位错位，该是「人机交替制作枢纽」不是素材面板+执行按钮（P15）
- 用户给的流程模型: 素材三类型（口播声音/无声画面/录屏含口播）×不同流线（口播先 cut 粗剪→剪映人工精简→人工导入工作台→AI 按要求组合剪辑→挂回；录屏线→AI 画面优化→挂回）；AI+人交替，交互全靠工作台；素材可组合剪辑、会越积越乱要整理
- 决定: S4 转返工，进 R0 澄清（一次一问）；cutQueue/deliverables 桥+挂回协议+预览弹层保留复用
- 下一步: R0 第一问——口播是不是成片主轴（画面配口播 vs 平等组合）

## [2026-11-07] 会话: S4 返工 R0 六问定音，工作台 2.0 plan v2 落盘
- 六问结论（decisions.md D3）: ①口播主轴 ②逐条 Rxx 主轴段 ③AI 产出成品段 mp4 干到能用 ④人出主轴 AI 只加工+cut 工具挂载进面板 ⑤AI 加工=视觉强化+插卡标注+段标准件（不碰删废节奏）⑥工具挂靠扩展到剪辑线（粗剪→cut/强化合成→加工核/插卡标准件→cards）
- 关键设计: 加工单（AI 出 JSON 决策）→加工核（确定性渲染）——判断在对话执行在脚本，可复跑可改单重渲；shoot.json v3 增 footage mtype/stage/role 纯增量
- 落盘: features/S4-delivery-loop/plan.md v2（W1 schema → W2 面板组织∥W3 cut 挂载 → W4 加工单+加工核 → W5 剧本协议 → W6 回归试用）
- 下一步: W1 开工

## [2026-11-07] 会话: S4 工作台 2.0 开发完成（W1~W6 当日交付，400 绿）
- 交付: schema v3（footage 三维 mtype/stage/role+deliverables kind=segment，读端兼容 1/2/3 双校验器对拍）+ 面板组织（类型/阶段徽标点改[猜虚线/标实线]、类型×阶段筛选 chips、成果区横排、剪这个=AI 加工语义、🔧剪辑线工具挂靠图例、🎥粗剪指令生成）+ 加工核 剪辑加工.py（加工单 JSON 契约：spine/visual 铺画面/effects zoom+speed/cards 插卡/standard 标准件；判断在对话执行在脚本，分阶段 ffmpeg 管线可复跑；drawtext 盘符冒号转义坑；挂回 kind=segment+消化队列）+ shoot SKILL 重写三剧本（A 回收/B 加工/C 粗剪挂载）+ AGENT_PROTOCOL v3 增补 + media 门面路由
- 踩坑: filtergraph 路径盘符冒号必须转义（C\:/）否则 drawtext 引号配对全乱；apply_standard 漏传 ws；mount kind/note 参数化（粗拼小样与加工核共用）
- 收尾: 400 绿×2、装位同步 14 文件、8790 换血 v6（probe guessed 真项目验证：04_成片→screen/final/spine ✓）、加工单真项目 dry-run 通过；用户已挪动素材（R04_画面A 缺失正确标 ⚠，新 R04_口播.m4a 印证流线 A）
- 下一步: 用户走真实流线验收（粗剪→精简导入→剪这个加工→成果区验收）

## [2026-11-07] 会话: 剪辑批注附图（工作台 2.0 追加，用户点名）
- 需求: 剪辑要求配截图——「这里还是有品牌标」这种问题，文字说不清位置，贴图 AI 才看得懂
- 交付: schema editNotes[].imgs（可选字符串数组，双校验器+附图实况警告）+ /api/note_img（base64 上传存 07_批注图/，png/jpg/webp ≤10MB，API_VERSION→7）+ 面板（批注输入框截图 Ctrl+V 直贴/📎选文件/缩略图✕立即移除/点图看大图，只刷单卡不打断输入）+ SKILL 剧本 B「先逐张看图再出加工单」（错位→zoom 避开/瑕疵→卡遮盖/多余→speed 跳过）
- 踩坑: urllib 对 /media 图片字节流 json.loads 炸（测试按原始字节验 PNG magic）
- 追加（同日用户点名「从剪贴板贴图」）: 全局兜底粘贴（批注编辑开着，焦点在哪都贴得上；没开给指路 toast）+ 预览播放器「📸截此帧」（canvas 抓当前帧→PNG→立即落盘为该素材批注附图，视频专用、成果/附图预览不显示）——uploadNoteImg 加 autosave 参数（贴字流不自动存、截帧即存）
- 收尾: 408 绿、装位同步、8790 换血 v7
- 下一步: 用户流线验收（现在可以截图框问题贴进批注）

## [2026-11-07] 会话: R01 真实加工第一单（剪指令闭环首战）+ 附图丢失修复 + crop/delogo 刀法
- 用户贴剪指令（R01 在队）→ 剧本 B 全流程：读旁车→抽帧定位→出加工单→dry-run→真渲→挂回 d03（kind=segment）→抽帧验货
- 加工核新增两把刀（用户真实需求驱动）：crop（裁品牌壳：浏览器标签栏/地址栏 110px + 任务栏 82px）+ delogo（区域去标：bili-review Agent 悬浮标 x700 y1000 w530 h140，时间窗 0~19.5s，抽 2/6/10/14/17/19/20s 帧实测定位；悬浮标会小幅移动，框盖活动区）；base/final 改 scale=-2:720 等比（裁壳后宽高比自己说了算，不再 cover 裁切变形）
- 修附图丢失 bug：只贴图不改文字时 change 条件判「文字没变」跳过保存→附图没落盘；修为文字或附图有变都存；用户丢的图从 07_批注图/ 孤儿文件挂回 f47
- 踩坑: ①终端 curl 发中文变 GBK 砸服务端 UTF-8 解析（HTTP 400）——改 python urllib 发 ②后台任务养的服务会静默死——PowerShell Start-Process 分离启动是本机正解 ③测试星号解包进 / 运算符是语法错
- 收尾: 410 绿（含 crop/delogo 校验+渲染测试）；装位同步；剪指令文案修正（--queue 从未实现，剧本本就是逐条 --ann/--plan）
- 下一步: 用户面板成果区 ▶看 R01 成品段验收；R02 起逐条复制工单

## [2026-11-07] 会话: R01 返工 v2——用户三条反馈修正（改单重渲闭环首秀）
- 反馈: ①章节卡「① 冷开场」是我自作主张塞的——用户没要，去掉 ②「B站没完全去掉」——品牌标指的是页面上的 bilibili 大 logo，不只是 Agent 悬浮标 ③成品要更改怎么办→答：改加工单重渲，同名覆盖+deliverables 追加，面板永远最新
- 返工: 抽 4/5/8/9/10s 左上区域帧定位 logo（原生 x125 y205 175×95，首页场景 4~7.5s 在屏，8s 随页面滚动消失）→ 加工单 v2 去卡+logo delogo 4~7.5s → 重渲 d04（d03 成历史）→ 5s 帧验货 logo 已抹平
- 教训: 加工单铁律「只写用户点名的项」这次自己破了——AI 好心加的导航卡在用户眼里是脏东西；skill 里的规矩要用到自己头上才长记性
- 下一步: 用户验收 v2；若要「整段无 B 站元素」需另议（页面内容是演示主体，delogo 撒不动）

## [2026-11-07] 会话: 服务静默死之谜破案 + 双面板 pythonw 重启
- 谜底（用户点破）: v5/v6/v7 服务「静默死」= 用户电脑关机了，不是进程玄学
- 处置: 8790 剪辑工作台 + 8765 draft 双面板改 pythonw（无控制台进程）重启，双 HTTP 200；draft 曾误起（用户要的是剪辑工作台不是审稿台）
- 遗留: 关机后服务不自启——如需开机自启（计划任务/启动项一键脚本）用户点名再做
- 下一步: 用户继续 R02 起的逐条加工

## [2026-11-07] 会话: S5 三区工作台+草稿读回交付（R0 四问 → 一口气全链路）
- 起点（用户验收 S4 实景暴露）: 成果区只有 ▶看 没有采纳；🎬剪映草稿只吃选用素材表对成品段无感；成果按批注折叠历史被顶掉（4 条只显 1 卡）
- R0 定音: 选 R 后三组（素材/暂存/成果）｜认可可退回｜读回=掐段重组「拼回到一起按RX，识别点不要让我删除了」｜草稿纯成果区
- 交付: schema v4（deliverables[].zone staged/approved，双校验器对拍，agent 追加禁带 zone）；面板三区视图+认可/退回/✓进成果区+成果条只显认可+📖读回草稿；build_plan 纯成果区换血（S2 粗拼语义退役）；读回草稿.py（parse_draft/map 三级映射/plan/真渲 mount，识别点=源路径，Rxx 标签降级纯导航）；服务端 3 路由 API_VERSION→8
- 技术实锤: ffmpeg 抽段 -t 放输出侧（输入侧不生效产物=全长）；读回 mount 的 md 路径必须真解（Path('')='.'读盘炸）；probe 失败判未动防版本噪音
- 测试: +30（test_three_zone.py 21 含真渲读回 E2E + schema v4 对拍/口径翻新）全仓 435 绿×4 连跑（Windows 临时目录清理竞态→清理重试加固）
- 状态: 装位同步待做；8790 是 v7 旧进程待重启换血

## [2026-11-07] 会话: S6 publish 子技能立项（R0 四问 → 方案A 定音）
- R0 定音: 发前一次确认标题简介（agent 按各平台字数出三份草稿，可逐平台改）｜ego 持久 profile 登录态（失效人工扫码，主号与 benchmark B站小号隔离）｜素材=对话附件+指定路径都收不猜文件（视频=剪映导出整片，封面=cover 三画幅按平台选）｜验证=dry-run 停「发布」按钮前截图（用户仅一期真视频，不烧测试内容，首跑真发在场盯）
- 默认口径: 确认单含 B站分区+标签/话题；三平台顺序发+随机间隔不同时发；不做数据回收/定时排期/多账号矩阵；人机验证 handOff 交人（模拟人类≠反风控攻击）；素材不加工
- 调研: social-auto-upload 13.7k★（Playwright 模拟人工，抖音/小红书/B站/快手/视频号全覆盖）+ auto-publish（Chrome 扩展填表+人工确认，同理念）+ omnipost——共同死穴 CSS 选择器腐烂（页面改版即坏等上游修），只抄知识不抄运行时
- 定音: 方案A agent 直驾 ego-browser + SOP 教材化（现场 snapshot 认路抗改版；setInputFiles 传视频/handOff 扫码/screenshot 存证）；方案B/C 因 cookie 两套皮+黑盒直发否决
- 拆分: S6-A 知识提取+platforms.json → S6-B 子技能骨架（SKILL.md+确认单脚本+门面路由+单测）→ S6-C 小红书 dry-run（试点）→ S6-D B站+抖音 dry-run → S6-E 首次真发 E2E
- 竞态提醒: 落盘时撞 S5 会话同刻更新 state.md/总表（编辑报 modified since read），重读后合入未覆盖——多会话纪律第三次生效

## [2026-11-07] 会话续: S5-H 看板版三区定音（用户挑方案 H）+ 暂存卡提要求
- 布局三轮定音: v1 三组竖排被否 → mockup 三方案（A横带/B下双栏/C轨道）全不满意 → v2 按流转规则画 D时间线/F横带改良/H看板 → 用户拍板 H（三竖列瘦行卡列内滚动）
- 流转规则立住（用户确认口径）: 素材区─✂️▶暂存区(版本堆)─✓认可─▶成果区(一R一定稿)─🎬▶剪映；回程 ↩退回 + 📖读回
- 新能力: 暂存卡 ✂️提要求（deliverables[].req 可选字段+存时自动排 cutQueue，剪指令自动带上逐条 req）；三区增删（素材区＋挂素材/✕移出本R；暂存/成果＋登记成果 kind=asset zone 可指定/✕移除删登记不删盘）
- schema: v4 增 req 可选字符串；agent 追加 zone/req 都拒（用户验收权+用户指令权）；API_VERSION→9
- 测试 450 绿（+15：req/remove/register 纯函数+路由+校验器对拍）；装位同步+8790 v9 换血实测

## [2026-11-07] 会话续2: 读回真项目 E2E 打通——剪映6+加密草稿解密落地
- 用户真实点击读回炸出三层真问题，逐一实锤修复：
  1) 剪映 6+/11.x 把 draft_content.json 存成密文——移植 aoguai/pyJianYingDraft 的 videoeditor.dll ctypes 解密（隔离子进程防 ABI 崩服务）；DLL 定位 JY_INSTALL_DIR > config.env > 本机安装位；实锤 11.7.0 的 DLL 空输出、11.4.2 稳定→成功者置顶保留全部候选轮换
  2) 剪映零值键省略：target.start=0（首段）没 start 键被当坏段吞掉（R01 凭空被删）；source.start=0 误取时间轴位置串成链越过源末尾（R04-R09 抽段空流）——缺省一律 0
  3) 自动找稿误选：post 成片稿/旧稿都比宽口径命中——收窄为本管线命名约定 <项目名>_粗拼*（兜底=引用认可成果的稿）
- 真实读回结果：v5 草稿解密成功，R01（保留18.5s）/R03（保留73s）重拼挂暂存，R04-R09 未动不制造版本；重复 d09 人工清理
- 测试 +21 至 471 绿（零值省略回归/密文无DLL人话/H版API/req字段等）

## [2026-11-08] 会话: S6 publish 子技能 A~D 交付（三平台 dry-run 全通，E 真发待用户）
- 交付: platforms.json 常量表（入口/字数/声明选项/坑位，实测校准 verified 打标）+ 调研笔记 + SKILL.md agent SOP（收料→草拟→确认单→dry-run 停按钮→真发四步）+ publish_plan.py（字数校验/确认单/发布记录纯函数）+ 门面路由 /media publish；19 单测全仓 471 绿；装位 diff 一致
- dry-run 实通（测试片，全停「发布」前）: 小红书（登录扫码 handOff→上传→标题/正文→话题芯片 #软件测试）+ B站（上传→标题/简介/分区科技数码/标签/创作声明=含AI生成内容）+ 抖音（上传→标题/简介→话题芯片 #测试→自主声明=内容由AI生成）
- 字数实锤（计数器）: xhs 简介 1000、bili 标题 80·简介 2000、douyin 标题 30·简介 1000；xhs 标题 20 待标定
- 用户口径: 创作声明一般选「AI 生成」（已写 declare_default + 项目记忆）；确认单新增 topics/original/declare/collection 四字段（话题芯片/原创声明/内容类型声明/合集）
- 权限根治: ego Preferences 手术（geo+notifications 四域 block）——坑①优雅 taskkill 杀不干净，老进程带旧配置活着，必须 /F 强杀全家再重启②B站通知弹窗来自 www.bilibili.com 非 member 域③声明下拉只认真人事件，handOff 人工选是正解
- 其他坑: xhs 正文编辑区被 <xhs-publish-btn> 浮层拦 pointer→focus()+keyboard 绕；fill 撞内嵌滚动区→scrollIntoView；ego 强杀丢 space 日志（按名字重建）；字符串 evaluate 是表达式不是函数
- 待办: S6-E 首次真发（用户给成片+封面，确认单→真发→发布记录）→ /em verify s6 收尾；ego lite 有新版 0.6.2.8→升级待用户点头

## [2026-11-08] 会话: S7-blog-gzh 立项（R0 五问 → R1 选 B → R2 五步拆分 → R3 落盘）
- R0 实锤：博客现状=一次性手搓 AI 对话（输入 srt+个人网站知识库）；样例 ego-browser-tutorial 文风 OK（STYLE.md 产物）但正文零配图（7 个 img 全是站点挂件）；/em ask 命中维护手册卡（embedai.top=Hexo 8+Butterfly，发文五步，备案关站期只写不发）+反哺记录（STYLE.md+humanize 文风体系已有，images/<slug>/ 惯例）
- 定音：方案 B 开源拼装优先（调研先行能引则引缺件自研）；选帧 AI 全自动人兜底；公众号止步存草稿群发人工点；文风调研升专门子步骤
- 拆分：S7-A 三线调研评估卡 → B 博客图文管线（文风红线：外部引擎与 STYLE.md 冲突即 fallback）→ C 站点验收+装位同步 → D 公众号排版+ego 草稿驱动器（开源只进排版层）→ E 真一期 E2E
- 边界：不 hexo deploy（备案期）、不公众号群发（人工点）、文风不重造轮子（STYLE.md+humanize 是终检底盘）

## [2026-11-08] 会话: S8-video-shotcraft-test 立项（R0 两问 → R1 选 C 两段式 → R2 四步 → R3 落盘）
- 调研: video-shotcraft 17.7k★ Remotion 代码动画（124 镜头卡/剪映导出/Motion Workbench），非生成模型每帧代码绘制；win untested（剪映导出）是最大风险；姊妹 talkcraft 顺带一眼不深评
- R0: D 先不定集成（实测出结论、集成留下一步立项）+ C 两级测试（demo 冒烟+真素材）
- R1: A 纯手动/B 技能化先行/C 两段式（手动冒烟清环境坑+技能化验集成体感）✅；退化预案=SKILL.md 在 zcode 跑不通即降手动并记录差距（本身就是报告证据）
- R2: A 克隆摸底(S)→B Demo 冒烟(M)→C 真素材技能化(M-L，ego R06 文案)→D 报告+集成建议(S)
- 边界: 不装全局不进 media/不接 shoot/产物只落测试目录/Upload-Post 不测；S7 号被占顺延改 S8（分配前重读总表纪律）

## [2026-11-08] 会话: S7-blog-gzh A~C 交付 + D 构建（dry-run 待扫码，E 待终审）
- S7-A 调研：三线结论用户全认可（①文风引擎全实验级弃引+ai_score.py 加签 ②引入 jiji262 html_converter+15 主题 MIT ③公众号 API 线死路实锤（草稿箱 API 需认证，个人主体无法认证）→ego 自研）评估卡 research-S7-A.md
- S7-B/C 交付：blog 子技能（SKILL.md+5 脚本+vendor 11py/15 主题）+ tests/test_blog_pipeline.py 19 绿（全仓 492 绿）+ 真一期 dry-run：第5期点亮屏幕 → plan 旁车+5 帧实抽实核（逐帧 Read 肉眼验）+文章 esp32-lcd-ai-driver.md（ai_score 15.6/45 PASS）→ 站点 build+e2e 220 绿 → 定点 commit d637213（文章+帧图+契约）+装位 diff 一致
- 实锤坑：①ego stdin vm 对非 async 箭头里的 await 直接 SyntaxError 无行号（bili 惯用法别混入）②站点数量契约：新文章顶红 pages.spec 工程笔记 6→7（follow-up 修契约），About 批红=并行负载抖动（单跑 9/9，维护手册有案）③站点 preview 页绝不进 source/（Hexo 原样发布）④ai_score --json 依赖 article_meta（闭包要收全）
- S7-D：gzh_pack 三件套已产（标题 30/64、5 图 5 占位）+ drivers/gzh.mjs v1 跑通到登录闸门（掉登录 handOff JSON 零 blocker）；**dry-run 到存草稿卡扫码=用户门**
- S7-E：真一期全链终审待用户（预览页 blog_preview/esp32-lcd-ai-driver.html + 文章 + 公众号草稿三处肉眼过）

## [2026-11-08] 会话续: S8 A~D 一口气全交付（两级实测全过，报告落盘）
- S8-A: 克隆 97M（直连挂死→7890 代理）+依赖摸底（node22/Chrome156/系统无 ffmpeg→Remotion 自带+imageio_ffmpeg 兜底）
- S8-B: 模板 AiflPromo 36.22s 1080p 渲染 3.5min 三帧验优；剪映冒烟=仓库 smoke_test.py 是 Mac 专属→自写 win_smoke.py 平替 windows_draft.install，**三查全过=官方 win untested 风险实锤剪掉**（用户肉眼验收）
- 坑#4 根治: Remotion 内置浏览器下载器不走代理（25MB 爬 25min≈16KB/s）且缓存按项目隔离无全局——代理 curl 拉 zip 118MB/11.7s（600 倍差）+place_headless.py 落位双层嵌套目录+VERSION，ensure 验证零下载；变通=--browser-executable 系统 Chrome
- S8-C: 技能化走通（扫卡→读卡命门→移植 demo 源码），三卡 flying-words/list-reveal/before-after 适配 R06 文案 15s 一次渲通；中文两坑实踩（词表字号下调/角标宽度穿帮左移修复）
- S8-D: 实测报告落 features/S8-video-shotcraft-test/；方向性发现=**video-talkcraft 才是口播正解**（节拍钉人声），shotcraft 卡库+aesthetic-rules 作共享资产；集成建议「只抽资产不改内核」留 S9 先实测 talkcraft
- 产物位: 测试根 video-shotcraft-test/{video-shotcraft,r06-motion,scripts,pitfalls-win.md,chrome-headless-shell-win64.zip}；真素材 r06-motion/out/r06.mp4

## [2026-11-08] 会话续2: S9-talkcraft-test 一口气交付（真素材核心链路全通）
- 范围: 用户「talkcraft 实测」直接确认 S8 报告建议（轻档记账，不重走 R0）；克隆 66M 同构仓库
- S9-A 摸底: Python3.14 雷区实锤——faster-whisper 1.2.1 × av15+ 不兼容（metadata_errors 移除，av14 无 cp314 wheel）→ run_tc.py monkeypatch shim 根治；zhconv/pypinyin 补装，faster-whisper/numpy/soundfile 本机已有；系统 ffmpeg 缺 → imageio 二进制顶 tools/bin（ffprobe 残留，gyan 两次超时）；junction 配方（ln -s 在 Git Bash=复制，workbench 占位文件先删再链）
- S9-B: runtime 292 包一份依赖 + place_headless 复用（两库同需 chrome 149）+ workbench junction → 单帧冒烟 PASS
- S9-C 真素材: 00_口播 73s 录音（只覆盖第1拍 3 句+含 v1.5 改稿痕迹，R06 无独立音频故弃）→ voice_trim 预剪 17 段 −23.46s（报告细到 skip:extra「一个免费的AI浏览器」）→ whisper 字级时间戳（match 0.84/0.89/0.97，听错字/幻觉段按设计标待人工）→ remotion 工程 junction runtime → 素排字幕+花字 EGO LITE 字级钉帧渲 49.8s 3.3MB；两轮修复（FlowerWord 无淡出多朵同位叠穿帮→只留一朵）
- S9-D: 报告落 features/S9-talkcraft-test/；对比表+集成建议=motion 子技能内核定 talkcraft 方向（透明通道接 shoot 暂存区最短路径）；**许可红线 PolyForm Noncommercial 商用需授权，挂用户拍板**
- 用户门: 看两支片（r06.mp4 / talks3.mp4）→ verify s8 s9 → 许可拍板 → S10 立项

## [2026-11-08] 会话: S7-D 公众号驱动器攻坚（正文自动全通，插图转人工兜底）
- 交付: drivers/gzh.mjs v2.5——登录→新建图文→标题/作者/摘要→正文原生粘贴→（SKIP_IMAGES=true 出干净占位符草稿 38.6s / false=自动插图）→存草稿→截图存证→自关窗；草稿箱可见草稿多轮实证，群发按钮全程未碰（S7-D 验证门达成，图片人工兜底）
- 机制实锤（全部带痛换来）: ①ego 窗口标题=空间名（如 blog-gzh-459763）→win_window.ps1 v2 按标题作用域 restore/minimize/close(WM_CLOSE)，杀进程从流程移除（并行会话保护，用户点名批评后改的）②CDP page.cdp(method,params) 直调 Browser.setWindowBounds 还原/最小化自己窗口；强杀会留「ego 未正确关闭」崩溃弹窗③mp 编辑器=顶层 ProseMirror 非 ueditor iframe；PM 注入必须 ego keyboard.paste({text,html}) 原生粘贴（合成 ClipboardEvent 只进 8 字=placeholder widget 的字数，pms[last] 会抓到 widget，真 body 按 contenteditable!=false 过滤）④appmsg 直连必须带 token；登录判据=URL token+「新的创作」（后台首页也含「扫码登录」字样，文本判据假阴性害跑三轮）⑤插图：工具栏图片菜单的 input[type=file][accept*=gif] 直 setInputFiles 可落图+CDN 自动上传，但光标落位撕占位符留残渣+每图双份未解→人工兜底 ⑥ego 窗口一被最小化 Windows 冻结渲染：真鼠标/chooser/截图全死，DOM 级免疫（S6 契约复证）
- 流程卫生: 驱动器 page.close 自关窗+取消取消残留=预清场用 WM_CLOSE 温和关（title 作用域）；草稿箱校准期攒 7+ 测试稿待用户批删
- S7-E 待用户三处终审: ①选帧预览（换帧/删图兜底）②文章（已 commit d637213）③公众号草稿（blog-gzh-231904 传 5 图后终审）

## [2026-11-08] 会话续3: S9 八步管线完整走通 + 用户裁定（talkcraft 不收录，方向改 shotcraft）
- 用户「安装管线走一遍」→ 真全流程：skill junction 装进 .zcode/skills → ffprobe 补齐（BtbN 构建成功，gyan 两次超时的备选兑现）→ semantic_annotate --init+硬规修正（weight=main/sub、exempt 号召）PASS → SHOTBOOK（三卡 line-by-line/info-term/chapter，beats.json 机器生成零手敲）→ preflight 四轮迭代全过（shots.json 要裸数组/素材裸贴=包 ThemeFrame browser-retro/语义偏离行格式←/零 B-roll FAIL→真挂 R01 冷开场录屏）→ card_lint 3/3 保真 → beat_lint 6/6 Δ=0.000s → render_shots 分段渲（entry/comp 显式传、末镜 end=合成时长断言）→ ⑤-1 样板确认门 AskUserQuestion
- lint 的 Windows 坑：-I 隔离屏蔽 PYTHONUTF8 → -X utf8 旗标解（坑 #10）
- 蒙皮轮：用户「风格好丑」→ 风格档定深色科技玻璃三卡蒙皮（card_lint 复验过）→ 再「大字报」→ 复盘=hold 6.5s+scale2 满屏是我的编排锅（卡是一拍不是海报）→ hold 2.5+1.5x 中景面板修正
- **裁定（终版）**：用户看片后 talkcraft 观感不合意不收录，shotcraft 纯动画方向收录 → S10=motion 子技能基于 shotcraft 抽卡挂 shoot 暂存区；talkcraft skill junction 已撤（测试仓库保留）；许可红线随不收录消解

## [2026-11-23] 会话: S8 验收收录（/goal 收入S8）
- 验收: HVR 补齐（两级实测证据入档：36s 模板渲染画质优+真素材三镜 15s 一次通+剪映 Win 三查+4 坑全解）；status.json→verified；整目录归档 history/；features 总表/state 同步（S9 归档另行）
- 收录裁定落档: **shotcraft 纯动画方向正式收录**（用户终裁 11-08，本次 /goal 落档），收录形态=「只抽资产不改内核」→ S10 motion 子技能（抽卡内核挂 shoot 暂存区，坑解法三件套打包）
- 下一步: S10 立项（/em new R0 追问）→ 开发

## [2026-11-28] 会话: S10 真流线重验 R1（画布从 0 试炼）——9 反馈全修+D2 数据接入实锤
- 用户从 0 建试炼项目实测画布，9 处反馈（绑定选择器/面板关闭/截断/校验/删除复活/遮挡/prompt 带偏/预览缺失/回写连线）全修完 build 落 junction 安装位；详见 problem-log P16
- 顺带实锤：DSH asar 可 grep -a 探 host 数据结构；desktop 安装位=junction 直连仓库（build 即生效）；DSHGo 期画布版 md(Rxx 表格)+外科手术换 script 不删 .studio
- 下一步: 用户重启应用复验 9 修；拍板「agentPreset 预设上卡」做不做；M6 回写 v2 继续施工

## [2026-11-28] 会话续: /em result s10-失败——四向交互整体不达线，转交互重设计
- 用户 R2 重验：AI 感受不到连线输入全貌 / AI 工作态须跳会话 / 结果不可预览没连接 / 编辑只有 Delete → 记 problem-log P17（开放，转讨论）
- 已修未验的 9 项继续待复验（含重启后预览）；R1→R2 修复不停但方向转「先调研现有方案再定 contract」

## [2026-11-28 23:31] 会话续: MCP 自动化 A 批测试全过 + 两个真 bug 现场抓获
- chrome-devtools MCP 接管 DSH 页面：点按钮/填表/抓 console/网络全程程序化，用户零截图
- **TDZ 真凶**：deleteNodeById deps 引用后声明的 notify→打开项目即崩（昨天「崩溃退出」真因，非 rc.5 打包契约）；rc.5 对第三方 dsh.client 插件=PendingScript 裸脚本直载（可能双 eval），正解=幂等 IIFE（CJS 产物炸 exports 未定义，二次修正入档）
- **墓碑吞重建**：删卡重建同 id 被误杀→显式重建清墓碑（节点 addSimple/addAi+边 onConnect 三处放行）
- A 批验证：删线×+不复活 ✓ / hover 🗑+shot 卡无 ✓ / **自动连线实锤**（AI 未传 sourceNodeId，host 兜底连线 ai1→产物）+AI 自打包容器 ✓ / 文本产物预览浮层 525 字 ✓ / 绑定分组+持久 ✓ / prompt 组装（素材内联+阶段指令+回写定位）✓

## [2026-11-28 23:40] 会话续: A 批 MCP 自动化全过 + C9 产物谱系入 contract
- A 批自动化实锤全过(删线/删卡/自动连线/容器化/预览);过程中抓 TDZ 真凶+墓碑吞重建两 bug 已修(P17 二次修正)
- 用户测试实拍提出 **C9 产物谱系**:输出再改输出,派生关系要可见(write_artifact 加 sourceArtifactId+get_episode 返 artifacts+产物→产物派生边+v2←v1 徽章);输出作输入已可用(产物连 AI 即输入)

## [2026-11-29 00:17] 会话续: B 批(B1+B2)交付+实测全过,用户实测驱动追加 5 需求全修
- B1(C1 输入全貌双栏+C4 hub 计数/端口/chips)审阅合格+实测;host MIME 解禁(.txt/.markdown)
- B2(C8 素材预览全类型+md 渲染+重试+C9 谱系:sourceArtifactId/derivedFrom/落位正下方/一条线原则去旧边三层保证)审阅合格,137 测试绿
- 用户实测追加 5 需求全进 B2:artifact 输入(上轮输出徽章+全文内联)/C1.4 边注(存边+结构化 prompt)/端口中性色(AI 卡保留两翼)/素材卡 NodeBar/预设中文标签(standard=标准原生工具等,预设=工具呈现模式与权限模型无关——permissionPresets/catalog 只读枚举,会话权限/模型 RPC 不存在,后置池)
- MCP 自动化实测:ai2 产物输入浮层(上轮输出×2+本路要求框)✓/素材 NodeBar ✓/谱系徽章待真实改写一轮自然产生
- 剩余:C 批(C2 迷你流+右键菜单;前置=uiConversation.events 空壳态已探,须绑定态实探)/后置池(权限模型上卡/系统打开/派生虚线)

## [2026-11-29 01:23] 会话续: C 批交付实测全过——A/B/C 三批 contract 全部落地
- C 子 agent 两次死于并发限制/runtime 退出;接手收尾:右键菜单(context-menu.jsx+5 卡接线+addNodeCopy)/mini-flow 死前已做(useSessionMiniFlow+ConversationDrawer)
- **useMemo is not defined**(nodes.jsx import 漏)与 **boot 守卫反效果**(守卫让 unmount 后第二次 eval 无法自愈,overlay 消失不恢复——移除守卫靠 apply 幂等自愈)两个 runtime 崩溃 MCP console 秒定位
- MCP 实测:右键菜单(复制 1→2 持久+删除)/迷你流抽屉(本轮 prompt 含素材备注)/框选 prop 就位;146 测试全绿
- 全部改动未 commit(约 20 文件 1200+ 行),待用户复验后分批入库;C 批后置:系统打开文件/uiConversation 事件订阅(空壳态定论)

## [2026-11-29 03:12] 会话续: /goal 完成闭环——p2p 90s 视频全插件流程制作完毕, OBS 录制停止
- 制作产物: 04_成片/分段_R01-R07/ 七段 mp4(R01 1.8MB~R03 2.4MB)+ **P2P原理_90s_无音轨.mp4(90.00s 整, 1080x1920 竖屏 30fps, 13.9MB)**
- 抽帧验收: R01(扫码钩子+红X没开端口标注)/R04(NAT 双墙+记账本表格)完全按 design 落地
- 沙盒 ACL 根因闭环: 目录被夺的 Everyone DENY ACE+继承断裂→icacls /inheritance:d+/remove:d 修复; 会话切完全权限(风险确认弹窗)
- OBS 录制停止(物理坐标点击「停止录制」——DPI 150% 实锤: 逻辑 1440x900=物理 2880x1800)
- 全程插件操作者=AI(MCP), 用户验收; 未 commit 改动约 20 文件(待用户点头分批入库)
- 插件实测修复清单(本轮): TDZ deps/墓碑吞重建/HTTP 导入断链/阶段指令覆盖用户意图/音频引导/boot 守卫反效果/useMemo import 漏/沙盒 ACL——**全部「测试不通过就调研修改」闭环**

## [2026-11-29 12:36] 会话续: /em result 成片验收轮反馈——P18 十项记录(只记不修)
- 用户成片验收+全流程实测后集中反馈:产物回挂类型错(视频显成文本)/逐字稿缺逐句批注/谱系被 AI 卡扇形绑架(要线性递进+右键挂原 AI)/框选吃掉平移/元素拖动死区/阶段 prompt 引导错/AI 挂回体验差/阶段管理联动重构(公用方法+阶段特别方法)/成果展示与批注面板系统设计(口播-画面-分镜三列对应)/音轨阶段缺槽位
- 全部只记录进 problem-log P18,修复前每条过 R0 交互设计;共同根因预判=通用画布缺「阶段感知专用交互层」

## [2026-11-29 12:45] 会话续: /em rec 发现 state.md 落后实际进度 → 账本全面刷新
- state.md 停在「M6 施工中」(11-28),实际已到:M6 交付入库(1fb8f10+aaad18e 两 commit,116→122 绿)→ contract v3 定稿 → A/B/C 三批全落地(146 绿,未入库)→ p2p 90s 成片全流程实做 → P18 十项只记不修;刷新 Meta/下一步/决策/指针,49/50 行
- 下一步队列重排:①P18 十项逐条 R0 设计(先 2/3/5/9+1) ②A/B/C 未入库改动(约 20 文件)待用户复验分批 commit ③CLAUDE.md 同步 ④S7 ⑤S6-E
- status.json:M6→done,补 contract-v3/P18 态,updated 2026-11-29;features README:删 S10 重复「未知」行,S10 行更新到 contract v3 落地,S9 行改「✅ 不收录留档」(11-08 用户裁定,许可红线消解)

## [2026-11-29 13:15] 会话续: /em new 重档讨论中——P18 立项拆分三步入账
- 用户裁定 P18 十项一锅炖不完,按困难→简单拆三步:**S11-stage-interaction**(阶段视图公用核+逐字稿逐句批注+谱系线性递进链)/S12-ai-canvas-contract(AI 画布感知契约+prompt 矩阵+鼠标键盘契约)/S13-p18-cleanup(kind 修正+音轨槽位,kind 可提前热修);谱系递进链归 S11 因阶段视图「发 AI 重写」靠它回挂
- R0 进度:R0-1 已答=载体 A 画布内浮层(mockup 三方案实拍对比,侧屏/独立窗口均否)+引擎复用 draft 资产(draft_blocks+批注四件套)+吸收侧栏为半透明对照态;R0-2(逐句批注与 draft 旁车共存 A 同源/B 各存/C 退役)挂起待答
- 流程约定:S12/S13 开工时再轻量澄清;S12 前置=n8n/ComfyUI/tldraw 等仓库级调研(图上下文注入+结构化回填);每步独立 verify(build→MCP 实测→用户复验→commit)
- 落账:三目录 status.json 占位(S11 discussing/S12·S13 planned)+features 总表 3 行+state.md 决策/下一步同步;plan.md 仍待 R0 完成后统一落盘
- 另核实 P18 附加反馈:AI 感知不到图结构(只拿直连输入平铺)+谱系链不进 prompt+注入时机=一次性快照——已立子系统 8,归 S12 承接

## [2026-11-29 13:30] 会话续: S11 R0-2 定音=C——draft 网页退役,画布成唯一批注入口
- 用户裁定「DSH 插件不需要网页」:draft_server+web 三件套退役,批注数据走画布/episode 原生存储(.review.json 不再主接口);md 稿本体保留(03_草稿 纯净写回不变),draft_blocks 解析逻辑作 host 侧库复用
- 连带后果列入头脑风暴清单:shoot 链路(定稿+呈现批注旁车)需等价数据出口;CLAUDE.md 的 draft 子技能定位待 S10 收官同步时改写
- S11 status.json r0 块同步(R0-1 收窄表述/R0-2 已答/R0-3 挂起);R0-3=右键挂回原 AI 后批注注入方式

## [2026-11-29 13:45] 会话续: S11 R0 收口——R0-3 定 A+双挂法,右键菜单 14 项全量进 S11
- R0-3 用户过 mockup 实拍图确认:挂回菜单双挂法(旧 AI 结点=原结点复制,继承技能/指令/会话续聊;挂到新 AI=全新会话),批注注入=A 自动带(批注清单→本路要求随线进 prompt);链向右生长 AI1→v1→AI1′→v2 不打结
- 用户现场加需求:右键菜单按元素类型全量扩展 14 项(通用 4/产物 4/便签 2/AI 3/边 1/空白 1)——后置池「系统打开」「预设上卡 agentPreset」转正;14 项全要
- 下一步:需求理解摘要待用户确认 → 头脑风暴(shoot 等价出口/批注存储 schema/diff 回滚/菜单 host-client 架构)→ 子流程拆分 → 统一落盘 plan.md

## [2026-11-29 13:55] 会话续: S11 R0 理解摘要用户确认 → 进头脑风暴
- 摘要过关:目标三件(阶段视图浮层/谱系递进链/右键 14 项)+边界锁定(S12=图感知契约+prompt 矩阵+鼠标键盘;S13=kind 修正+音轨槽位)+验证方式(真流线 0→v2 全程不跳网页)
- 头脑风暴六难点抛出:①shoot 等价出口 ②批注存储 schema ③diff/回滚 ④右键菜单 host-client 架构 ⑤agentPreset 预设上卡 ⑥逐字稿解析来源

## [2026-11-29 14:05] 会话续: 头脑风暴难点1 用户加码拍板——draft 那一套完全不要
- 用户裁定「完全不要之前那一套,这是专属于 DSH 的插件」:难点1 定 B 且比建议 C 更彻底——不写 draft 兼容旁车、不做定稿导出翻译层;shoot 链路(素材回收/剪辑交接)原生升级读 episode 数据,升进 S11 范围(拟 M4);draft 格式债清零
- 连带:media skill 的 draft 子技能(网页工作台)退役实质落定;难点2~6 建议方案待用户确认后进子流程拆分

## [2026-11-29 14:20] 会话续: 难点2~6 社区调研完成(主会话直查,子agent 两连败:web_search aborted+并发限制)
- 调研通道实录:workflow 5 路子 agent 全 null(并发限制+搜索故障),改主会话 web_fetch 直查权威页——W3C annotation-model/jsdiff/MDN Intl.Segmenter 到手;xyflow 官方菜单范式用 GitHub search_code 源码实锤;floating-ui/npm 页被挡如实标注
- 结论:②批注锚定采 W3C Web Annotation 形状(TextQuoteSelector exact/prefix/suffix+TextPositionSelector,2017 W3C Rec)——draft 三级锚定升级为标准形状 ③diff=host difflib+client 自渲染,回滚 append-only ④右键菜单=xyflow 事件 prop+页内自绘(Figma 示例同款),维持 client 注册表+host 3 端点 ⑤agentPreset 仅新会话可选,已绑会话只读 ⑥host 复用 draft_blocks.py(自定表格+保真),client Intl.Segmenter 兜底
- 六难点全部定稿,待用户确认后进阶段5 子流程拆分(拟 M1 阶段视图+批注域/M2 递进链/M3 右键14项/M4 shoot 原生读 episode)

## [2026-11-29 14:35] 会话续: S11 重档讨论流收官——阶段5 确认+统一落盘
- 用户确认六难点调研结论,阶段5 拆分随定:M1 阶段视图浮层+annotations 域(W3C 形状)/M2 谱系递进链(挂回双挂法+自动带批注)/M3 右键菜单全量 14 项/M4 shoot 原生读 episode
- 落盘批次:plan.md(需求理解/边界/六难点方案带调研链接/里程碑/验收脚本)+status.json(planned·M1 待工·r0/brainstorm 全程留痕)+features README S11 行更新+state.md(当前步骤切「计划落盘·待开工 M1」,下一步指向 M1 开工,决策新增落盘条,S8/S9 决策合并守行数闸 49/50)
- mockup 四图归档进 feature 目录(方案A/B/C 宿主对比+挂回方案A),workspace 根 mockups-r0/ 临时目录清除
- 下一步:S11 开工 M1;A/B/C 批未入库改动仍待用户复验分批 commit

## [2026-11-29 14:45] 会话续: A/B/C 批入库两 commit(bd53168 插件/5670241 账本,孤嵌副本 client/client+lib/lib 清除) + S12 讨论开档
- 用户「先 commit 一下」:contract v3 三批(25 文件 2760+/212−,146 绿)与 .em 账本(18 文件)分两笔入库,现行「克制无 AI 前缀」风格
- 用户开 S12 讨论(ai-canvas-contract);M1 子 agent 后台施工中(workflow-7ee4dffc569d4adf),并发名额让位,调研主会话直查
- 前置调研初报(仓库级):①n8n AI Agent=根节点+子节点输入(chat model/memory/tools),接线即执行拓扑,数据运行时拉取→无「注入时机」问题 ②NodeTool(nodetool-ai,AGPL,与本项目同域:storyboard/script/timeline 编辑器)=**stale-flag 模式**——输入变更→下游 take/layer 标「过期」→定向再生成,不动其余;实体描述符自动注入所有点名 prompt;编辑器动作全部暴露为 agent 工具 ③tldraw make-real 已从开源仓移除,原理存档(框选→渲染 PNG→视觉模型→HTML 回填画布) ④ComfyUI typed-slot 执行图(标准引用未抓码)
- 启示:我们的「注入时机」社区正解=**依赖追踪+脏标记**,不做全图快照轰炸;S12 R0 开问(注入时机策略)

## [2026-11-29 14:55] 会话续: S12-R0-1 定音=A 脏标记+按需现拉
- 用户过三方案实拍图确认:画布变更→AI 卡亮「图已变化」脏点;点处理/发消息前 host 现拉最新图卡组装进 prompt;会话中途变更→下一条消息发送前再拉——「用的时候一定是最新」,否决变更即推(刷屏+token×N)与手动同步钮(靠记性)
- M1 子 agent 仍在后台施工(workflow-7ee4dffc569d4adf)

## [2026-11-29 15:05] 会话续: S12-R0-2 定音=A 邻域图卡+AI 主动查询工具
- 图卡内容=邻域视角:本卡链上位置/每路输入摘要及上游谱系/下游消费者/画布其余节点一行清单;全图快照(B)与只直连(C)否决
- 用户补充:「AI 想看之前的步骤也可以提供方法给他查」→ 配套 AI 主动查询工具(全图/历史按需拉,studio_get_canvas 方向,头脑风暴定 schema)——图卡=推送摘要,查询=按需深查,两者互补
- 剩余:R0-4 鼠标键盘契约;S12 头脑风暴预判:查询工具 schema/图卡组装位置(发送前现拉的组装点)/脏标记触发面(哪些操作算变更)

## [2026-11-29 15:30] 会话续: S12-R0-3 定音=A 阶段资产包+意图优先
- prompt 组织=每阶段一份资产包(阶段说明/术语表/产物规范/该连的图/常见歧义)随阶段自动注入;用户指令+本路要求优先,不硬编码任务类型;AI 拿不准调查询工具;NodeTool「实体描述符注入」同款思想
- 过三方案实拍图确认(资产包卡/矩阵表/stageMode 现状码三张);否决 B 二维矩阵(6×4=24 格维护+发起多点一步)与 C 文案重写(病根仍在)

## [2026-11-29 15:40] 会话续: S12-R0-4 定音=A Figma/tldraw 式交互——S12 R0 四问全收口
- 交互分配:空白左键拖=框选(现状保留)/空格+拖或中键拖=平移(还回 P18-4 丢的平移)/滚轮=缩放/Delete=删除;拖动把手重新分配卡头+边框,输入框按钮才吃点击(P18-5 死区修复随项必做)
- S12 四问全答:R0-1 脏标记+现拉/R0-2 邻域图卡+AI 查询工具/R0-3 阶段资产包+意图优先/R0-4 Figma 式交互;下一步出需求理解摘要待用户确认→plan 落盘(调研已背书,头脑风暴并入方案章)
- 并行:S11/M2 子 agent 后台施工中(workflow-274ce77010b14f54)

## [2026-11-29 15:50] 会话续: S12 R0 摘要确认 + 统一落盘(S12 讨论流收官)
- 用户确认摘要→落盘:plan.md(需求理解/边界/五方案带调研背书/里程碑 N1~N3/验收脚本)+status.json(planned·N1 待工·r0 全程留痕)+README 行更新
- 里程碑:N1 脏标记+现拉+图卡组装 / N2 studio_get_canvas 查询工具+阶段资产包注入(删 stageMode 硬编码) / N3 鼠标键盘重映射+拖动死区修复
- mockup 六图(时机×3+引导×3)归档 feature 目录,mockups-s12/ 清除
- 下一步队列重排:S11 推进(M2 施工中→M3/M4)→S12 开工 N1(排 S11 后)→CLAUDE.md 同步→S7/S6

## [2026-11-29 16:10] 会话续: S13-R0-1 定音=音轨阶段不加;用户现场加需求「元素级用技能处理」归 S11/M3
- 用户裁定:口播录音在逐字稿确认后回来,作为素材连 AI 卡走画布通用流程即可(音频预览 C8 已有)——P18-10 撤销,S13 范围缩为 kind 修正一项
- 用户新需求:元素右键挂「用技能处理」——口播刚回来可要求 AI 用 cut 等内置技能处理;归 S11/M3 右键注册表(未开工赶得上):右键元素→选内置技能→自动建 AI 卡绑定+连线该元素+发起(输入全貌浮层照走)
- 落账完成:S13 范围扩容讨论中,挂两问(R0-3 预览边界/R0-4 归位已答=并入 S13+设计约束「约定中间/成品素材放哪,按阶段」)

## [2026-11-29 16:40] 会话续: S13-R0-4 定音=AI 整理并入 S13+三层身份约定草案抛出
- 用户裁定整理能力必须有约定先行:「不然素材会很乱,按阶段?要约定好中间素材和成品素材放哪」
- 抛出三层身份草案:原始素材 01_素材/<类别>/(只进不改)/中间素材 02_AI产出/<轮次>(可弃)/成品素材(03_草稿+04_成片,只允许晋升写入);配套=登记感知整理工具(挪文件必同步更新画布登记,M2 已踩断链课)+晋升一等动作(阶段确认触发,AI 不得自由裁量)
- 另实锤两件:AI 回挂产物默认复制进 02_AI产出/<轮次>/ 围栏内可预览(write_artifact 工具描述+测试);外部素材预览根因=/studio/api/file 双层拦(绝对路径拒收+realpath 项目围栏 403)
- 挂:S13-R0-5 三层约定待确认;S11/M3 施工中(workflow-bf741abc94df4ec2)

## [2026-11-29 16:50] 会话续: S13 R0 五问全收口+统一落盘(S13 讨论流收官)
- 用户「可以S13」确认:R0-3 预览边界=A 登记表围栏;R0-5 三层身份约定过审(原始 01_素材/<类别>/ 只进不改/中间 02_AI产出/<轮次>/ 可弃/成品 03_草稿+04_成片 只允许晋升写入)+登记感知整理工具+晋升一等动作
- 落盘:plan.md(三件活+音轨撤销+验证脚本)+status.json(planned·T1 待工·r0 五问留痕)+README 行+state.md(下一步插 S13 行,48→49/50 行)
- 里程碑:T1 kind 修正(可提前热修)/T2 预览围栏/T3 整理约定+工具+晋升;施工排 S11 M4、S12 N1~N3 之后
- 全局:S11(M2 done·M3 施工中·M4 排队)/S12(落盘待开工)/S13(落盘待开工);P18 三步全部有计划

## [2026-11-29 15:20] 会话续: S11/M1 交付验收通过(lead 复核:157/157 绿+build 成功)
- M1 子 agent(agent-9)交付:①host annotations 域(W3C 形状:target.artifactId+selector{start=句号,exact=句首hash,prefix,suffix}+body{type 删换评亮,value}+resolved;GET/POST/DELETE /studio/api/annotations,乐观 rev 409,host 补锚定) ②GET /studio/api/script-blocks(lib/script_md.js 内 JS 解析,未外调 python,分镜列可选) ③client stage-view.jsx 浮层(逐句四件套/口播-画面-分镜三列/进度/Esc/半透明对照按钮+Alt 透视/锚定三级回落) ④产物卡右键「逐句批注」入口
- lead 复核:npm test 157/157 绿(新增 10 项)+npm run build 成功;plan.md 偏差记录:script-blocks 用 JS 解析替代外调 draft_blocks.py(合理,免进程开销)
- 已知残留:宿主 MCP 实测待做(需运行中 DSH 实例)/Intl.Segmenter 兜底后置/评换行内编辑 UI 后置/双右键菜单并存待 M3 统一
- 未 commit,与后续 M2~M4 攒批;下一步 M2 谱系递进链(待派)

## [2026-11-29 16:00] 会话续: S13 开档(轻量澄清)——P18 收尾批
- 范围两件:①产物回挂类型修正(P18-1,kind 推断/登记)②音轨阶段槽位(P18-10,成片止步无声版);按约定轻量澄清 1~2 问定案即落盘
- R0-1 先问音轨槽位形态(独立阶段 vs compose 子步骤 vs 仅产物类型+引导);kind 修正策略确认题随后
- 并行:S11/M2 施工中(workflow-274ce77010b14f54);S12 已落盘待开工

## [2026-11-29 16:30] 会话续: S11/M2 交付验收通过(lead 复核 170/170 绿+build 成功)
- M2 子 agent 交付:①挂回双挂法(原 AI 三级回查 origin.nodeId→连线→last-source;复制副本继承指令+会话续聊带 clonedFrom 徽章;新会话弹绑定面板走既有 agentPreset 下拉,未造重复端点) ②批注自动变本路要求(annotationsNoteOf 按句号排序/图示映射/200 字截断,实时组装不落盘;手写边注优先 mergeWireNote) ③链右生长(planNodeRightOf 碰撞下移;C9 一条线原则未动) ④host 新增 GET /studio/api/last-source
- lead 复核:170/170 绿(+12 例)+build 成功(542.80 kB)
- 残留入 M3:镜头卡 origin 持久化/lastSource per-session 化/双菜单收敛/mergeWireNote 差量合并;MCP 活体实测待宿主会话
- 未 commit 攒批;下一步派 M3(右键菜单全量+用技能处理入口+注册表化收敛)
## [2026-11-29 17:20] 会话续: S11/M3 交付验收通过(lead 复核 192/192 绿+build 成功 562KB)
- M3 子 agent 交付:①menu-registry.js 纯数据注册表(按元素类型声明动作,node 直跑可测)+统一菜单框架 StudioContextMenu(双菜单收敛,node-menu.jsx 删除) ②16 类动作×8 元素类型:锁定(四处同口径)/颜色标签/折叠/发给现有 AI/🔨用技能处理(8 技能选择器→自动建 AI 卡+绑技能+连线+可编辑预览)/diff 对比(host lib/diff.js 零依赖 LCS)/回滚(append-only 谱系,derivedFrom=被回滚卡)/打包移出容器/转 AI 指令/转本路要求/重跑上一轮/只读输入全貌/切预设(已绑置灰)/边注行内编辑/空白新建 ③host 三端点:open-path(登记校验三来源,未登记 403)/diff-artifacts/rollback-artifact;copy-path 与 presets-list 按实况走 client 通道未造重复端点
- lead 复核:192/192 绿(+27)+build 成功;M1/M2 逻辑零改动,/studio/api/file 围栏未动
- 残留:重跑 prompt 内存登记/rollback rev 口径/便签转本路要求暂不支多线;未 commit 攒批
- 下一步:派 M4(shoot 原生读 episode)——S11 收官件

## [2026-11-29 18:00] 会话续: S11/M4 交付验收通过(lead 复核 504/504 unittest 绿 exit=0)——S11 四里程碑全齐
- M4 子 agent 交付:①素材回收.py 重写为 episode 地基模块(W3C 批注锚定位置+引文双 selector/句号→Rxx 锚定/删换评亮→呈现批注语义映射表/.studio/shoot.json 工作态 v1) ②剪辑交接.py 编译管线切 episode(新签名 compile_handoff) ③shoot_server /api/handoff/compile 410 退役(防半迁移态拿错数据源) ④tests fixtures 全改 episode 夹具 ⑤SKILL.md 改 episode 口径+映射表
- 试炼项目端到端实测:R02R03 双命中/评语映射/删句「已删不拍」/选用复制/剪辑说明头部——全符合设计
- lead 复核:504/504 绿;draft 兼容层零残留(find_sidecar 标注退役中留 S10 摘除);plugin/dsh-studio 零接触
- 残留:旧面板链路(旁车口径)整体迁移归 S10 收官批;非 transcript 批注映射保守口径待 S12
- **S11 开发完成**:M1~M4 全 done,合计 192 插件测试+504 python 测试全绿;全部未 commit 待用户真流线复验(plan.md 验收脚本)→/em verify s11→分批入库

## [2026-11-29 18:30] 会话续: /em result s11 复验首轮——P19 挂回副本「软飞」已修
- 用户复验发现:右键产物挂回 AI,副本不落产物后面,飞到画布原点附近(「软飞」)
- 根因(lead 代码实锤):React Flow v13 容器子节点 position=相对父组坐标;AI 自打包容器是常态,三处落位(client planNodeRightOf/host planArtifactNodes+planDerivedArtifactSlots+planShotNodes)都拿相对坐标当画布绝对坐标用
- 修复:client graph.js+host lib/artifacts.js 各加 absPositionOf(parentId 逐级上溯),落位全改绝对坐标口径,副本落根层(容器外递进链向右长);新增 5 例测试
- lead 复核:197/197 绿+build 成功;problem-log P19/HVR R3/state 阻塞项已记
- 待用户重启复验:挂回落位应贴产物右侧;顺带验回滚卡与工具产物落位同口径

## [2026-11-29 19:10] 会话续: S12/N1 交付验收通过(lead 复核 211/211 绿+build 成功)+用户需求确认「zcode 干活+DSH 画布驾驶舱」
- N1 子 agent 交付:①脏标记 dirtyAiIdsOf(出入边关联/作者排除防刚处理完自脏/批注增改映射)+12 变更挂点 ②图卡段 buildGraphCard(链上位置/输入摘要 200 字+谱系 v2←v1/其余节点≤20,【总要求】前注入,浮层左栏可见) ③发送即熄灯(内存态,发送前现拉兜底)
- lead 复核:211/211 绿(+35)+build 570.61 kB;M1~M3 行为零改动
- 用户场景确认:平常 zcode 有免费额度,做视频想用 zcode 干活,人在 DSH 画布批注决策——方案=画布协作卡(路由+curl 示例+红线:episode 只走 HTTP 不盘改),zcode 领活即读;S12 后可升级 studio-mcp 薄壳;待用户点头写卡
- 下一步:派 S12/N2(studio_get_canvas+阶段资产包注入删 stageMode 硬编码)

## [2026-11-29 19:40] 会话续: S12/N2 交付验收通过(lead 复核 225/225 绿+build 成功 576KB)
- N2 子 agent 交付:①studio_get_canvas 工具+GET /studio/api/canvas-graph(全图摘要/focus 一跳邻域/50 节点预算/谱系批注统计轮次全量) ②五份阶段资产包(research/outline/script/cards/compose,五件套=阶段说明/术语表/产物规范/该连的图/常见歧义,段尾意图优先+指引调 studio_get_canvas)+通用包兜底 ③删 stageMode 二判断硬编码尾部(canvas.jsx 二分支+bridge.js 四分支文案绝迹),段位=素材技能段后回写定位前
- lead 复核:225/225 绿(+14)+build 成功;旧文案 4 包态×2 路径断言绝迹
- 残留:多阶段 active 取流水线先/storyboard 等四阶段无包回通用/预算只按节点数;未 commit 攒批
- 下一步:派 S12/N3(鼠标键盘重映射+拖动死区修复)——S12 收官件

## [2026-11-29 20:10] 会话续: S12/N3 交付验收通过(lead 复核 228/228 绿+build 579KB)——S12 三里程碑全齐
- N3 子 agent 交付:①键位重映射(xyflow v13 源码核实):左键框选保留/空格+拖平移(panActivationKeyCode)/中键拖平移(含卡片上方)/滚轮缩放/Del 删除(输入框聚焦防护);顺带修隐性 bug=panOnDrag 数组含 2 时 pane 右键菜单被吞 ②死区修复(P18-5 病根=xyflow v13 拖拽 filter 只认 .nodrag 类):sticky/text 补卡头把手/折叠条容器头恢复可拖/AI 卡 mini-row 与输出区恢复可拖/视频音频控件精确 nodrag;? 键键位浮层 ③canvas_keys.js 键位单一来源常量
- lead 复核:228/228 绿(+3)+build 成功;复验清单 9 项在报告(交互多需活体实测)
- 残留:空格+拖在卡片上方=拖卡非平移(xyflow 原生语义,全 Figma 化需自实现,本步按原生交付)
- **S12 开发完成**:N1~N3 全 done;待用户真流线复验→/em verify s12→分批入库;下一步派 S13 T1~T3(轻量批)

## [2026-11-29 20:40] 会话续: S13 T1~T3 交付验收通过(lead 复核 246/246+504 绿+build 581KB)——P18 三步全部开发完毕
- S13 子 agent 交付:①T1 kind 硬推断纠正(lib/artifact_kind.js 扩展名映射表,静默纠正带 corrected:true,transcript 语义类保留) ②T2 预览登记表围栏(registeredAllowlistOf 三来源精确匹配放行绝对路径,表外 403;顺带修相对路径素材误判) ③T3 三层身份约定落 lib/asset_organizer.js+organize-asset 端点(挪文件+登记一体,成品目录拒写 403)+promote-artifact 端点(copyFile 保 02 原件不断 M4 链路,promotedFrom append-only)+右键「整理到…」/「📤 晋升」入口
- lead 复核:246/246(+18)+build 581KB+python 504 OK;发现 status.json 编辑产生重复键已重写干净
- **P18 三步(S11/S12/S13)全部开发完成**:六个子 agent 串行,246 插件测试+504 python 测试全绿;S12+S13 改动未 commit 待用户统一复验入库

## [2026-11-29 17:45] 会话续: 用户复验报 P20/P21 双问题,均已修
- P20 阶段视图头部 ✕ 被顶右胶囊盖住/控制簇撞侧边栏开关:stage-view-head 控制簇全收左侧(✕ 最左/标题自然宽 44%/半透明对照 margin-right:auto 左聚),行尾留空给宿主固定件;规则=浮层行尾控制不放右上
- P21 右键新建 AI 绑定不了会话:addAiNode 漏写 bindingAiIdRef.current,pickConversation 取 nodeId 得 null;修复=补 ref 写入,同型排查仅此一处漏
- 两修均 246 绿+build 成功;顺带修 journal 三条错位条目(M1/M2/S13 开档)按时间序归位(教训:append-only 账本别用脚本 Sort 做行级手术)
- 待用户重启复验:阶段视图头部布局+右键新建 AI 绑定全流程

## [2026-11-29 18:05] 会话续: 用户复验报 P22——视频播放没声音,已修
- 根因:/studio/api/file 不支持 HTTP Range(恒 200 全量),浏览器 video 无法 seek+读不到尾部 moov/音轨元数据→静音(B 站下载 MP4 常例);元素层无 muted 排除
- 修复:file 端点补 Range 支持(206+Content-Range+Accept-Ranges+区间流,坏头回退全量),无 Range 全量也补 Accept-Ranges+Content-Length;+2 例测试,fakeReq 测试基建补 headers
- 复核:248/248 绿+build 成功
- 待用户重启复验:视频播放有声音+进度条可拖

## [2026-11-29 18:40] 会话续: 用户复验报 P25——胶囊遮挡 DSH 右缘按钮列(含侧边栏展开),已修
- 探查:CDP 9222+node22 内置 WebSocket 写 DOM 探针(temp/dsh-probe.mjs)实锚——胶囊=插件自己的 .studio-switch(right:14px 占 x1292-1426),宿主右缘按钮列 x1384-1434(侧边栏展开/工具等)被正压
- 修复:.studio-switch right 14→64px 左移让出宿主按钮列;探针复核胶囊新位 x1242-1376 与宿主列零重叠(留 8px)
- 复核:0 fail+build 成功;排查通道沉淀=DOM 位置类问题 CDP 探针程序化实锚
- 待用户重启复验:胶囊不再压侧边栏展开按钮

## [2026-11-29 19:00] 会话续: P25-2 胶囊落点定案——用户拍板「顶栏下方」,定 top:158px
- 首版 top:87px 被探针打回:宿主右缘工具列纵向延伸到 y150(x1398 actions),87px 处胶囊(x1292-1426)与 actions(x1398-1422,y126-150)交叠
- 终版:top 158px(宿主列底 150+8)+right 14px——与顶栏(≤79)/右缘列(≤150)纵横向均零交叠,顶栏下专属空带;CDP 探针两轮实测支撑(顶栏 bottom=79 实锚)
- 249 基线+build 成功;待用户刷新复验


## [2026-11-29 19:10] 会话续: 开发进度盘点落账——S11/S12/S13 全完成 + P19~P28 复验修复十项
- **代码状态**：S11(M1~M4)/S12(N1~N3)/S13(T1~T3) 全部开发完成并逐一 lead 复核；累计 249 插件测试 + 504 python 测试全绿，dist 585KB
- **未入库**：S12+S13 开发 + P19~P28 复验修复（plugin/dsh-studio、.em 账本）全部在工作区未 commit——待用户复验通过后分批入库
- **P19~P28 十项修复**（均有问题根因记录）：软飞坐标 / 浮层头部 / 右键新建绑定 / 视频无声(Range) / 容器卡缩放 / 系统打开降级 / 胶囊避让 / 删除撤销+连线重连 / 容器解散复活 / TDZ 崩溃
- **排查通道沉淀**：CDP 9222 + node22 WebSocket 探针（DOM 坐标/异常捕获）两件套脚本落 temp，崩溃与布局类问题可程序化实锚
- **胶囊落点（P25-3 进行中）**：用户截图红框指向「对话/轨迹 tab 行下方空白带」，正在按探针实测坐标重定位
- 下一步：收尾胶囊定位 → 用户复验 → commit → /em verify s11/s12/s13 → 归档

## [2026-11-29 19:20] 会话续: P25-3 胶囊定位落地——用户红框=「对话/轨迹 tab 行正下方」
- 用户全景截图红框指向 tab 行下空白带;探针实测:标题行 bottom=79、tab 行(对话 x298/轨迹 x356) bottom=115、红框逻辑位 x≈567-733
- 定位:top = chrome-top+92px(tab 行下 17px) + left:46% + translateX(-50%) → 1440 宽下胶囊占 x595-729 正落红框区;右缘宿主工具列(x1384+)完全避开
- dist 构建产物已核验含新规则(position/top/left/transform);249 绿+build 成功
- 注:探针读到 y198/x1292 为旧加载态,用户刷新后生效
- 账本同步:state.md 重写(45/50 行,当前步骤=P19~P28 复验修复轮)、journal 补进度盘点条目(修复一次误替换 P25-2 标题的账本事故)

## [2026-11-29 19:30] 会话续: P25-4 用户反馈「太下太大」→ 胶囊上收+缩小
- 用户截图反馈:胶囊位置偏下、体积偏大(比 DSH 自己的 tab 显眼)
- 调整:top chrome-top+92→**+46px**(y≈86-112,与对话/轨迹 tab 行同带,不再悬在行下方);尺寸 高28→24/字号12→11/padding 16→12/胶囊padding 3→2
- 249 绿+build 成功;dist 规则原文核验(top+46px/left46%/transform);待用户刷新看效果

## [2026-11-29 19:40] 会话续: P29 胶囊难看→降重量改单图标钮(用户征询设计意见)
- 用户问「是不是不好看」——诚实答:不好看,三毛病=①撞名(胶囊写「对话」而左边就是宿主「对话」tab)②外来感(深色药丸塞进纯文字+下划线的宿主 tab 行)③挤位(把「轨迹」右侧 … 菜单顶开)
- 改法:双词胶囊→单图标切换钮 24×24(对话视图 ▦=进工作台 / 工作台视图 ←=回对话,title 提示);位置保持 top+46px/left46%
- 249 绿+build 成功;待用户刷新看观感

## [2026-11-29 19:50] 会话续: P30 图标版仍不合格→改纯文字按钮+空白带居中
- 用户反馈:「不知道是什么」(▦ 语义不明)+「视觉上还是感觉不居中」
- 改法:①文案直白化——对话视图**「打开画布」**/工作台视图**「← 对话」** ②去壳——无背景/无边框/无阴影,12px 灰字+圆角 6px hover 微底,hover 亮字,贴近宿主 tab 文字观感 ③位置:left 46%→**60%**(header 空白带视觉中心:tab 右端≈x420 与右侧图标簇≈x1300 的中点≈x860=60%),垂直与 tab 行同基线
- 249 绿+build 成功;用户仍不满则走 A 方案(彻底移出 header,画布工具栏内放返回钮)

## [2026-11-29 20:00] 会话续: P31 用户定调——恢复双词胶囊但「样式要好看+居中」
- 用户澄清:「不是…还是之前的好,不过样式要改好看且居中」→ 恢复「对话|工作台」双词分段控件
- 视觉精修:磨砂分段控件(半透明深底 .82+blur8+细边 .09+双层柔影)、选中块=浅色渐变实底(#f7f8fa→#e6e8ec)+深字#16171a+内高光、未选=灰字#9aa0a6 hover 提亮、过渡 .15s;尺寸收敛(按钮 h22/字号11.5/padding12/胶囊 padding2)
- 居中:left 46%→60%(header 空白带视觉中心:tab 右端≈x420 与右侧图标簇≈x1300 的中点≈x860),垂直与 tab 行同基线
- 249 绿+build 成功;待用户刷新看观感(不满意则继续微调或走 A 方案)

## [2026-11-29 20:10] 会话续: P31-b 胶囊居中修正——60%→50%
- 用户反馈「不居中」;复盘:60% 是按「tab 右端↔右侧图标簇」几何中点算的,但视觉基准应是**内容面板/窗口中心**（聊天面板中心≈715 逻辑 ≈49.7%）
- 修正:left 60%→**50%**(translateX(-50%) 真居中),垂直基线不变(y≈86-110);dist 核验 left:50%
- build 成功;待刷新复验
## [2026-11-29 18:55] 会话续: 用户复验报 P26 双问题——删除撤销+连线重连,已修
- 删除撤销(务实版):最近 20 步内存栈,Ctrl+Z 恢复(清墓碑+加回+persist);覆盖四删除入口;输入框聚焦不抢键;完整 undo 留后置池
- 连线重连:xyflow v13 onReconnect 内建拖端点换目标;旧组合进边墓碑防回流+新组合清墓碑放行;两端亮脏点+persist
- 键位浮层补 Ctrl+Z/拖端点两行;249 绿+build 成功
- 待用户重启复验:误删后 Ctrl+Z 恢复/连线拖端点重连

## [2026-11-29 18:40] 会话续: P28 插件崩溃无入口——TDZ 重演(M2 同型),已修
- 用户重启后插件崩,入口没了;CDP 崩溃探针(temp/dsh-crash-probe.mjs)抓实锤:Cannot access 'Ke' before initialization
- 根因:P26 撤销栈块(snapshotDeletion/undoDelete)插在 deleteEdgeById 后,而 onEdgesDelete/onNodesDelete/deleteNodeById(声明在前)的 deps 立即求值 snapshotDeletion→TDZ;**M2 真凶同型第二犯**
- 修复:撤销栈块上移到首引用者之前(声明 L324<首引 L346 断言核验);249 绿+build 成功
- 规则升级:canvas.jsx deps 引用新符号时声明块必须在全部引用者之前,写完即断言声明序;崩溃探针脚本沉淀(temp/dsh-crash-probe.mjs)

## [2026-11-29 18:45] 补账: P27 容器解散后复活——已修(与 P28 同批交付)
- 用户复验报:解散容器后又出现(2s 轮询回来);根因=dissolveContainer 移除容器节点没记墓碑(mergeCanvas 并集并回;P16 删除复活家族第三例)
- 修复:dissolveContainer 对被解散容器记 deletedNodesRef 墓碑;249 绿+build 成功(与 P28 修复同构建)
- 待用户重启复验:插件恢复挂载(入口回来)+解散容器不再复活+Ctrl+Z/连线重连/容器缩放等累积项

## [2026-11-29 18:20] 会话续: 用户复验报 P23——容器不能缩放/卡内重叠/卡片不能拉宽,已修
- 修复:①全卡型右下角缩放把手(横向改 data.cardWidth,graph 双侧 round-trip 非默认不落盘,卡根 style 覆盖 CSS 默认宽) ②GroupNode 右下角把手横纵向改 node.style.width/height(容器尺寸往返链路早已在,补 UI 入口) ③拖动中 resizeNodeLocal 只改本地,松手 commitCanvas 一次落盘 ④把手自省式(mousedown 从 RF wrapper 取 data-id+实测宽高,调用点零参数)
- 复核:249/249 绿(+1 round-trip)+build 成功
- 待用户重启复验:容器拉大后视频卡不再重叠、卡片拉宽内容自适应

## [2026-11-29 18:35] 会话续: 用户复验报 P24——「在系统中打开」报宿主不支持,已修
- 根因:openInShell 动态 import('electron') 拿不到 shell 直接 503,无降级;pick_file/pick_directory 同款写法能用是因为有 PowerShell 降级链,M3 新写时漏配
- 修复:electron shell 不可用降级 explorer /select,"路径"(spawn detached)——打开目录并选中文件;登记围栏不变;测试断言 503→200 同步
- 复核:249/249 绿+build 成功
- 待用户重启复验:右键「在系统中打开」→ 资源管理器打开并选中文件

## [2026-11-29 19:10] 会话续: 用户复验报 P29/P30/P31——连线端点抓不住/框选 Delete 无效/视频产物没有挂到 AI,三连修
- P29 根因(CDP DOM 探针实锤):重连锚点在 DOM(r=10 flow px 随缩放),52% 缩放屏显抓取半径 ~5px+无任何视觉提示;用户抓到的是端口把手=起新线不是重连 → reconnectRadius 10→24(canvas_keys 单一来源)+hover 橙色圆环显形+onConnect 同 pair 防重
- P30 根因(xyflow v13 getElementsToRemove 源码实锤):以 onBeforeDelete 返回值为准,DELETABLE_TYPES 漏 artifact/group → 框选产物/容器 Delete 全哑;hover 🗑 却能删=口径漂移 → artifact 进可删集+容器随删=解散语义(node.selected 区分显式选中/自动带入,未选成员解放回绝对坐标,两端都活的边保留)+产物右键补「删除」
- P31 根因:挂回菜单 when 绑 annotatable(批注口径)顺带藏掉媒体产物 → 新 hangable 口径(一切产物+镜头卡),批注/对比仍守文本口径
- 复核:249/249 绿+build 成功;CDP 刷新页面复核新 bundle 已装载(edgeupdater:hover 规则进 CSSOM)
- 待用户复验:抓连线端点外圈橙色圈拖到别的卡=重连;框选(含产物/容器)Delete 可删(Ctrl+Z 可撤);视频产物右键有「挂回原 AI/挂到新 AI」

## [2026-11-29 19:45] 会话续: 用户复验报 P32/P33——镜头卡不能删/分节名逐卡重复太吵,两连修
- P32 根因:镜头卡被当「脚本管理一等公民」全域保护,实际只是逐字稿映射卡(摘卡不动画稿,episode 档案在 host 侧) → shot 进 DELETABLE_TYPES+deleteNodeById 放行+ShotNode 挂 🗑+右键删除换掉禁用提示;复制仍不给;墓碑+Ctrl+Z 覆盖
- P32 顺带修正 P30 真删集口径:一版跟着 xyflow 扩大集走(不看 selected)会「只删容器带走全部成员」→ 改为真删集只认显式选中节点,未选中成员解放保命
- P33:卡头分节名剥离时间区间+12 字截断(sectionShort),全文进 tooltip;「未设计」占位 14px→4px 瘦身
- 复核:249/249 绿+build 成功;CDP 刷新复核新 bundle 已装载(design-empty 瘦身规则进 CSSOM)
- 待用户复验:镜头卡 hover 🗑/右键删除/Delete 键均可删(Ctrl+Z 可撤);卡头只剩「R01 第 1 拍·冷开场」短分节(悬停看全文);未设计收成一行


## [2026-11-29 21:00] 会话续: 分发准备——P19~P33+账本入库（4 commits）+好友分享包就绪
- 测试基建修复:capture 子进程钉 UTF-8 stdio+utf-8 解码成对(管道缺省跟 GBK locale 走,复现实锤:子进程 reconfigure utf-8 输出 UTF-8 字节→父 GBK 解码 reader 线程崩 stdout=None;失败面漂移 13→6→0=编码随机性非代码回归),504+249 双绿
- 入库:f7248de 测试基建/60f77e4 P29~P33 插件修复/d5ded23 账本/e976394 好友安装说明
- 分享包:%TEMP%\dsh-studio-share.zip(418KB,71 项,顶层 dsh-studio/+好友安装说明.md,零 node_modules——host 零第三方依赖+client 单文件已验证);解压模拟安装:node --check 全过+manifest 完整
- 待办:好友装回反馈;上 npm/市场索引等好友轮反馈后再说

## [2026-11-29 21:45] 会话续: /em new S14 立项——插件发布管线（服务器私域+审核门禁），R0~R3 全程确认落盘
- R0 四问：私域=半开放（匿名读，URL 私发不加 token）/审核=硬门禁+可疑逐条复核/接入=npm.embedai.top 域名 https（备案已下）/服务器=阿里云轻量 2核2G Docker 现成（vault 卡《服务器密钥与配置速查》实锚，frps/RustDesk 同机）
- R1 方案 A 选定：Node 发布命令（同栈零新语言）+ docker-compose（Verdaccio+Caddy 自动 https）；B 手动发布违反门禁拍板、C GitHub Actions 杀鸡用牛刀
- R2 拆分：S14-A release.mjs+敏感规则表+单测 / B deploy 件 / C 真发+端到端 / D 好友接入+vault 沉淀
- 产物：features/S14-release-pipeline/{plan,README,status.json} + state/README/journal 同步

## [2026-11-29 22:30] 会话续: S14 全子步骤落地（goal: 完成S14）——A/B/D 完成，C 差 DNS 一步
- S14-A release.mjs 审核门禁: pack→tarball 全文扫描（hard 9+文件名 2/suspicious 7 条数据驱动规则表）→硬命中拒发（命中点遮蔽不回显密钥）/可疑逐条 --allow→publish→好友指引; build 新鲜度门（src 比 dist 新拒发）; 7 单测+256 全绿; 真实包扫描零误报
- 实锚三发现（vault 卡过时处）: ①服务器 80/443 已被宿主 nginx 占（umami 2 周前上,卡没记）→ 放弃 Caddy,复用 nginx+acme.sh,Verdaccio 只听 127.0.0.1:4873 ②npm 子域 DNS 无记录（embedai.top 主域 A 正常）③服务器有 aliyun CLI 但未配凭据→DNS 加记录留给用户（控制台两步）
- S14-C 踩坑实录: max_users=-1 时 PUT /-/user 对已存在用户也 409（token 路线全断）→ 改 npmrc _auth=base64(user:pass) Basic 认证（htpasswd 插件直校验）; 发布经 ssh 隧道端到端成功: 0.2.0 入源/元数据+engines 正确/重复发布 409 版本保护/凭据轮换（诊断中 token 暴露过→已换新）
- 交付: deploy/{docker-compose,verdaccio.yaml,nginx-npm.conf,部署SOP}+docs/好友接入.md+scripts/{release.mjs,sensitive-rules.json}（commit 71605be）
- 待用户: 阿里云 DNS 加 npm A 记录→跑 SOP 第 3~4 步（acme 签证+nginx reload）→https://npm.embedai.top/ 即活

## [2026-11-29 22:50] 会话续: S14 全链闭环——npm.embedai.top 公网 200，0.2.0 可从源安装
- DNS 生效（用户加 npm A 记录）→ 激活三坑连过: ①服务器 dig@223.5.5.5 不通改系统解析 ②acme.sh 非交互 PATH 找不到→全路径 /root/.acme.sh/acme.sh ③webroot 404→本机惯例 root 是 /var/www/acme（api/derp 同款）+先装 80-only 验证 vhost 再签（完整 vhost 没证书 nginx -t 都过不了）
- 证书: Let's Encrypt ECC（acme.sh cron 自动续期）; npm.conf 完整 vhost 激活; 公网验证: 本机 npm view dsh-studio --registry https://npm.embedai.top/ 元数据正常
- 用户侧实锚「卸载后入口还在」: profile package.json 的 dsh.profile.bundles 已无 dsh-studio（卸载生效,host 热卸载→画布 PUT 405=静态处理器接管）; 入口残留=页面已加载的 client 代码,刷新即消; node_modules Junction 是安装残留（已清,不影响源安装同名包）
- 发布凭据终态: 服务器 /root/.verdaccio-publish-pass（明文,600）+ /root/.verdaccio-basic（base64,600）; 本机 ~/.npmrc _auth 行; 401 拦匿名写/409 版本保护实测

## [2026-11-29 23:00] 会话续: S14 收尾——好友安装 404 根因修复（Verdaccio 挂 npmmirror 上游）
- 现象:添加插件对话框 pnpm add dsh-studio --registry=本源 → ERR_PNPM_FETCH_404 dsh-synapse（还有 ds-harness-remote/@deepseek-ai/dsh-subagent-* 全 404）
- 根因:插件管理器安装=在 profile 目录跑 pnpm add --registry=本源 → 整棵依赖树从本源重解析（profile 的公共依赖也要走本源），而 Verdaccio 当初省资源没挂上游 → 非自有包全 404
- 修复:verdaccio.yaml 加 uplinks npmjs→registry.npmmirror.com（北京快）+ packages proxy: npmjs;本源已有的 dsh-studio 本地优先不受影响;容器 restart 后逐包验证全 200（含公网路径）
- 教训:私有 Verdaccio 只服务自有包的前提是「安装命令只拉自有包」——DSH 插件管理器的安装语义是整树重解析,上游必挂

## [2026-11-29 23:20] 会话续: P34 网页产物一等渲染（0.2.1 发布）+ 同名占位包钉死
- 用户问「html 没法渲染吗」:HTML 产物一等支持落地——artifact_kind html 扩展名硬推断/MIME text/html/卡片 iframe 实时限高渲染（sandbox 无 allow-scripts,纯样式页安全）/图片卡限高 420px+点击大图浮层;256 测试绿;发 0.2.1 入源（公网 Basic 认证发布走通）
- 新发现:公共 npm 上 dsh-studio 名字被占（dushaobindoudou 0.0.1 占位包,2026-08）→ 上游开启窗口拉包时把别人的版本混进本源元数据（latest 仍正确 0.2.1）;处置='dsh-studio' 包名钉死无上游（verdaccio packages 精确匹配优先 '**'）,未来别人的高版本不会再混入;storage 里已合并的 0.0.1 记录为历史噪音,不影响安装解析（latest 兼容版=0.2.1）
- 待用户:插件面板更新 dsh-studio → 0.2.1 → 刷新画布:大图卡已限高,html 产物卡（如刚登记的「站点预览 · HTML 实时渲染版」）实时渲染

## [2026-11-29 23:40] 会话续: /em new S15 立项——画布粘贴+更新推送浮条，R0 三问+方案 A+三子步确认落盘
- R0 三问:粘贴素材落 01_素材/剪贴板（时间戳防重,事后整理到…）/文字粘贴→便签卡/更新推送=画布浮条+面板引导（不做静默更新——插件不能静默改自己）
- 方案 A:client paste 分流（file→host upload 上传建素材卡/text→便签;输入框聚焦不拦截;20MB 上限）+ host POST /studio/api/upload（raw body+x-filename,复用 import-asset 骨架）+ update-check.js（registry latest vs /studio/api/info 版本,1h 缓存）
- 拆分:S15-A 粘贴链路 / S15-B 更新浮条 / S15-C 真机验证+0.3.0 发版
- 背景:私域源 npm.embedai.top 已闭环（S14）,更新自检 fetch 匿名可读;发新版后 registry 版用户面板可见「更新可用」+画布浮条双通道提醒

## [2026-11-29 23:55] 会话续: S15-A/B 落地 + 0.3.0 发布（C 用户实测中）
- S15-A 粘贴链路: host POST /studio/api/upload（raw body+x-filename 头,落 01_素材/剪贴板/<时间戳>_<安全化名>,-n 防重,20MB 上限 413,文件名安全化防穿越）+ client 画布 paste 分流（输入框聚焦不拦截;file→上传建素材卡/http(s) URL→网页链接卡/纯文字→便签卡,落视口中心）;4 单测
- 新增网页链接卡（LinkNode）: URL 粘贴或工具条「+ 网页」→ iframe 实时预览;跨站 X-Frame-Options 拒嵌不可探测→卡面常驻「浏览器打开/复制链接」兜底;graph.js link kind 往返（url 非空才落盘）
- S15-B 更新自检: update-check.js（REGISTRY_URL 常量+latest 对比 isNewerVersion+1h 缓存 localStorage）;画布右上浮条「🆕 x.y.z 可用」→去更新引导面板（关=本会话不再提示）;2 单测
- 0.3.0 发布: 门禁扫描零可疑→公网入源;262/262 测试绿
- 待用户: 插件面板更新到 0.3.0→重启→三项粘贴实测（截图/URL/文字）

## [2026-11-29 23:59] 会话续: P35 插件详情页上线（0.3.1 发布）——面板标题/描述/图标/使用文档/每版更新日志
- 用户诉求:详情页还是 README 里程碑流水账,要每版本更新说明+使用方法
- 机制实锚(dsh-doc plugin-details):meta.detail 指向包内文档,DSH 详情页读的是**该版本包里**的文档→每版更新说明的正确姿势=发布时更新包内 DETAIL 文档的更新日志章节;已做成 release.mjs 硬门禁(缺本版条目拒发,2 单测)
- 交付:locale/{zh,en}.json(meta.title/description/detail)+docs/{DETAIL.zh.md,DETAIL.md}(快速上手/功能速览/键位/FAQ/更新日志 v0.3.1~v0.2.0)+icon.svg 原创(画布节点连线主题,明暗主题可读);package.json exports+files 补 locale/icon
- 验证:14/14 门禁测试绿;真发 0.3.1;公网 tarball 拉包核验三件全在且内容正确
- 教训:发布细节文案写 webroot=/var/www/html 想当然→服务器惯例是 /var/www/acme;详情页 URL 简写 /-/包/-/子路径 不适用子目录文件,验证要走 tarball 实拉

## [2026-11-30 00:05] 会话续: P36 工具条常驻「⟳ 检查更新」按钮（0.3.2 发布）
- 用户画布备注「没有检查更新的相关功能」:原设计浮条只在有新版时出现,平时零入口确实找不到
- 修复:工具条尾部常驻「⟳ 检查更新」按钮（opacity 0.75 低调）——点击强查（force 绕过 1h 缓存）,已是最新/发现新版都 notify 明确回话;发现新版时亮浮条;悬停 title 显示当前版本号
- 顺带实测确认:S15 粘贴全链路走通（用户截图备注粘进画布→连 AI→处理,素材落 01_素材/剪贴板）;0.3.0 的「+ 网页」按钮和 HTML 实时渲染卡都在用户画布活了
- 0.3.2 发布（门禁含更新日志校验,263 测试绿）;待用户面板更新后点按钮实测

## [2026-11-30 00:15] 会话续: P35 详情页用户实锚 ✓ + 「已是最新」误报诊断
- 用户三截图确认:P35 详情页全部生效（工作台画布（Studio）中文标题/描述/图标/更新日志渲染/版本检查区/来源信息 dsh-studio@0.3.1）
- 用户报面板 00:07 重新检查=「已是最新版本」,但私有源 packument 实测 latest=0.3.2（全六版在列）→ plugin-manager 侧检查缓存/时序误报（源没问题;此前「钉死后只剩 0.2.x」是我在 0.3.x 发布前的检查快照,误判）
- 待用户:面板再点一次「重新检查」→ 应显示 0.3.2 更新可用 → 更新重启 → 工具条「⟳ 检查更新」出现;若面板仍误报,卸载重装（源上包完好）

## [2026-11-30 00:20] 会话续: P37 处理请求瘦身（0.3.3 发布）——用户指出画布处理包裹信息量随素材线性膨胀
- 病灶:【图卡】画布其余节点逐个列标题(上限20)+【既有产物清单】全量逐条(25+条)——每次处理都全量注入,素材越多包裹越肥,与 studio_get_canvas 按需查询理念自相矛盾
- 修复:其余节点→一行类型统计+指路;既有产物→最近 5 个+统计+更早指路(sourceArtifactId 流程不变,更早 id 用工具查);本路输入/链上位置/资产包保留
- 效果:包裹大小 O(全部节点+全部产物)→O(本路输入+统计行);263 测试绿(5 处断言同步新口径);0.3.3 发布

## [2026-11-30 00:30] 会话续: P38 检查更新失效根因修复（0.3.4 发布）
- 用户实测:0.3.2 上点「检查更新」发现不了 0.3.3/0.3.4
- 根因排查:CORS 头实测有（Access-Control-Allow-Origin: *）/engines 三版完好→排除;真凶=**页面安全策略（CSP/协议源）拦 client 跨域 fetch 私有源**——fetch 抛错被 update-check 静默吞掉返回 null→checkUpdateNow 把 null 当「无更新」回「已是最新」
- 修复:host 加 GET /studio/api/latest-version 同源代理端点（fetch packument 只回 latest,10s 超时）;client checkForUpdate 走同源端点;失败返回 {failed:true} 且按钮明确回话不再装「已是最新」;5 单测（成功/端点报错/相等/纯函数）
- 发布:0.3.4（266 测试绿→门禁→公网）;教训:静默失败是 UX 大敌——「查不到」必须和「没有」区分回话

## [2026-11-30 00:45] 会话续: P40 本机 profile 直升 0.3.4（绕过面板误报）+ 好友 0.0.1 占位剔除
- 好友机器装到 0.0.1（公共占位包）实锤:pnpm add 无版本号解析受客户端 metadata 缓存/边路影响——服务端怎么钉都管不到;已从源元数据物理剔除 0.0.1（versions 只剩真七版,latest 0.3.4）,任何客户端解析不再见占位包;好友保底=对话框输 dsh-studio@0.3.4 带版本直取
- 本机面板误报「已是最新」绕过:DSH 运行时自带 pnpm（load_workspace_dependencies 给路径,与宿主同版本同 store）在 profile 目录 pnpm add dsh-studio@0.3.4 → 3.5s 装成（系统 PATH 的 pnpm v11 store 不匹配会拒,要用运行时 pnpm）;profile 依赖行=0.3.4
- 待用户:重启 DSH → 画布 0.3.4（工具条「⟳ 检查更新」按钮出现）→ 点它应回「已是最新版本 v0.3.4」→ 三项粘贴实测

## [2026-11-30 00:55] 会话续: 手动安装后遗症（重启后 plugin-manager 报「没有声明组合包」）诊断与处置
- 现象:重启后 plugin-manager 对 profile 里 0.3.4 报「没有声明组合包」，但包文件实锚完好（name/version/dsh.bundle.patch/cordis.patch.yml/dist 全在,实体目录非链接）
- 根因:我此前用运行时 pnpm 手动绕过面板装包——plugin-manager 安装台账里没有这次安装,重启后按「未知包收编」路径校验走偏;属我绕过面板的后续,非包问题
- 处置:让 plugin-manager 走自己的正规流程——面板「卸载」→「添加插件（自定义地址 https://npm.embedai.top/ → dsh-studio）」;源侧已剔除 0.0.1（latest=0.3.4）,添加即得 0.3.4
- 回退:源码树误改名（@embedai/dsh-studio@0.4.0）已回 dsh-studio@0.3.4（用户裁定名字不改）
- 教训:profile 的安装/更新必须走 plugin-manager 正规通道（面板或其 CLI）,手动 pnpm add 会造成台账分裂

## [2026-11-30 01:05] 会话续: P39 检查更新 404 修复（0.3.6）——误改名轮的第二处漏网
- 现象:0.3.5 上点「检查更新」toast「检查失败： HTTP 404」（P38 的失败明确回话生效了,不再装「已是最新」——修复本身工作正常）
- 根因:私有源日志实锤——请求路径=/@embedai%2fdsh-studio（误改名 scoped 包,上游 npmmirror 无此包→404 透传）。「回退改名」轮只回退了 package.json 的 name/version,漏了 index.js 的 REGISTRY_PACKUMENT_URL
- 修复:URL 指回 dsh-studio;发 0.3.6
- 教训:**改名类操作必须全局 grep 旧名**（package.json 一处回退≠回退完成,常量/引用/文档分散多处）

## [2026-11-30 10:00] 会话续: 插件下载量统计上线（个人网站 /stats 页）
- 需求:插件下载数统计到个人网站
- 实锚:个人站=Hexo 静态站+已有 stats.json 聚合体系（/opt/embedai-stats/update-stats.sh 每 10 分钟 cron 直查 umami postgres）;/stats 看板页 fetch /api/stats.json（nginx 同域直出）
- 实现:①update-stats.sh 追加 verdaccio 日志统计段（tarball GET=真实安装 27 次/packument GET=被查看 3 次/今日安装,数据源 /opt/verdaccio/data/verdaccio.log）②stats.json 加 plugin 字段 ③/stats 页加「📦 插件下载」展示块（累计安装/今日/被查询+安装指引一行）
- 教训:scp/ssh 瞬断频发（本会话 4 次）——远程写文件后必须 grep 校验回读;nginx 无 Host 头的 127.0.0.1 验证会打到默认 vhost,带 Host 头才准
- 待验证:真实第三方安装产生 installsToday>0;Hexo 重部署会覆盖 stats/index.html（需把该文件纳入 Hexo 源或排除清单——后置）

## [2026-11-30 13:50] 会话续: P41 「本轮对话」抽屉弹到屏幕右下角与卡脱节（0.3.7 发布）
- 用户画布截图报「这个本轮对话为啥跑到右边了」:点卡上「本轮对话 ▸」,抽屉出现在窗口右下角,与发起卡隔着半个屏幕
- 根因:C2 设计时 .mini-drawer 写死 position:fixed right:18px bottom:64px（视口 dock,与点哪张卡无关）——功能在、归属感为零,多卡同开还会叠在同一处
- 修复:抽屉锚定发起按钮（anchor=按钮右缘/顶缘视口坐标;右+12px 优先,放不下翻左,双向夹紧进视口;useLayoutEffect 实测尺寸,消息异步到货高度变化后重测;anchor 缺省退回原 dock）;几何抽纯函数 computeDrawerPosition + 5 单测（271 绿）;顺带修 useDismiss 点外关闭与按钮 click toggle 打架成「关不掉」（350ms 时间戳闸）
- 发布:0.3.7（扫描门禁过,registry latest 实锚 0.3.7）;待用户面板更新复验

## [2026-11-30 13:55] 会话续: 工作方式变更——bug 批量反馈批量修（用户裁定）
- 用户原话:「接下来我会一致反馈bug,你统一记录然后统一修,不要来一个修一个」
- 新协议:报 bug 只记录进 .em/bug-queue.md（Bxx 编号+现象+初诊,不动代码不发版）→ 用户喊「统一修」→ 一批一个版本一次发布;P41（0.3.7 抽屉锚定）是即时修模式的最后一个

## [2026-11-30 14:10] 会话续: B1 即时修（用户点名「现在修」跳出批量队列）AI 最终回复自动落画布（0.3.8 发布）
- 用户纠正理解:「不对,是要推一个文本元素上去,把 AI 的最终回复」——不是卡上展示,是最终回复自动落成画布文本产物卡连发起卡
- 实现:client processAiNode 发送成功登记 pendingReplyPushRef（目标会话→{nodeId,promptAt}）;2s tick 双保险判空闲（snapshot.running+readConversation().running 均 false）→本轮最后一条 assistant=最终回复→POST /studio/api/push-reply;host 与工具 text 分支同款落盘+登记+画布连线,2s 轮询自动并屏
- 边界:运行中不打扰/没开口继续等/会话失效放弃/端点失败重试;镜头卡「发给 AI」暂不挂（整期会话链路,批量扩展点）;双保险防早推（中途 tick 抓到空闲瞬间不推中间消息）
- 验证:push-reply 端点 2 单测,全套 273 绿;0.3.8 发布,registry latest 实锚;待用户面板更新实测

## [2026-11-30 14:35] 会话续: B2 即时修「一句需求发几千字包裹」（0.3.9 发布）+ 一次任务理解反了
- 教训先记:用户发来的【图卡】包裹是在**演示 bug**,我却当成任务真去开浏览器填飞书表——识别信号:总要求里的任务与「插件开发会话」角色不符时应先确认;ego 空间已退,表格零改动（添加记录按钮 disabled 点击失败反而避免了误操作）
- 根因（B2）:①文本类输入全文内联无上限②资产包五段教学材料全量随包③固定段叠加——一句需求膨胀几千字
- 修复:compactTextBody 阈值内联（≤600 全文;超出 240 字预览+字数+指路:产物/素材→读 rel 文件,便签/文本→studio_get_canvas,host 摘要补 sticky/text 节点 text 全文字段补齐读取通道）;资产包渲染砍术语表/该连的图（数据保留可恢复）;意图优先行压缩
- 验证:275 测试绿;0.3.9 发布实锚;批量模式继续,队列清空

## [2026-11-30 18:25] 会话续: S24 一期前的分支策略（用户裁定）
- 用户定:`feature/dsh-studio` 为**正式版本分支**（0.3.x 发布线,媒体功能与 bug 队列修复都在它上面走）;新开 `feature/canvas-core` 承载能力编排画布开发（S24 一期 EM 能力包试点起）
- 期约:一~三期在 canvas-core 分支做加法（卡种注册表/EM 适配器/kb 能力/palette）,零碰媒体现有功能;四期媒体并入才动媒体代码,且「只开 [media]=现行 Studio」体验不变
- 现有自媒体连续性:朋友装的 0.3.x 与私有源 latest 不受影响;正式分支随时可发版;canvas-core 稳定后再考虑合并回正式线
- 后续:bug 队列 B3/B4/B5 在正式分支走「统一修」;一期开工前树干净（0.3.11 = 0d9a47a）

## [2026-11-30 18:55] 会话续: S16 计划落盘（画布核心一期：EM 能力包试点+kb+palette+阶段推荐，中档 R0-R2 确认）
- 起因:S24 评估验收后用户开工一期（/em new，feature/canvas-core 分支）;方案依据=S24 报告八章（引用不重讨）
- R0 两问:①范围=全量一期五件套（EM 只读卡+卡种注册表+kb-mcp 注册+知识卡回链+palette v1 拖挂与能力显示+阶段推荐 v1,M~L;用户点破 kb 已是 MCP→kb 部分收缩为注册+知识卡落画布）②同画布混排（EM 卡落现有 Code 画布,不引入空间机制;用户追加聚合优先约束——常驻仅 1 张项目卡,禁止全量铺卡）
- R2 拆分 S16-A~E:A 注册表接缝+client 跨插件 spike（S24 ⑧.3 首件事）→B EM 只读适配器（/studio/api/em/*+项目卡聚合+下钻）→C kb 注册+知识卡回链→D palette v1+/studio/api/packs+拖挂+能力组 chips→E 阶段推荐 v1+验收;依赖 A→B/C/D→E,2.5~3 天
- 下一步:执行 S16-A → /em verify s16-a

## [2026-11-30 19:05] 会话续: 需求记录盘点（用户问「其的几个需求有记录吗」）
- 全量对照确认:散落需求全部有账可查——S24 后置项（EM 写路径/空间机制/媒体包化/L3 市场索引）在 report.md 分期;B3/B4/B5 在 bug-queue.md;B1 扩展点（镜头卡链路推送）在 journal;P23 残留与四阶段资产包在 state.md 后置池;Hexo 覆盖风险在 EM 仓库 journal
- 补记一个语义缺口:S16-E 用户原话是「内置**或者**推荐」技能/插件/MCP——一期只交付推荐标记,**自动挂载（内置）深度留验收时定**,已在 plan.md S16-E 标注开放项
- 分支策略/合并时机在 journal 分支策略条目;n8n 划界（不做触发器/DAG）在 S24 报告 ⑧.3 与 §②

## [2026-11-30 19:20] 会话续: S16-A 完成（子 agent 开发）
- 交付 1 卡种注册表接缝:新建 client/src/node-registry.js（NODE_TYPE_DEFS 每卡种一条 {kinds,toFlow,toDoc},toDoc 返 null=不落盘;NODE_TYPE_BY_KIND=kind→def Map）;graph.js deriveFlow/flowToCanvas 的 if/else 链改查表（未命中保留 unknown/rawNodes 兜底）,voice/script_card 合并特例与 flags/agentPreset 后处理一行未动;nodes.jsx 末尾追加 NODE_COMPONENTS 组件表（视图层,.jsx 与纯 JS 数据层分文件——node --test 解析不了 JSX）;canvas.jsx 组件字面量改 `const NODE_TYPES = NODE_COMPONENTS`。行为零变化,round-trip 逐字节一致
- 交付 2 spike 结论:DSH client 插件=共享模块表注册 lazy factory(id=包名,React 不重装,非基线依赖走 dsh.client.external);UI 贡献走 slots.inject(owner 塌缩即销毁恢复即重装);官方同款先例=uiConversation.events.register()+conversation.chat.node 槽位按 kind 贡献渲染器(Conversation 管摆放)。**二~三期拆包=核心画布暴露卡种注册 API+槽位(复刻该模式),EM/媒体包 slots.inject 贡献卡种工厂;host 侧各包本就是独立插件自带 webServer,零新机制**。未验证(如实):自定义 slot props 契约/第三方自持 slot key 需运行时 cordis_inspect_list/query(本会话无此工具);多插件 bundle 加载顺序对注册时序的影响。详见 .em/features/S16-canvas-core-p1/s16-a-spike.md
- 对一期意义:一期不拆插件(EM 适配器=核心插件内部模块),node-registry.js 接口形态与未来 slots 注册同构,届时迁移是搬家非重构
- 验证:基线与改后均 275 测试全绿(graph.test.js 往返凭证),npm run build 成功(73 modules,dist/client.js 601.46 kB);账本 done=["A"],substep→S16-B

## [2026-11-30 19:40] 会话续: S16-B 完成（子 agent 开发）
- 交付 1 解析层:新建 lib/em_summary.js——readEmSummary(emCwd) 聚合摘要 {title=目录末段,current=当前步骤行原文,steps=features 表[{id,name,status}]按出现序,blockers=阻塞段未勾选项,decision=决策段首条原文};宽容行解析（段标题两种命名「最近关键决策/最近 3 条关键决策」都认,空段/坏行/残缺表给空值不炸）;缺 emCwd/相对路径→InputError(400),目录不存在/无 .em/state.md→EmNotFoundError extends NotFoundError 带 notFound:true(404);features README 缺失→steps=[] 不炸;纯 JS 可单测
- 交付 2 端点:GET /studio/api/em/summary?emCwd=（加在 canvas-graph 之后）→ {ok,summary};围栏**不限定项目目录内**（EM 项目本来别处）,但必须绝对路径且存在;canvas-graph 视图补 em_project/em_step 中文标签与标题口径（项目卡=emCwd 末段,步骤卡=S<N>）
- 交付 3 卡种:node-registry.js 注册 em_project/em_step 两条 def（data 只存 emCwd/stepId,摘要活取不落快照）;nodes.jsx 加 EmProjectNode（标题/当前步骤一行/步骤 chips=S<N>+状态截断/阻塞徽章黄底「⚠ N 项待办」/决策行）与 EmStepNode（名称/状态徽章/所在目录,找不到给「步骤不存在」）,共用 useEmSummary hook（mount+每 pollTick fetch /studio/api/em/summary,刷新期保留上一份好数据,失败态「读取失败+重试」）;graph.js DELETABLE_TYPES 放行两卡种（只读映射卡可删不动 .em）;NODE_WIDTHS 补 340/260;style.css 蓝系 em-* class（复用 node-card/artifact-retry 体系）
- 交付 4 交互:canvas.jsx 工具条「+ EM 项目卡」（pick-directory 选目录→summary 端点试读校验含 .em/state.md 才建卡,失败 notify 原因）;context 加 addEmStepCard(emCwd,stepId)——项目卡右侧 planNodeRightOf 落位建步骤卡,同项目同步骤已建过→定位不重建,走 applyNodes+persist+墓碑通用机制
- 验证:284 测试全绿（基线 275+新增 9:解析/端点/registry round-trip/可删集,test/em-summary.test.js 临时 fixture 零个人路径）;npm run build 成功（73 modules,dist/client.js 609.42 kB）;真 EM 目录运行时验证:当前步骤/chips 含 S21~S24/阻塞徽章/决策行全出真实数据（待宿主画布流线复验）;账本 done=["A","B"],substep→S16-C

## [2026-11-30 20:00] 会话续: S16-C 完成（子 agent 开发）
- 交付 1 kb-mcp 注册（配置型 MCP bundle，官方 mcp-bundle.md 模板格式落 profile）：bundle 在 profile 的 kb-mcp/（package.json+cordis.patch.yml+icon+locale+docs，patch=insert @deepseek-ai/dsh-mcp-client, serverName=kb, transport=stdio, command=绝对路径 python, args=-m kb.mcp_server, env.KB_VAULT=vault 绝对路径, failOnStartupError:true）；注册=profile package.json dependencies 加 @local/kb-mcp link:+dsh.profile.bundles 列表加同名+pnpm-lock importers 镜像一行（复刻 relay-quota-badge 的 link: 模式）+node_modules/@local/kb-mcp junction。**路径全部只在 profile 配置里，media-review 仓库零个人路径**。启动命令实测：`python -m kb.mcp_server`（kb 已 pip 装进全局 python 用户 site-packages，pyproject 另有 kb-mcp 脚本入口但不在 PATH）——stdio 探针 initialize+tools/list 实测通，**7 工具**返回：search/read/note/review/status/skills_promotable/promote_skill（比任务书说的 5 个多：status/skills_promotable/promote_skill 是后加的）
- 交付 2 vault 布局发现（只读调查 config.py/store.py/card.py/frontmatter.py+真实 vault 验证）：vault 发现顺序=--vault > KB_VAULT 环境变量 > cwd 逐级向上找 .kb/ > 用户配置 ~/.kb/config.toml 的 vault 键；卡=.md 文件（frontmatter 一层键值+正文一级标题），提议在 <vault>/.kb/inbox/*.md（status:提议，AI propose 落这），转正卡在 <vault>/<cards_dir>/*.md（默认 09_知识卡，真实 vault 即此），冻结区 history_dirs（默认 08_快捕，真实 vault 有约百张旧快捕卡）；origin 是一层小字典内联写法 `origin: {project: media-review, step: S10}`（真实 vault 实锚）；旧状态映射（沉淀/成熟→生效中、快捕/待确认→候选）随解析层一起移植
- 交付 3 解析层拆两文件（client bundle 不能含 node 内建——vite 对 node:fs externalize 运行时炸）：lib/kb_cards.js 纯 JS 零 import（parseFrontmatterText 宽容 key:value+行内注释/引号/BOM/坏行跳过、parseOrigin 各形态统一 {project,step,raw}、canonicalStatusOf 旧状态归一、parseKbConfigText 最小 toml（非法目录丢弃回默认）、planKbLandings 感知落卡规划纯函数、lastSegmentOf）；lib/kb_vault.js node 端 IO（resolveKbVault 三路发现=URL 参数>KB_VAULT>KB_CONFIG 或 ~/.kb/config.toml，全空→KbNotConfiguredError 400「kb 未配置」不炸；listKbCards(vault,{since}) 扫 inbox 不递归+cards/history 递归、隐藏目录跳过、mtime 升序上限 200；readKbCard 围栏=拒绝对路径/../段/非 md，realpath 后必须落在 realpath(vault) 内——symlink/junction 越界也堵死；KbNotFoundError 带 notFound:true 与 em_summary 同惯例）。**vault 全程只读**
- 交付 4 端点+卡种+感知落卡：GET /studio/api/kb/recent?vault=&since= → {ok,vault,cards:[{file,title,status,origin,mtime}]}（vault 回显供 client 存指针）、GET /studio/api/kb/card?vault=&file= → {ok,card:{...body 截断 1200}}；node-registry.js 注册 kb_card def（data={vault,file} 指针不存内容）+nodes.jsx KbCardNode（绿系 kb-*，useKbCard 活取 hook 与 useEmSummary 同款：mount+每 pollTick，title/status/出处行 origin project·step/正文限高，失败态重试）+api.js fetchKbRecent/fetchKbCard+graph.js DELETABLE_TYPES 放行 kb_card+canvas-graph 标签「知识卡」标题=文件名主干。**无创建入口（本期只做感知落卡）**
- 交付 5 感知落卡：canvas.jsx 2s 轮询链路挂 30s 节流检查（pollTick 驱动+busy 闸+拖拽中跳过+画布无 em_project 卡不发包）→ /kb/recent?since=检查点 → planKbLandings（origin.project 命中画布 emCwd 末段才落；origin.step 命中同项目 em_step 连步骤卡否则连项目卡，EM→知识卡方向；同 file 已落卡幂等跳过）→ planNodeRightOf 落 EM 卡旁+连线+persist+notify；检查点=本轮 max mtime 存内存（刷新重置=重查最近 30 分钟窗口）；kbDismissedRef 会话内记手动删过的卡（落卡 id 每次新生，节点墓碑拦不住回流，按 vault+file 记名——刷新即忘回退重查窗口语义）
- 验证:307 测试全绿（基线 284+新增 23：parseOrigin 各形态/frontmatter 宽容/状态归一/toml 非法值丢弃/planKbLandings 命中与幂等/listKbCards since 过滤与坏文件跳过/readKbCard 截断与穿越全拒（含 junction 越界）/resolveKbVault 三路与未配置 400/端点 fakeCtx 直调/registry round-trip/可删集）；npm run build 成功（74 modules，dist/client.js 616.67 kB，产物含 kb_card 无 node 内建）；真实 vault 只读实测：listKbCards 扫出 110 张（含旧快捕），唯一带 origin 卡 `origin:{project: media-review, step: S10}` 解析正确；账本 done=["A","B","C"]，substep→S16-D
- 生效条件与未验证（如实）：①kb-mcp 五工具（实为 7）需**重启 DSH** 后新会话生效——cordis 组合树在启动时装配，本会话不能自证；profile 注册已按 @local/relay-quota-badge 同款 link+junction 模式三处对齐（package.json/bundles 列表/lockfile），bundle patch YAML 实测可解析、junction 可读，但组合器实跑未验证（dsh CLI 不在 PATH，app.asar 内无法直跑 --dump-config）②画布感知落卡需画布上有 EM 项目卡+host 进程可见 vault 配置（KB_VAULT 或 ~/.kb/config.toml——当前两者都没设，真实 vault 走端点验证时用 URL 参数直传；生产生效建议设其一）③30s 内自动落卡端到端未在真实画布流线复验（宿主侧复验项）

## [2026-11-30 20:20] 会话续: S16-D 完成（子 agent 开发）
- 交付 1 扫描层:新建 lib/packs.js——listPacks({projectCwd,globalRoot?}) 官方包恒在（official:media 媒体包=本插件自身/official:em EM 包=S16-B 卡种能力,内置无目录）+本地目录包扫描:项目 <cwd>/.canvas-packs/*/pack.json + 全局 ~/.dsh/canvas-packs/*/pack.json（通用约定路径,home 展开在调用时做;globalRoot 仅测试接缝）;pack.json 清单 {name,description,skill?}——宽容解析:BOM/空白先剥,坏 json/空文件/非对象清单/无 manifest 目录/隐藏目录一律跳过不炸,name 缺失回退目录名,skill 非空才透传（S16-E 阶段推荐声明位,本期不消费）;每包 {id,name,description,source:'official'|'project'|'global',dir},id=<source>:<目录名>（官方与本地永不冲突）,组内按 id 排序输出稳定,顺序官方→项目→全局;projectCwd 缺失/相对/目录不存在→项目级静默缺省不炸
- 交付 2 端点:GET /studio/api/packs?cwd=<项目目录> → {ok,packs,skills}（加在 kb/card 之后）;cwd 宽容（缺失/坏目录不 400,只回官方+全局）;skills 原样复用 BUILTIN_SKILLS 现成清单（8 项,每项 {id,label,hint},label 即挂载显示名——任务书说 {id,name},以既有清单 label 口径为准,palette 对 {id,name} 形态也兼容）;package.json build 链补 node --check lib/packs.js
- 交付 3 palette 面板:新建 client/src/palette.jsx（portal 到 body+fixed 定位,复用 conv-bind 浮层体系;点外/Esc 关闭照 CanvasShortcutsPanel 自写——需排除工具条开合按钮本身,否则 mousedown 关一次 click 再 toggle 立刻重开）;工具条「🧩 能力」按钮开合;三组列表:官方包/项目包/全局包（空本地组不渲染）+技能组,每组项含名称/描述/来源徽章（内置/项目/全局）/「挂载」按钮;每项预留 recommended?: true 渲染位（⭐,S16-E 阶段推荐接口,本期数据恒缺省不显示）;底部指路行写自建包放置路径;选中一张 AI 卡后各项出现「挂载」,无选中只浏览
- 交付 4 挂载交互:最小版点挂（真拖拽后置）——包→data.attachedPacks 数组幂等去重;技能→data.attachedSkills 数组（任务书给的回退选项「直接写 data.attachedSkills 数组」,未走 conv.skill 绑定向导——绑会话语义留 S16-E 定夺）;走 patchNodeData 通用通道（合并 data+persist 落盘）,重复点击「已挂」置灰;palette 打开时 fetchPacks 重扫（.canvas-packs 新放包点开即现）
- 交付 5 round-trip+组包注入:node-registry.js ai def 补 attachedPacks/attachedSkills（attachedIdsOf 清洗:非字符串/空串滤掉,全空省略字段——doc 侧与 RF 侧双向非空才写,清空落盘不残留）;assembleAiNode 反查清单（挂载 id→packs/skills 字典取名称/描述/提示,清单缺该 id（包目录已删）静默跳过）传 buildAiNodePrompt 新参 attachedPacks/attachedSkills;capabilityLinesOf 注入:技能段之后每包一行「【能力包】<name>：<description>」（无描述省略冒号段）+挂载技能每项一行「【技能】处理本任务时可用技能 <id>：<hint>」,结构化/扁平两条路径都注入,位置都在【技能指令】之后、输入块/素材清单之前
- 交付 6 AI 卡能力组显示:卡头 node-head 下新增 .ai-caps 行——挂载技能 chip（紫,🧠+技能尾段）+kb chip（固定显示「🔎 kb」,绿系对齐知识卡,title「AI 可查询/记录个人知识库」——S24 v2 定调 kb 是每个 AI 自带）+attachedPacks 每包一枚 chip（紫系,🧩+包名,超 12 字截断,title 全名+描述,清单缺 id 回退 id 显示）;现成 conv-skill chip（绑定会话的技能,点击换绑）原样保留在 conv-row
- 交付 7 kb 未配置提示:palette 打开时 fetchKbRecent 探一次,错误含「kb 未配置」→ 黄色提示行「kb 未配置：设置 KB_VAULT 环境变量或 ~/.kb/config.toml 后重启」（S16-C 发现的现状如实呈现;其他网络/服务异常不误报成未配置）
- 验证:317 测试全绿（基线 307+新增 10:test/packs.test.js——官方恒在/项目级好包坏包/全局级与同名单独成包/宽容参数/packs 端点 200 与 skills 复用/cwd 缺省与坏 cwd 不 400/ai 卡 attachedPacks+attachedSkills round-trip/缺省空数组坏项字段省略/prompt 结构化路径注入位置断言/扁平路径+无挂载零注入+坏项跳过;fixture 全临时目录零个人路径）;npm run build 成功（75 modules,dist/client.js 626.40 kB）;账本 done=["A","B","C","D"],substep→S16-E
- 未验证（如实）:真拖拽挂载本期未做（任务书明示后置）;挂载→prompt 注入端到端需真实画布发起一次「处理」在输入全貌浮层核对（client 逻辑链路已通,宿主侧复验项）;palette/kb 探测依赖 host 进程的 KB_VAULT 或 ~/.kb/config.toml（当前本机未设,palette 会如实显示未配置提示）

## [2026-11-30 20:30] 会话续: S16-E 完成（子 agent 开发）——A~E 全过待用户验收
- 交付 1 阶段推荐声明:lib/packs.js 官方包清单加 recommendStages——media=['research','cards']（对标/调研+镜头设计）,em=[]（无阶段语义,空数组=暂不推荐）;本地 L2 包 pack.json 同名字段宽容透传（数组滤非字符串项+trim 去空,非数组/滤完全坏/空数组一律省略不设键——与不声明同义,匹配侧对缺字段宽容）
- 交付 2 推荐匹配纯函数:lib/stage_packs.js 导出 recommendedPacksOf(packs,stageKey)——recommendStages 含 stageKey 即命中,返回命中条目保持传入序;stageKey 空串/非串=无活跃阶段恒空;packs 非数组/条目 null/非对象/声明坏形全跳过;文件零 node 依赖,client bundle 可 import（palette 与 bridge 共用一个口径,不犯 packs.js 的 node:fs externalize 禁区）;活跃阶段 key 复用既有 activeStageKeyOf（STAGE_PACK_ORDER 先者,storyboard/publish 等包外阶段不参与推荐）
- 交付 3 palette ⭐ 徽章:canvas.jsx useMemo 算 activeStage 传 CapabilityPalette 新 prop;palette 按 recommendedPacksOf 推导命中 id 集——命中项渲染 pal-rec 预留位 ⭐（title「本阶段推荐」,沿用现成样式）且排组内最前（Number 比较稳定排序,其余项相对序不动）;不命中不显示;技能项 recommended 渲染位保留（阶段推荐 v1 不含技能）
- 交付 4 组包提示行:buildAiNodePrompt 新参 allPacks（能力包全量清单）/activeStage——命中推荐包每包一行「【阶段推荐】当前阶段建议使用能力包 <name>（<description>）」追加在【阶段资产包】段之后、【回写定位】之前;已挂载的推荐包行内不带引导（挂载事实由【能力包】行承担,不重复——单测断言「【能力包】媒体能力包」全文只出现一次）;未挂载的附「——尚未挂载，可在画布工具条「🧩 能力」面板挂载到 AI 卡」引导;结构化/扁平两条路径同注入,assembleAiNode 发送与全貌 rebuild 两次组装同参（stageKey 按 episodeRef.current 现算,palette 用 episode prop useMemo,同吃 activeStageKeyOf 口径）
- 交付 5 整体验收清单:新建 .em/features/S16-canvas-core-p1/hvr.md（按 S24 hvr 表格式）——6 条全 ⬜ 待用户回填:①注册表零回归（275→322 全绿+build）②EM 聚合仪表盘+下钻③kb 注册（重启 DSH 后 kb 七工具）+感知落卡回链④palette v1 三组+挂载+chips+prompt 注入⑤阶段推荐 v1（⭐+组包提示行）⑥spike 结论与 S24 ⑧.3 一致;每条带核对方式（宿主侧前提如 KB_VAULT/真实 EM 目录写在核对方式里）
- 验证:322 测试全绿（基线 317+新增 5:test/packs.test.js——官方包 recommendStages 声明/本地包 pack.json 透传各形态/recommendedPacksOf 命中不命中宽容/prompt 注入命中带引导+不命中零注入+无阶段无包零注入/已挂载行不带引导+【能力包】行不重复+位置在资产包段后）;npm run build 成功（75 modules,dist/client.js 627.43 kB）;账本 done=["A","B","C","D","E"],stage→verifying,substep 保持 S16-E
- 待验收（宿主侧）:hvr.md 六条走查——①跑测试+build+画布日常操作②+EM 项目卡选本仓目录③重启 DSH 验 kb 工具+设 KB_VAULT 后落卡④palette 挂载+浮层注入行⑤调研/cards 阶段开 palette 看 ⭐ 与【阶段推荐】行⑥读 spike 对照 S24 报告

## [2026-11-30 22:55] 会话续: 部分统一修 B5+B7 两分支落地（0.3.12 发布）
- 用户点名:「大纲的和对话/工作台的现在改,其它的先不改,两个分支都改一下」——首条部分统一修指令
- B5/B11:ArtifactTextPreview 接划选四件套(选区字符偏移→composer,target 同 stage-view 产物批注)+未决高亮(markSegmentsOf 对位校验,重叠降级只显列表)+「💬 批注×N」列表入口;host 批注 POST 加引文锚定模式(大纲类产物无 Rxx 表格,exact 字符偏移透传跳句号校验,仅限 artifactId 非空)——「发给 AI」链路验证已有(annoNote)未重复开发
- B7:胶囊 fixed 定位+pointer 拖拽(4px 阈值,纯点击不捕获防按钮失灵)+localStorage 记忆(dsh-studio.switchPos)+clampSwitchPos 纯函数三处夹紧;缺省居中无感升级
- 两分支:正式分支 41f6c40(288 绿)+canvas-core cherry-pick 3c4c491(335 绿;dist 生成物冲突按重建解法,账本各自独立 commit)
- 发布:0.3.12(registry latest 实锚);待用户:面板更新复验(大纲卡划选批注/胶囊拖动);队列剩 B3/B4/B8/B9/B10

## [2026-11-30 23:05] 会话续: 0.3.13 热修——B5 复验反馈「多行选区划选批注全跳」
- 用户实测 0.3.12:大纲卡划选三行标题,批注条出来但标记全跳(「没有输入内容的地方直接跳掉了」)
- 根因:quote 存规范化文本(normalizeQuote 换行压空格+截 120),markSegmentsOf 对位拿规范化 quote 从原文 start 切同长度逐字比——多行选区原文含换行,长度/内容必然错位→任一条 null 整批降级(一票否决放大)
- 修复:markSegmentsOf 改空白不敏感对位——构建正文规范化视图+原文位置映射(posMap),视图里定位 quote 后映射回原文真实区间高亮(换行差异/截断都不再跳);语义放宽为尽力而为:单条对不上只跳它自己,重叠仍整批降级;旧 8 断言全过(真不存在的 quote 仍 null),新增 3 断言(多行选区映射回原文/截断命中/单条失败不连累)
- 两分支:正式分支 9b11182(291 绿)+canvas-core cherry-pick e09c2db(338 绿,dist 冲突重建解法);0.3.13 发布实锚
- 待用户:面板更新 0.3.13,重划三行标题验证高亮落上

## [2026-12-01 00:15] 会话续: 0.3.14 热修第二轮——quote 全量不截断（用户录屏实测 0.3.13 仍「大段划选高亮不全」）
- 用户录屏（OBS 14s,ffmpeg 抽帧逐帧看完）:大段划选 400 字跨空行点「评」提交动作完成;截图确认已更新 0.3.13（「已更新后是最新版本 v0.3.13」toast）——即 0.3.13 的空白不敏感对位生效了但**高亮只落前一小段**
- 第二层根因:quote 存储仍截 120（ShotNode 口播旧口径）——划 400 字存前 120 字,对位再准高亮也只能落前 120 字的跨度
- 修复:normalizeQuoteFull（压缩空白去首尾不截断）给产物预览划选专用;ShotNode 口播划选保持截 120 旧口径;markSegmentsOf 对位引擎天然支持任意长度;测试 292 绿(新增数百字跨空行完整高亮断言——过程中自己踩了「测试没 import 新函数」与「quote 恰好 100 字>100 断言失败」两个坑)
- 两分支:正式分支+canvas-core 6ae40ff(339 绿,dist 冲突重建);0.3.14 发布实锚
- 待用户:面板更新 0.3.14,重划大段验证完整高亮

## [2026-12-01 00:25] 会话续: 0.3.15 真凶修复——「四个按钮一个有用的都没有」（用户澄清:根本没有输入窗口）
- 用户澄清:不是高亮问题——划选后四件套按钮出现,但**点任何按钮都没有输入窗口**,一个有用的都没有
- 真凶:AnnotationComposer/AnnotationListPanel portal 到 document.body,不在预览 boxRef 子树——预览自身的 useDismiss 把点按钮判成「点外」→ onClose() **整个预览连输入界面一起被关掉**;镜头卡没这行为(卡无点外关闭)——解释了「镜头卡好使、大纲卡不行」
- 修复:①annotate.jsx 两个浮层根节点打 data-anno-portal 标记 ②ArtifactTextPreview 弃用通用 useDismiss 改自定义 dismiss(点预览内/标注浮层内都放行,Esc 照旧关预览)
- 0.3.12/0.3.13/0.3.14 三轮修的高亮是真实存在的另一层(空白不敏感对位+全量 quote),但用户从未走到那一步——点按钮即关
- 两分支:正式分支+canvas-core 629a55a(339 绿);0.3.15 发布实锚
- 待用户:面板更新 0.3.15 → 划选 → 点「评」应出现输入框 → 输入确认 → 高亮落上(0.3.14 引擎)
- 教训:portal 组件+宿主 useDismiss 的组合是「点外关闭」的隐形坑;用户说「按钮没用」时先查按钮点击后的存活链路,别只盯数据链路

## [2026-12-01 00:35] 会话续: B12 即时修（用户点名「画布上新增镜头/调整镜头顺序」）——Rxx 精确映射迁移,批注设计跟内容走
- 机制:插入/上移/下移都是 episode.script.rows 数组操作,操作直接算出旧 no→新 no 精确映射,按映射一次性迁移设计卡键/W3C 批注句号/画布镜头卡 id——无指纹无歧义
- 数据层 lib/script_ops.js 纯函数:applyScriptOp(insert-after/up/down,含 createdNo+startRemap 句号映射;unchanged/error 返回不 throw)+migrateRemap(cards 键换/批注句号跟内容/旧扁平 rxx 兜底,不 mutate 入参);关键发现:现行 W3C 批注锚的是 selector.start 句号不是 rxx 字段,迁移靠 startRemap
- host POST /studio/api/script/op:乐观 rev 写 episode(rows/cards/annotations 一起),syncShotNodesForOp 按映射改画布镜头卡 id+rxx+边 from/to+遗留 positions+容器 members,insert-after 补建新卡(planShotNodes 参照行右侧碰撞口径,cards 无键自然「未设计」);**md 不回写明示**:工作态改动不回写 episode.script.mdPath 源 md,重导入 md 会覆盖(回执 note 带提示)
- client:镜头卡右键三项(插入/上移/下移,首末行置灰,锁定卡不显示);插入走 StudioInsertShotDialog 迷你浮层(口播必填+画面可选,conv-bind 观感,失败保留可重试);成功后本地改名镜头卡+边引用+墓碑对齐(防 mergeCanvas 并集语义把 in-flight 轮询快照里的旧 id 卡/边回流成双份——不这么做 2s 轮询并屏会永久留脏边),toast 明确回话
- 验证:test/script-ops.test.js 13 条(11 纯函数+2 端点),全套 305 绿;npm run build 成功(顺带把 lib/script_ops.js 加进 build 的 node --check 清单)
- 口径提醒:成品段(deliverable)卡 rxx 不在本次迁移范围(遗留占位卡,无活创建路径);待用户复验插入/调序全链路

## [2026-12-01 01:40] 会话续: 统一修批次全清（9 条 + B12 搭车）→ 0.3.16 发布实锚
- 用户裁定批量模式首启（「完成问题修复，要派遣zgant」）：lead 派子 agent zgant 执行，5 项口径先拍板——B13=「点发送后 AI 没反应」/B14 write_card 硬拒绝/B16 下拉换绑 conv.skill（attachedSkills 版待 canvas-core 并入）/B4 全卡型两轴/直接发 0.3.16
- 发现基线事实：B12 代码已在树（d3f5fef）但 0.3.16 从未发布（package.json 与 registry 都停 0.3.15）——本批搭车一次发布
- zgant 交付（正式分支 4 commit：7ea2587/9798ea2/9dd45b3/b3603b5）：B3 双击+右键重命名+打包命名框；B4 两轴缩放 cardHeight 全链路；B8 根因=工具 cwd 回退「会话列表第一个」→三级归属（header.cwd 官方口径优先）；B9 容器体实色+跨容器边降噪（自动布局未做）；B10 saneCoordOf 护栏（单一溢出源未实锤，如实）；B13 CDP 实锤整期会话未绑定静默回退→发送必 toast+目标明示行；B14 四条规格全落（import 不推进/stages advance 端点+侧栏按钮/prompt 阶段边界/write_card 硬拒绝）；B15 设计块划选批注+批注带引文进 prompt；B16 全貌浮层技能下拉换绑
- 验证：基线 305 绿 → 328 绿；build 成功（dist 622.95 kB）；registry latest 0.3.15→0.3.16 实锚；rule-scan 零硬命中零可疑
- canvas-core 同步（lead）：B12（d3f5fef）首次 cherry-pick + 批修 4 commit 重放；6 处源冲突手解（S16-D 组装与 B16 skillArgFor 融合/bridge 阶段边界+阶段推荐并存/import 区合并/包长 NODE_WIDTHS 并行/artifacts 包长/em_summary+kb import 并存）；375 测试全绿 + build 成功（649.40 kB）
- 教训：①PowerShell 里 [char]*int 不可用、Select-Object -First 截断管道会吃掉 git 退出码——脚本化用 python，git 状态看 status 不看 exit 猜 ②cherry-pick 重放前先查依赖缺口（9dd45b3 引用 B12 产物，先补 d3f5fef 才不炸未定义引用）

## [2026-12-02 14:05] 会话续: 统一修批次二（B17+B18）→ 0.3.17 发布实锚
- 画布 ai16 反馈两条入队（B17 截图：逐句批注口播/画面/分镜三列只读要可编辑；B18 便签：元素不能复制粘贴）——用户喊「修复」启动统一修；口径两项拍板：B18=推荐卡种口径（便签/文本/AI 可复制 AI 不绑会话；素材/产物=同 rel 引用副本；镜头卡不给）/直接发 0.3.17
- 数据面入队前实锚：分镜列=cards[rxx].design（截图与 cards.R01.design 逐字一致）、口播列=rows[].voice（用户实已在迭代 voice 靠批注换稿绕路）；host 无文字编辑端点（仅 script/op、script-blocks、stages/advance）
- zgant2 交付（正式分支 d36581c/88d1146/d68bab5）：B17=row-edit 端点（乐观 rev 409 带最新对齐/design 写卡 source='human' 不推进阶段）+三列双击/铅笔行内编辑（Esc/点外取消 Ctrl+Enter 提交，仅本期稿可编辑）+乐观上屏+episode 直推即时并屏；B18=clipboard.js 白名单序列化（AI 清绑定/镜头卡容器拒复制/位置双存）+Ctrl+C/V（内存+localStorage 双写跨刷新、自定义 MIME 与截图/网址/文字粘贴链路共存）+右键复制/粘贴+duplicateItem 退役
- 验证：基线 328 绿 → 347 绿（row-edit 7 + clipboard 12）；build 成功（632.01 kB）；registry 0.3.16→0.3.17 实锚；rule-selfcheck 全命中
- canvas-core 同步（lead，worktree 流程）：3 commit 重放仅 style.css 一处冲突（S16 palette 块与 B17 sv-editable 块并存），394 测试全绿 + build 成功（658.46 kB）；canvas-core 提交 5453095/99c7a80/b7b4b8f
- 教训：①git switch 携带暂存改动+多命令单行流程连坑三次——账本同步一律走「临时 worktree+同字节文件」隔离路径（本次一次过）②入队/收账等账本操作前先跑一致性断言（占位行唯一/条目未存在），防止重复插入

## [2026-12-09 14:40] 会话: canvas-core 合并回正式线 → 0.4.4
- 用户点名「考虑另外一个分支合并进来」；先做只读分析再预演后执行：两分支自分叉点 414b18d 起 studio 36 提交 / canvas-core 58 提交，大量修复双向 cherry-pick 同源（B5/B7/B10/B12/B14/B17/B18/B19/B22、dev.8≈0.4.3）；worktree 分支 dsh-ec0786fa-c7a6 为无关历史（S11 时代 shoot 面板），不在合并范围
- 核心障碍：P40/P41 把同一目录改成不同名（plugin/dsh-deepboard vs plugin/dsh-deepboard-dev），直接 merge-tree 预演 377 条冲突路径（rename/rename 两目录并存、无真三方合并）
- 方案：先在 feature/canvas-core 落对齐提交 bf3f064（git mv 目录 + dsh-deepboard-dev→dsh-deepboard / deepboard-dev/api→studio/api / 更新源回官方 npm / effect 标签 / cordis id + 摘 P41c dev 胶囊（app.jsx 文案 + style.css 四条 .studio-switch.dev 规则）+ index.js P41 注释改回 P40 口径 + README/DETAIL 开发线叙述改写），对齐后源码 477 绿（3 条 client_smoke 查未重建 dist 属预期）；临时预演 worktree/分支用完即清
- 合并：27 文件冲突（AA 9/UU 17/UD 1），88 文件自动合并；22 个取 canvas-core 侧、cordis.patch.yml 取 studio（- id: studio）、stages.js 接受删除（S17-C 单一来源进 workflow_packs.js）；人工 4 处——package.json（0.4.4 + 0.4.3 修好的 description 补工作流包/皮肤 + build 脚本取 canvas-core 含 S16/S17 新 lib）、bug-queue（B19/B20 取 canvas-core 完整版并保留 studio 跨分支引用行，B21 保留并标注 S17-A 已落地快赢）、DETAIL.zh.md（0.4.4 新条目补录 0.4.2/0.4.3 + 两边更新日志序列拼接，studio 折叠的 0.3.15 以下取 canvas-core 全文）
- 逐块核对结论：studio 侧冲突行零业务逻辑需搬运——style.css 19 行硬编码色已令牌化、B14 阶段边界→S17-D playbook 指路版、StagesSection→S17-C 阶段随包、crash_guards 为 dev.8 移植同款
- 验证：合并前 480 跑 477 绿（仅 client_smoke 3 条待重建）→ vite 重建 dist（85 模块 674 KB；esbuild TEMP 删除被拒的老坑用 .tmp-build 重定向 TMP 绕过；bundle 内 /studio/api×53、deepboard-dev 残留 0、--db- 令牌 509）→ **480 全绿**；package-lock 重生成仅 version 两行
- 遗留：本机 Node 22.16 < engines 22.19（EBADENGINE 警告，测试与构建均正常）；plugin/dsh-deepboard-dev/ 本机残留（仅 node_modules + .esbuild-tmp，用户决定是否删）；发版 npm 未做（用户未明确要求）
- 教训：①跨分支大合并先 merge-tree 预演量化再动手，命名对齐这一步能把「不可合」变「可合」②「哪边是超集」用「ours 冲突行是否出现在 theirs 全文」做差集验证，比逐块读可靠 ③PowerShell 单引号串里撇号写 ''、多行文本匹配前先查行尾（worktree 检出 CRLF）
