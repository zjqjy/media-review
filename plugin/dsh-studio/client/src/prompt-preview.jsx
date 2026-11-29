import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// 发送前 prompt 预览。两种形态：
// - overview=null（镜头卡等无连线路径）：完整组装结果单栏所见即所得，可编辑，发送按编辑后文本。
// - overview 非空（AI 卡，C1 输入全貌）：双栏可视化——左=指令（可编辑）/技能预设/连线清单，右=每路连线一张卡；
//   右栏只是可视化，发送内容仍是 buildAiNodePrompt 产物（左栏改指令经 rebuild 重组，素材不变）。
const BADGE_CLS = { 便签: 'sticky', 文本: 'text', 镜头: 'shot', 成品段: 'deliverable', 素材: 'asset', 容器: 'group', 上轮输出: 'artifact' }
const badgeCls = kind => `ipg-${BADGE_CLS[kind] ?? 'text'}`

function InputOverview({ overview, notes, onNote }) {
  const wires = overview.perInput ?? []
  return (
    <div className="ipg-cols">
      <div className="ipg-left">
        <div className="ipg-label">指令</div>
        <textarea
          className="ipg-instruction"
          value={overview.instruction}
          placeholder="（无指令，仅按连线素材处理）"
          onChange={event => overview.onInstruction(event.target.value)}
        />
        <div className="ipg-label">技能 / 预设</div>
        <div className="ipg-meta">
          <span>技能：{overview.skillLabel === '' ? '未指定' : overview.skillLabel.split(':').pop()}</span>
          <span>预设：跟随会话</span>
        </div>
        <div className="ipg-label">连线清单（{wires.length} 路）</div>
        <div className="ipg-wire-list">
          {wires.length === 0 ? (
            <div className="ipg-empty">无连线素材，仅按指令处理</div>
          ) : wires.map((item, index) => (
            <div key={index} className="ipg-wire-row">
              <span className="ipg-wire-no">{index + 1}</span>
              <span className={`ipg-badge ${badgeCls(item.kind)}`}>{item.kind}</span>
              <span className="ipg-wire-title" title={item.title}>{item.title}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="ipg-right">
        {wires.length === 0 ? (
          <div className="ipg-empty">无连线素材</div>
        ) : wires.map((item, index) => (
          <div key={index} className="ipg-card">
            <div className="ipg-card-head">
              <span className={`ipg-badge ${badgeCls(item.kind)}`}>{item.kind}</span>
              <span className="ipg-card-title">{index + 1} · {item.title}</span>
            </div>
            <pre className="ipg-card-body">{item.body}</pre>
            {item.isMedia === true ? <div className="ipg-media-note">媒体文件，发送给 AI 的是路径行</div> : null}
            <div className="ipg-note">
              <span className="ipg-note-label">本路要求</span>
              <input
                type="text"
                className="ipg-note-input"
                value={typeof item.edgeId === 'string' ? notes[item.edgeId] ?? '' : ''}
                placeholder="（空=沿用总要求）"
                onChange={event => onNote(item.edgeId, event.target.value)}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function PromptPreviewPanel({ initialText, overview = null, onSend, onCancel }) {
  const [text, setText] = useState(initialText)
  const [instruction, setInstruction] = useState(overview?.instruction ?? '')
  // C1.4 每路本路要求：浮层本地态即时显示；onNote 同步写边（edge.data.note，随画布持久化）。
  const [notes, setNotes] = useState(() => Object.fromEntries(
    (overview?.perInput ?? [])
      .filter(item => typeof item?.edgeId === 'string')
      .map(item => [item.edgeId, typeof item.note === 'string' ? item.note : '']),
  ))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const areaRef = useRef(null)

  const editNote = (edgeId, value) => {
    if (typeof edgeId !== 'string' || edgeId === '') return
    setNotes(current => ({ ...current, [edgeId]: value }))
    overview.onNote?.(edgeId, value)
  }

  useEffect(() => {
    const area = areaRef.current
    if (area === null) return
    area.style.height = 'auto'
    area.style.height = `${Math.min(area.scrollHeight, 520)}px`
  }, [text])

  useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); onCancel() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])

  const send = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      // AI 卡路径：指令改动经 rebuild 重组 prompt（仍是 buildAiNodePrompt 产物）；无 rebuild 时发送编辑后全文。
      const finalText = overview !== null && typeof overview.rebuild === 'function'
        ? overview.rebuild(instruction)
        : text
      await onSend(finalText)
    } catch (err) {
      setError(err?.message ?? '发送失败')
      setBusy(false)
    }
  }

  const isOverview = overview !== null
  return createPortal(
    <div className={isOverview ? 'prompt-preview ipg' : 'prompt-preview'}>
      <div className="prompt-preview-title">{isOverview ? '发送预览 · 输入全貌' : '发送预览（可直接编辑）'}</div>
      {isOverview ? (
        <>
          <div className="ipg-hint">左栏=指令与连线清单，右栏=每路连线实际内容（可写本路要求）；发送=总要求+每路要求+素材组装结果</div>
          <InputOverview overview={{ ...overview, instruction, onInstruction: setInstruction }} notes={notes} onNote={editNote} />
        </>
      ) : (
        <textarea ref={areaRef} className="prompt-preview-text" value={text} onChange={event => setText(event.target.value)} />
      )}
      {error !== null ? <p className="prompt-preview-error">{error}</p> : null}
      <div className="prompt-preview-actions">
        <button type="button" className="prompt-send" disabled={busy} onClick={send}>{busy ? '发送中…' : '发送'}</button>
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>取消</button>
      </div>
    </div>,
    document.body,
  )
}
