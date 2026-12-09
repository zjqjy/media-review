// B19 IME 防打断·回灌闸（纯函数，node 直测可导入）：
// 聚焦期间 DOM 是唯一真源，外部值（store/轮询回吐）一律不回灌；
// 未聚焦且非组词时外部值变化放行回灌（AI 改稿/撤销/他端修改场景）。
export function syncGate(incoming, domValue, focused, composing) {
  if (focused) return false
  if (composing) return false
  return incoming !== domValue
}
