# HVR — S11-stage-interaction

## 验证记录

### R3 用户真流线复验 M1~M4（2026-11-29，进行中）— 首个问题已修
- 走法：用户按 plan.md 验收脚本逐项走查（真机操作，lead 记录修复）
- 已发现：**P19 挂回副本「软飞」**——容器内产物右键挂回，副本 AI 飞到画布原点附近不在产物后面（根因：React Flow v13 容器子节点 position=相对父组坐标，client planNodeRightOf 与 host planArtifactNodes/planDerivedArtifactSlots/planShotNodes 三处落位拿相对坐标当画布绝对坐标用）
- 修复：client graph.js + host lib/artifacts.js 各加 `absPositionOf`（parentId 逐级上溯），落位全改绝对坐标口径，副本落根层（容器外递进链向右长）；新增 5 例容器场景测试
- 复核：197/197 测试绿 + build 成功（dist 562.53 kB）；详见 problem-log P19
- 待续：用户重启应用复验挂回落位；其余验收项（浮层逐句批注/批注自动带/diff 回滚/右键全量/素材回收剪辑交接）继续走查中
