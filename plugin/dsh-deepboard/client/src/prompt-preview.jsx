import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// 发送前 prompt 预览。两种形态：
// - overview=null（镜头卡等无连线路径）：完整组装结果单栏所见即所得，可编辑，发送按编辑后文本。
// - overview 非空（AI 卡，C1 输入全貌）：双栏可视化——左=指令（可编辑）/技能预设/连线清单，右=每路连线一张卡；
//   右栏只是可视化，发送内容仍是 buildAiNodePrompt 产物（左栏改指令经 rebuild 重组，素材不变）。
const BADGE_CLS = { 便签: 'sticky', 文本: 'text', 镜头: 'shot', 成品段: 'deliverable', 素材: 'asset', 容器: 'group', 上轮输出: 'artifact' }
const badgeCls = kind => `ipg-${BADGE_CLS[kind] ?? 'text'}`

function InputOverview({ overview, viewOnly = false, notes, onNote }) {
  const wires = overview.perInput ?? []
  return (
    <div className="ipg-cols">
      <div className="ipg-left">
        <div className="ipg-label">指令</div>
        <textarea
          className="ipg-instruction"
          value={overview.instruction}
          placeholder="（无指令，仅按连线素材处理）"
          readOnly={viewOnly}
          onChange={event => overview.onInstruction(event.target.value)}
        />
        <div className="ipg-label">技能 / 预设</div>
        <div className="ipg-meta">
          {/* B16 技能框可交互：下拉直接换绑该 AI 卡会话的技能（conv.skill，与绑定向导同落点），
              换了立即落库+重组 prompt（发送即生效），免开绑定向导。attachedSkills（palette 挂载）
              是 canvas-core 分支的产物，正式分支并入后再升级下拉版。 */}
          {overview.canRebindSkill === true && Array.isArray(overview.skills) && overview.skills.length > 0 ? (
            <select
              className="ipg-skill-select"
              value={overview.skillId ?? ''}
              disabled={viewOnly}
              title={viewOnly ? '只读预览不可换技能' : '换绑会话技能：选择后立即生效并发送'}
              onChange={event => overview.onSkillChange?.(event.target.value)}
            >
              <option value="">不指定技能（默认）</option>
              {overview.skills.map(item => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          ) : (
            <span>技能：{typeof overview.skillLabel !== 'string' || overview.skillLabel === '' ? '未指定' : overview.skillLabel.split(':').pop()}{overview.canRebindSkill !== true ? '（未绑定会话，先「绑定会话」可换技能）' : ''}</span>
          )}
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
        {/* N1 图卡段：发送前现拉的画布邻域快照（只读，AI 将收到什么一目了然） */}
        {typeof overview.graphCard === 'string' && overview.graphCard !== '' ? (
          <>
            <div className="ipg-label">图卡 · AI 将收到的画布邻域</div>
            <pre className="ipg-graphcard">{overview.graphCard}</pre>
          </>
        ) : null}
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
                readOnly={viewOnly}
                onChange={event => onNote(item.edgeId, event.target.value)}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// 发送前 prompt 预览（S11/M3 扩展只读态）：onSend 缺省=只看不发（查看输入全貌）——
// 文本/指令/本路要求全部只读，动作区只剩「关闭」。
// B13：target 非空时标题下明示「发到哪个会话」（回退目标显性警示）；
// B16：技能换绑走 overview（本地 state 跟随下拉，发送时按当前技能重组 prompt）。
export function PromptPreviewPanel({ initialText, overview = null, target = null, onSend, onCancel }) {
  const [text, setText] = useState(initialText)
  const [instruction, setInstruction] = useState(overview?.instruction ?? '')
  // B16 本地技能值：浮层内即时切换（重组 prompt 用）；换绑落库由 overview.onSkillChange 负责
  const [skillId, setSkillId] = useState(overview?.skillId ?? '')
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

  // B16 换技能：本地即时生效（重组 prompt 用），换绑落库失败时显性报错
  const changeSkill = value => {
    setSkillId(value)
    Promise.resolve(overview.onSkillChange?.(value)).then(ok => {
      if (ok === false) setSkillId(overview?.skillId ?? '') // 换绑失败回滚显示值
    }).catch(() => setSkillId(overview?.skillId ?? ''))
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
      // AI 卡路径：指令/技能改动经 rebuild 重组 prompt（仍是 buildAiNodePrompt 产物）；无 rebuild 时发送编辑后全文。
      const finalText = overview !== null && typeof overview.rebuild === 'function'
        ? overview.rebuild(instruction, skillId)
        : text
      await onSend(finalText)
    } catch (err) {
      setError(err?.message ?? '发送失败')
      setBusy(false)
    }
  }

  const isOverview = overview !== null
  const viewOnly = typeof onSend !== 'function'
  return createPortal(
    <div className={isOverview ? 'prompt-preview ipg' : 'prompt-preview'}>
      <div className="prompt-preview-title">{isOverview
        ? (viewOnly ? '输入全貌（只读，不发送）' : '发送预览 · 输入全貌')
        : '发送预览（可直接编辑）'}</div>
      {/* B13 落点明示：发送前就知道去哪个会话；绑定缺失/失效回退时给醒目警示 */}
      {viewOnly === false && target !== null && typeof target.id === 'string' && target.id !== '' ? (
        <div className="prompt-preview-target">
          发送目标：会话 {target.id}
          {target.fallback === true ? '（原绑定已失效/缺失 → 将发到当前打开的会话）' : ''}
        </div>
      ) : null}
      {isOverview ? (
        <>
          <div className="ipg-hint">{viewOnly
            ? '只读预览：左栏=指令与连线清单，右栏=每路连线实际内容（不会发送）'
            : '左栏=指令与连线清单，右栏=每路连线实际内容（可写本路要求）；发送=总要求+每路要求+素材组装结果'}</div>
          <InputOverview
            overview={{ ...overview, instruction, skillId, onInstruction: setInstruction, onSkillChange: changeSkill }}
            viewOnly={viewOnly}
            notes={notes}
            onNote={editNote}
          />
        </>
      ) : (
        <textarea ref={areaRef} className="prompt-preview-text" value={text} readOnly={viewOnly} onChange={event => setText(event.target.value)} />
      )}
      {error !== null ? <p className="prompt-preview-error">{error}</p> : null}
      <div className="prompt-preview-actions">
        {viewOnly ? (
          <button type="button" className="ghost" onClick={onCancel}>关闭</button>
        ) : (
          <>
            <button type="button" className="prompt-send" disabled={busy} onClick={send}>{busy ? '发送中…' : '发送'}</button>
            <button type="button" className="ghost" disabled={busy} onClick={onCancel}>取消</button>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
