// S11/M3 行级 diff（零依赖自实现 LCS）：产物「与上一版对比」的数据引擎，host 端点与单测共用。
// 输出统一行块：[{ type: 'same'|'add'|'del', text, a?, b? }]——a/b 为各自文件行号（1 起，same 双写）。
// 超大中段走前缀/后缀修剪 + 整块替换降级，避免 O(n·m) DP 内存爆炸。

// LCS DP 单元格上限：超出（如 2000×2000 以上）降级为「删旧块+加新块」，不再追求最优对齐
const MAX_LDP_CELLS = 4_000_000

// 统一按 \r\n / \r / \n 切行（逐字稿 md 可能混两种换行）
export function splitLines(text) {
  return String(text ?? '').split(/\r\n|\r|\n/)
}

export function lineDiff(oldText, newText) {
  const a = splitLines(oldText)
  const b = splitLines(newText)
  const rows = []
  // 公共前缀修剪
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre += 1
  // 公共后缀修剪（不与前缀重叠）
  let suf = 0
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf += 1
  // 头部 same
  for (let i = 0; i < pre; i += 1) rows.push({ type: 'same', text: a[i], a: i + 1, b: i + 1 })
  // 中段 LCS 对齐
  const aMid = a.slice(pre, a.length - suf)
  const bMid = b.slice(pre, b.length - suf)
  let aNo = pre
  let bNo = pre
  for (const row of lcsRows(aMid, bMid)) {
    if (row.type === 'same') {
      aNo += 1
      bNo += 1
      rows.push({ type: 'same', text: row.text, a: aNo, b: bNo })
    } else if (row.type === 'del') {
      aNo += 1
      rows.push({ type: 'del', text: row.text, a: aNo })
    } else {
      bNo += 1
      rows.push({ type: 'add', text: row.text, b: bNo })
    }
  }
  // 尾部 same
  for (let i = 0; i < suf; i += 1) {
    rows.push({ type: 'same', text: a[a.length - suf + i], a: aNo + i + 1, b: bNo + i + 1 })
  }
  return rows
}

// 中段行块对齐：小规模走 LCS DP（最优对齐），超限降级为「删旧块+加新块」。
function lcsRows(a, b) {
  if (a.length === 0) return b.map(text => ({ type: 'add', text }))
  if (b.length === 0) return a.map(text => ({ type: 'del', text }))
  if (a.length * b.length > MAX_LDP_CELLS) {
    return [...a.map(text => ({ type: 'del', text })), ...b.map(text => ({ type: 'add', text }))]
  }
  // dp[i * width + j]：a[i..] 与 b[j..] 的 LCS 长度（扁平 Int32Array，省内存）
  const width = b.length + 1
  const dp = new Int32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i * width + j] = a[i] === b[j]
        ? dp[(i + 1) * width + j + 1] + 1
        : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1])
    }
  }
  const rows = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      rows.push({ type: 'same', text: a[i] })
      i += 1
      j += 1
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      rows.push({ type: 'del', text: a[i] })
      i += 1
    } else {
      rows.push({ type: 'add', text: b[j] })
      j += 1
    }
  }
  while (i < a.length) {
    rows.push({ type: 'del', text: a[i] })
    i += 1
  }
  while (j < b.length) {
    rows.push({ type: 'add', text: b[j] })
    j += 1
  }
  return rows
}
