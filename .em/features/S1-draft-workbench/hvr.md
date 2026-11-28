# HVR — S1 draft-workbench

## 验证请求
- **H**（假设）: AI 初稿 md 进网页工作台后，逐块编辑+批注四件套+✨AI 清单的工作流可用且 md 保真
- **V**（验证）: ①unittest（round-trip 保真）②API 冒烟（open/save/409/CRLF）③ego 浏览器全链路 ④**用户真实试用（最终裁决）**

## 验证结果

### R1 单测+API 冒烟（2026-11-03）— 通过
- 65 单测全过（含 17 个 round-trip 用例：CRLF/围栏假信号/嵌套列表/前后空行）
- API：open/save/409 拦截/force/CRLF 往返全过

### R2 ego 浏览器全链路（2026-11-03）— 通过（揪出并修复 2 个真 bug）
- buildBlockTools 挂 DOM 前读 parentElement（打开即崩）→ 修
- 工具条按钮字混入 plaintext-only 块文本（Edge 必现污染）→ clone 摘工具条修
- 修复后：打开/块编辑写回逐字节核验/批注四件套/整块评论/旁车落盘/重开零 orphan/漂移 orphan 重锚/AI 清单复制 全过 + 截图验收

### R3 用户真实试用（2026-11-04）— 部分失败 → 详见 problem-log P2
用户反馈四项：①打开按钮无效 ②点击误操作打乱段落 ③改动无版本历史 ④悬停批注看不到内容。
判「部分失败」，进入返工；修复后 R4 复验。

### R4 修复后复验（2026-11-05）— 通过
- 引号路径打开 PASS；拖拽锚定（块不可拖/手柄可拖/工具条出沟不压正文）PASS；点击不重排 PASS
- 悬停批注卡片 PASS（类型+引文+意见全显）；快照列表 5 条+行级 diff（红删20/绿增20）PASS；回滚按钮全路径（确认框→写回→自动重载）PASS
- 同秒双快照 _N 序号防覆盖 PASS；快照名路径穿越防护 PASS


### R5 误操作二次修复复验（2026-11-05）— 通过
用户再报点点点乱序（P3，dataTransfer 空串→0 绕过 NaN 守卫 + 触控板微拖）。拖拽通道整体拆除后四断言全过：连点 10 块顺序不变、空拖拽 drop 免疫、块不可拖/0 手柄/dragstart defaultPrevented、↑↓ 按钮 54 块全存活。排序能力收敛为 ↑↓ 确定性操作。

### R6 工具条几何修复复验（2026-11-05）— 通过
P4：横排工具条 96px 压正文（P3 的 E2E 在 display:none 下量矩形，假绿）。竖排 left:100% 后几何断言通过：barLeft 767 ≥ blockRight 763、overlap=false、40px 全落装订沟。🗑 加确认。

### R7 真凶修复复验（2026-11-05）— 通过
P5：refreshBlockEl 的 insertBefore(next, 脱离DOM的old.nextSibling=null) 把下一块 append 到文档末尾——每次失焦/打批注触发。盘上数据复核从未损坏（纯显示层）。replaceWith 一行修后，按真实用户流（改字失焦/打批注/连改两块）四断言全过，文档末尾恒 51,52,53。