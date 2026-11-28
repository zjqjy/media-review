# S9-talkcraft-test — video-talkcraft 实测（口播动效正解候选）

> 状态卡：feature 目录的入口，`/em pi` 与 `/em stat -v` 扫描本行

| 字段 | 值 |
|------|-----|
| 状态 | ✅ 已交付+已裁定（2026-11-08 用户看片后裁定：**talkcraft 不收录**，集成方向改 shotcraft 纯动画；skill junction 已撤） |
| 档位 | 轻（S8 结论直接指定范围，用户口头确认「talkcraft 实测」执行） |
| 日期 | 2026-11-08 |
| HVR | `hvr.md`（verify 后存在） |

## 一句话目标
video-talkcraft 在 Windows 本机用真实口播录音跑通「预剪→字级时间戳→渲染」核心链路，出集成结论。

## 关键决策（≤3 条）
- [2026-11-08] 范围继承 S8 报告建议（冒烟+真素材两级），不重走 R0
- [2026-11-08] 真素材=主口播 73s 录音（00_口播），非 R06 文案（该录音只覆盖第1拍 3 句，比无独立音频的 R06 更真）
- [2026-11-08] 许可问题（PolyForm Noncommercial 商用需授权）挂起不阻塞测试，生产集成前用户拍板

## 产物清单
- `实测报告.md` — 四块结论+集成建议
- 测试根产物：`video-shotcraft-test\talk-s3\`（script/timestamps/预剪 EDL/remotion 工程）+ `talk-s3\remotion\out\talks3.mp4`（49.8s 成片）
- `video-shotcraft-test\tools\`（run_tc.py av shim / place_headless.py / ffmpeg shim）
