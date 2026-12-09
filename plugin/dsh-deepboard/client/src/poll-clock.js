// ── S17-A 性能快赢：2s 轮询时钟从 React state 改 pub/sub（B21 主因之一）──
// 旧口径：pollTick 是 CanvasStage 的 state，每 2s +1 → Canvas 整树重渲染；且它挂进
// contextValue 依赖 → 所有 useContext(CanvasContext) 的节点组件每 2s 全量重刷。
// 新口径：时钟实例（useRef 持有，身份恒定，不触发渲染）经 context 下发；需要节拍的一方
// （AI 卡迷你流 / EM·kb 卡活取 / kb 落卡 / 回复落卡泵）subscribe，回调里自行 setState——
// 只有真正消费节拍的少数卡重渲染，其余大画布在空闲轮询期零开销。
// 纯 JS 可单测（node --test），不依赖 React。

// 造一个轮询时钟：subscribe 返回退订函数；emit 顺序通知全部订阅者，
// 单个订阅者抛错不影响其它订阅者，也不拖垮轮询定时器本身。
export function createPollClock() {
  const subs = new Set()
  return {
    // 订阅节拍；非函数忽略（返回空退订，调用方无需判型）
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {}
      subs.add(fn)
      return () => { subs.delete(fn) }
    },
    // 扇出一拍；订阅者异常吞掉继续（诊断成本 < 中断轮询的代价）
    emit() {
      for (const fn of subs) {
        try { fn() } catch { /* 订阅者自错不拖垮轮询 */ }
      }
    },
    // 当前订阅数（测试断言用）
    get size() { return subs.size },
  }
}
