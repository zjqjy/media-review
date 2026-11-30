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
