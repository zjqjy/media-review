// P41 抽屉锚定：「本轮对话」抽屉此前写死 position:fixed 钉在窗口右下角，与发起它的卡隔着半个屏幕，
// 用户体感「跑到右边了」。现在贴着发起按钮弹出——纯几何函数便于单测（test/drawer-position.test.js）。
// anchor={x,y}=按钮右缘/顶缘的视口坐标；rect=抽屉实测尺寸；viewport=窗口尺寸。返回 {left, top}。
// 规则：横向优先放按钮右侧（+12px 间距），右侧放不下翻到按钮左侧（-12px-宽），最后夹紧进视口；
// 纵向顶对齐按钮（-8px），超视口底部整体上移，越顶夹回 8px。
export function computeDrawerPosition(anchor, rect, viewport) {
  let left = anchor.x + 12
  if (left + rect.width > viewport.width - 12) left = anchor.x - 12 - rect.width
  left = Math.min(Math.max(left, 8), Math.max(8, viewport.width - rect.width - 8))
  let top = anchor.y - 8
  if (top + rect.height > viewport.height - 12) top = viewport.height - 12 - rect.height
  top = Math.min(Math.max(top, 8), Math.max(8, viewport.height - rect.height - 8))
  return { left, top }
}

// B7 切换胶囊可移动：视口夹紧纯函数（test/switch-pos.test.js）。
// pos={x,y}=胶囊左上角视口坐标（fixed left/top）；capsuleRect 只取实测 width/height；viewport=窗口尺寸。
// 规则：胶囊完整留在视口内（右/下越界收到 width-w / height-h，左/上收到 0），坐标取整；
// 视口比胶囊还小（极端小窗）→ 贴 0,0；非法输入兜底 0。
export function clampSwitchPos(pos, capsuleRect, viewport) {
  const width = Math.max(0, capsuleRect?.width ?? 0)
  const height = Math.max(0, capsuleRect?.height ?? 0)
  const maxX = Math.max(0, (viewport?.width ?? 0) - width)
  const maxY = Math.max(0, (viewport?.height ?? 0) - height)
  const x = Number.isFinite(pos?.x) ? Math.round(pos.x) : 0
  const y = Number.isFinite(pos?.y) ? Math.round(pos.y) : 0
  return { x: Math.min(Math.max(x, 0), maxX), y: Math.min(Math.max(y, 0), maxY) }
}
