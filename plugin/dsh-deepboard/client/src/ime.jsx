// B19 IME 防打断编辑器：非受控 textarea——聚焦期间 DOM 是唯一真源，外部值变化不回灌；
// 失焦后才接受 props 回灌（AI 改稿/撤销/轮询回吐）。onChange 照常上报，落库/落盘链路零改动。
// 根因：完全受控 value={props} + 2s 轮询整树重渲染 → 组词中途 DOM value 被重置 → IME 强制上屏（nihao→ni好，
// 标点被截后 compositionend 再落一次=「，，」）。stage-view.jsx 的 defaultValue 非受控编辑器从未复现，即对照组。
// 回灌闸逻辑在 ime-core.js（纯函数，test/ime.test.js 直测）。
import { useEffect, useRef } from 'react'
import { syncGate } from './ime-core.js'

export function ItextArea({ value, onValueInput, onBlur: onBlurProp, className, placeholder, maxLength, ...rest }) {
  const ref = useRef(null)
  const focusedRef = useRef(false)
  const composingRef = useRef(false)
  // 回灌闸：仅「未聚焦」放行外部值 → DOM；聚焦期间 DOM 是唯一真源（组词安全）
  useEffect(() => {
    const el = ref.current
    if (el === null) return
    if (syncGate(value, el.value, focusedRef.current, composingRef.current)) el.value = value
  }, [value])
  return (
    <textarea
      ref={ref}
      className={className}
      placeholder={placeholder}
      maxLength={maxLength}
      {...rest}
      onFocus={event => { focusedRef.current = true; rest.onFocus?.(event) }}
      onCompositionStart={() => { composingRef.current = true }}
      onCompositionEnd={event => { composingRef.current = false; onValueInput?.(event.target.value) }}
      onChange={event => { if (composingRef.current === false) onValueInput?.(event.target.value) }}
      onBlur={event => {
        focusedRef.current = false
        composingRef.current = false
        onValueInput?.(event.target.value) // 失焦兜底：确保最终串（含截断上限）已上报
        onBlurProp?.(event)
      }}
    />
  )
}
