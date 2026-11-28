# S10 v2 实施计划：typed 产物回写 + 容器 + 项目目录组织（2026-11-28 用户拍板定稿）

> 状态：待实施 · 依据：research-writeback.md（NINKCH/ComfyUI/dsh-artifact 三仓源码级调研）+ 用户四项拍板
> 红线沿用：产物只许追加；canvas.json 只存布局与引用；AI 禁改坐标（引擎管几何）

## 1. 项目目录树（新建项目自动脚手架；旧项目不迁移）

```
<项目目录>/
├── .studio/            # episode.json / canvas.json（插件自管）
├── 00_口播/            # 逐字稿 md
├── 01_素材/图片|视频|音频/   # 实拍与收集素材（人放，素材节点可引用任意路径）
├── 02_AI产出/<轮次id>/ # AI 产物统一收口（只追加，轮次=studio_write_artifact 每次调用）
├── 03_字幕卡/          # cards HTML
├── 04_成片/            # 成品段/成片
└── 05_发布/            # 发布包/导出（后置）
```

- bootstrap（新建项目）时 mkdir 全树；已有目录/文件一律不覆盖
- 目录树定稿写进 initStudioCore；02_AI产出/<轮次id>/ 由 write_artifact 按需创建

## 2. 新工具 studio_write_artifact（typed 产物回写）

parameters：`{ cwd, artifacts: [{ id?, kind: text|image|video|audio|file|transcript, title,
  text?(text/transcript 直写) | path?(media 外部路径), mime?, meta? }], sourceNodeId?, groupLabel? }`

host 行为：
1. turnId = 每次调用生成（t<ts36>）；媒体产物 path → 复制归档到 `02_AI产出/<turnId>/<id>.<ext>`
2. text/transcript → 落盘 `.md` 同目录（或直接存 episode 登记）
3. 产物登记 `episode.artifacts[]` **只许追加**：{id, kind, title, rel(02_AI产出 相对路径), turn, origin:{nodeId, session}, createdAt}；validate 只增不改
4. 落位引擎（读 canvas.json 算，AI 不算）：产物节点 = 发起 AI 元素右侧同行（x=src.x+src.w+60, y=src.y），同 turn 多产物纵向成列（GAP 40）；碰撞 28px 下移；sourceNodeId 缺省时落画布最右新列
5. 自动连线：canvas.edges 追加 {from: sourceNodeId, to: <artifact 节点>}；产物节点 id=`<sourceNodeId>:ar:<n>` 保证稳定
6. 逃生舱：`studio_layout_node({cwd, nodeId, x, y, pinned})`（AI 显式摆位唯一通道）

## 3. 媒体静态服务（预览的前提）

`GET /studio/api/file?cwd=<项目>&path=<相对路径>`——host 流式返回；**路径强制限定 cwd 内**（realpath 防穿越）、扩展名 mime 白名单（png/jpg/webp/gif/mp4/webm/mp3/wav/md）、只读。canvas 产物节点 img/video/audio 的 src 全走它。

## 4. 容器（框选打包，v13 原生机制）

- 工具条「打包为容器」（选中 ≥1 节点时启用）：getNodesBounds+pad(28) 建 `kind:'group'` 节点（data:{title, members:[ids]}）→ 每成员 `changeParent(id, groupId)` + `extent:'parent'`
- 组命名浮层（默认「容器 N」）；「解散」= changeParent 换算回绝对坐标 + 删组节点
- canvas.json：group 节点 + 成员节点带 `parentId` 落盘（graph.js 双向透传）
- AI 素材清单：容器成员展开（按连线/成员序），条目带容器标题前缀

## 5. Client 渲染

- artifact 节点四形态：image `<img src=/studio/api/file?…>`；video poster img（点击挂 video controls）；audio `<audio controls>`；file/transcript 图标卡。未就绪中性骨架
- asset 节点素材清单文案：图片扩展名附「（可用 Read 工具查看图片内容）」
- 工具条加「打包为容器」（选中时启用）与「解散容器」（选中组时显示）

## 6. 测试清单
- 脚手架：新建项目建全树、已有不覆盖
- write_artifact：媒体复制归档/text 直写/登记只追加/落位与连线/同轮成列/碰撞下移/路径穿越拒绝
- file 服务：cwd 限制/穿越拒绝/mime 白名单
- 容器：打包/解散/graph round-trip/清单展开
- 基线 102 零回归
