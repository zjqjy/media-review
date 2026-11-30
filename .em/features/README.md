# features 步骤索引

| 步骤 | 名称 | 状态 | 目录 |
|------|------|------|------|
| S1 | draft-workbench 大纲/脚本审阅修改工作台 | dev-done-e2e-verified（待归档） | `S1-draft-workbench/` |
| S2 | shoot-pipeline 定稿后拍摄计划链路 | ❓ 未知（289 单测绿+ego E2E+跨agent实测） | `S2-shoot-pipeline/` |
| S3 | cover-skill 封面子技能（oil-cover 移植+火山 API 化） | ❓ 未知（376 全绿+真实一期 E2E 三画幅验收+装位同步，旧 oil-cover 保留） | `S3-cover-skill/` |
| S4 | 工作台 2.0 人机交替制作枢纽（原 delivery-loop，返工重定义） | ❓ 未知（400 绿+真项目 dry-run+装位同步，待用户真实流线验收） | `S4-delivery-loop/` |
| S5 | 三区工作台+草稿读回（工作台 3.0：暂存/成果 zone+纯成果区草稿+读回拼回暂存） | ❓ 未知（435 绿 4 连跑+真渲读回 E2E，装位同步完成） | `S5-three-zone-workbench/` |
| S6 | publish 三平台自动发布子技能（ego 直驾 + SOP 教材化） | ❓ 未知（三平台 dry-run 全通+471 绿+装位同步，E 真发待用户） | `S6-publish/` |
| S7 | blog-gzh 发布后内容分发（博客图文教程+公众号存草稿） | ❓ 未知（19/492 绿+真一期 dry-run 全通+站点 220 绿+commit+装位同步；D 待扫码/E 待终审） | `S7-blog-gzh/` |
| S8 | video-shotcraft 实测（AI画面/动效调研：demo冒烟+真素材技能化→集成建议） | ✅ 已验收收录（shotcraft 纯动画方向；S10 motion 落地）· 已归档 `../history/S8-video-shotcraft-test/` | `../history/S8-video-shotcraft-test/` |
| S9 | video-talkcraft 实测（口播正解候选：预剪→字级时间戳→渲染） | ✅ 实测完成·用户裁定**不收录留档**（观感不合意；许可红线随不收录消解；9 条 Win 坑解法可继承） | `S9-talkcraft-test/` |
| S10 | dsh-studio DSH 原生画布工作台插件（全屏接管/点评闭环/多会话/技能选择器/回写 v2；contract v3 四向交互） | 🔄 contract v3 A/B/C 三批全落地（146 测试绿+p2p 90s 成片全流程实做，改动未入库待用户复验分批 commit）；P18 十项已拆 S11~S13 三步承接 | `S10-dsh-studio/` |
| S11 | P18-困难核：阶段感知交互层首期（阶段视图浮层+谱系递进链+右键菜单全量+shoot 原生读 episode） | ✅ 开发完成（M1~M4 全 done：192 插件测试+504 python 测试全绿，四个子 agent 串行交付 lead 逐一复核）· 待宿主真流线复验 → /em verify s11 → 分批入库 | `S11-stage-interaction/` |
| S12 | P18-中段：AI 画布感知契约（脏标记+现拉图卡/查询工具+阶段资产包/鼠标键盘重映射+死区修复） | ✅ 开发完成（N1~N3 全 done：228 插件测试全绿）· 待宿主真流线复验 → /em verify s12 → 分批入库 | `S12-ai-canvas-contract/` |
| S13 | P18-收尾：kind 修正（可提前热修）+ 预览登记表围栏 + 素材整理三层约定/工具/晋升制（音轨阶段已撤销） | ✅ 开发完成（T1~T3 全 done：246 插件测试+504 python 测试全绿）· 待宿主复验 → /em verify s13 → 分批入库 | `S13-p18-cleanup/` |
| S14 | 插件发布管线：服务器私域分发（npm.embedai.top + Verdaccio Docker）+ 发布命令审核门禁（敏感规则表硬拒+可疑复核） | ✅✅ 全链闭环（公网 200+0.2.1 入源+门禁发布命令；待好友实测+em verify） | `S14-release-pipeline/` |
| S15 | 画布粘贴（图片/文件→01_素材/剪贴板素材卡、文字→便签）+ 更新自检浮条（registry latest 对比+面板引导） | ✅ 完成（S15-A/B/C 已随 0.3.0~0.3.9 发布实锚；em verify 待补） | `S15-paste-and-update/` |
| S16 | canvas-core-p1 画布核心一期（EM 能力包试点+kb 注册与知识卡回链+palette v1+阶段推荐；方案依据 S24 报告） | 🆕 计划完成（S16-A 待执行；分支 feature/canvas-core） | `S16-canvas-core-p1/` |

<!-- 完成的步骤整目录由 /em result 提示 mv 到 history/（LIFECYCLE #8） -->
