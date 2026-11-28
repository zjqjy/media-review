# S10 调研：AI → 画布结构化回写现成方案（2026-11-28）

> 方法：NINKCH/dsh-infinite_canvas v0.21.3（Apache-2.0）、ComfyUI、dsh-artifact v0.8.1（MIT）三仓库浅 clone 源码级研读；Flora/Weavy/Krea 走官方文档。全文报告见调研 agent 会话存档，本卡为设计决策摘录。

## 核心结论（三家互证）

1. 「AI 写内容、引擎管几何」权限切分（NINKCH NODE_PATCH_FIELDS 白名单）：AI 工具禁改 x/y/w/h/id/type，落位与连线由引擎 nextNodePos/语义选口兜底
2. 产物=逻辑引用，媒体永不进画布 JSON：NINKCH rel = projects/<pid>/<kind>/<assetId>.<ext> + assets.json 索引；ComfyUI 节点存 {filename,subfolder,type} 三元组——与本仓「canvas.json 只存布局与引用」红线同构
3. typed slot 字符串协议：ComfyUI RETURN_TYPES + NINKCH PORT_TABLE（端口 kind: text|image|video|audio，MULTI_INPUT_PORTS 多连入）——连线按 kind 校验/语义自动选口
4. 版本化三件套（dsh-artifact）：旧内容 mtime 命名 + flag wx 独占 + 字节相同跳过——与 deliverables 只追加同构
5. 会话归属（dsh-artifact）：产物入库带 sessionId——对应「AI 元素绑定会话」
6. 容器（Krea 先例 + React Flow v13 机制）：组=AI 作用域单元；v13 useOnSelectionChange → getNodesBounds+pad → group 节点 → changeParent(id, groupId) + extent:parent；组持久化存 data.members

## 落地蓝图：新工具 studio_write_artifact

- artifacts 数组多形态：{id, kind: text|image|video|audio|file|transcript, title, text?/path?, mime?, meta?}
- source {nodeId, session} 归属；placement: downstream（默认）| canvas | history；connect 自动连线；groupLabel 可选打包
- 落盘：<project>/deliverables/<turnId>/<artifactId>.<ext>（turnId 天然只追加）；视频旁挂 poster.jpg；canvas 产物节点只存引用
- 回写位置引擎算：发起 AI 元素右侧同行 + 语义选口 + 碰撞 28px 下移；AI 摆位逃生舱 studio_layout_node
- 预览：image img / video poster 优先 / audio controls / 未就绪骨架
- 容器：v13 changeParent 公式 + members 冗余；AI 绑定扩为可绑组作用域

## 待拍板
- placement 默认 downstream；产物节点下游+自动连线（不散落）
- fingerprint 幂等后置
