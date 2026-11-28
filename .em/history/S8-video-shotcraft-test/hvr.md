# HVR — S8 video-shotcraft 实测（AI 画面/动效调研）

> 2026-11-08 实测 · 2026-11-23 验收收录 · 测试根 `D:\DeskTop\WorkSpace\Code\video-shotcraft-test\`

## 需求（回指）

video-shotcraft（17.7k★，Remotion AI 画面/动效 skill）Windows 本机两级实测，产出实测报告+集成建议，喂集成立项决策。背景：media 链路动效视频空白（ego 期 R02/R06 motion 任务挂起）。方案见 [plan.md](plan.md)。

## 验证（实际做了什么）

| 关卡 | 结果 |
|---|---|
| Demo 冒烟（手动驱动，清环境坑） | 模板 AiflPromo **36.22s/1080p/30fps/21MB** 渲染成功（约 3.5 分钟，系统 Chrome 方案），三帧抽检画质优秀 |
| Win 坑清单 | **4 坑全解**：GitHub 直连挂死→代理；ffmpeg→Remotion 自带+imageio_ffmpeg 兜底；官方 smoke_test 是 Mac 专属→自写 `win_smoke.py` 平替；⭐Remotion 浏览器下载器不走代理（16KB/s）→代理 curl 拉 zip+`place_headless.py` 落位（600 倍速差），新 Remotion 项目通吃 |
| 剪映导出（官方 `win untested`） | Windows 剪映专业版**三查全过**，风险实锤剪掉；单向加密/幂等重装/剪映须退出等规矩落报告 |
| 真素材技能化（自驱动验集成体感） | R06 三卡适配**一次跑通**：flying-words+list-reveal+before-after-scrub，15s/450f/7MB；镜头配方库 124 卡七件套文档是核心资产 |
| 实测报告 | [实测报告.md](实测报告.md)：能干什么/坑清单/口播链路差距六条/集成建议（含 talkcraft 对比） |

## 结果

- **两级测试全部通过**，用户看片后终裁定音（2026-11-08）：**talkcraft 不收录**（观感不合意，S9 实测后确认）；**shotcraft 纯动画方向收录**——本次验收正式落档该裁定
- **收录形态**：「只抽资产不改内核」——S10 立项 motion 子技能，内核=shotcraft 抽卡模式（单镜头/动效卡→纯动画素材挂 shoot 暂存区），坑解法三件套（place_headless.py/win_smoke.py/代理配方）随技能打包
- 价值不依赖 talkcraft 结论：坑解法+卡库资产+Win 验证全部可继承

## 遗留（不挡验收）

1. S10 motion 子技能立项/开发（收录的落地载体）
2. 真实成片前需补视觉 spec 输入（设计 tokens：字体/配色，本次回落系统字体栈）
3. Remotion 许可=个人/小团队免费 ✓（个人创作者无碍，已核）
