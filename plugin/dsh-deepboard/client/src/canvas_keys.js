// N3 交互重映射（S12-R0-4 拍板 A 方案，Figma/tldraw 式）：画布键位单一来源。
// ReactFlow 配置（canvas.jsx）、快捷键说明浮层、单测三方共用这一张表——键位要改只改这里。

// 鼠标按键编码（MouseEvent.button 惯例）：0=左键 1=中键 2=右键
export const MOUSE = { left: 0, middle: 1, right: 2 }

// ReactFlow 画布交互配置（canvas.jsx 直接透传）
export const CANVAS_INTERACTION = {
  // 空格按住 → 临时平移（FlowRenderer 里 panOnDrag = panActivationKeyPressed || 传入值，
  // 按住时压过按钮数组，左键拖即平移，松开恢复框选）；'Space' 走 event.code 匹配，
  // 输入框聚焦时 xyflow 的 isInputDOMNode 防护生效——打字空格不会触发平移。
  panActivationKeyCode: 'Space',
  // 平移按钮=仅中键（xyflow 对中键有专门放行：在卡片上方按住中键拖也平移画布）。
  // 右键不进数组：数组含 2 时 xyflow Pane 会 preventDefault 吞掉空白处右键菜单（S11/M3 菜单失效），
  // 且右键拖平移与右键菜单语义打架——右键只留给上下文菜单。
  panOnDragButtons: [MOUSE.middle],
  // 滚轮=缩放（xyflow 缺省即 true，这里显式声明锁死语义；panOnScroll 保持缺省 false 不随滚轮平移）
  zoomOnScroll: true,
  // 删除选中（节点+连线）：聚焦输入框/文本域时 xyflow 忽略（只编辑文本不删卡）
  deleteKeyCodes: ['Backspace', 'Delete'],
  // P29 连线重连：端点抓取半径（flow 像素，xyflow 缺省 10）。实测 52% 缩放下屏显半径只有 ~5px
  // 根本抓不住（CDP 探针 elementFromPoint 8px 外就命中 pane/把手）——放大到 24 保低倍率可用；
  // 锚点在边层（节点层之下），放大不会挡卡片拖拽，只影响线层空白区。
  reconnectRadius: 24,
}

// 快捷键说明浮层的键位表（行序=使用频率；keys=输入，action=操作）
export const SHORTCUT_ROWS = [
  { keys: '空白左键拖', action: '框选元素（部分包含即选中）' },
  { keys: '空格按住 + 左键拖', action: '平移画布（输入框打字时不触发）' },
  { keys: '中键拖', action: '平移画布（卡片上方按住也生效）' },
  { keys: '滚轮', action: '缩放画布' },
  { keys: 'Delete / Backspace', action: '删除选中元素与连线' },
  { keys: 'Ctrl（⌘）+ Z', action: '撤销最近一次删除（内存栈，刷新即清）' },
  { keys: 'Ctrl（⌘）+ C', action: '复制选中卡到剪贴板（便签/文本/AI/素材/产物；镜头卡/容器不参与）' },
  { keys: 'Ctrl（⌘）+ V', action: '粘贴：画布卡→新卡副本、截图/文件→素材卡、网址→网页卡、文字→便签' },
  { keys: '拖动连线端点', action: '重连到其他元素（连线错了不用删了重连）' },
  { keys: '双击空白', action: '新建便利贴' },
  { keys: '右键', action: '元素/空白处上下文菜单' },
  { keys: 'Ctrl（⌘）+ 点击', action: '加入/移出多选' },
  { keys: 'Shift + 左键拖', action: '强制框选（含平移模式中）' },
  { keys: '?', action: '开合本键位表' },
  { keys: 'Esc', action: '关闭浮层 / 返回对话' },
]
