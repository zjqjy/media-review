import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { deleteAnnotation, fetchAnnotations, fetchScriptBlocks, postAnnotation, postRowEdit, putAnnotations } from './api.js'
import { TYPE_TO_KIND } from './bridge.js'

// ── S11/M1 阶段视图浮层：逐句批注（首实例=逐字稿）──
// 点镜头卡 / text-transcript 产物卡右键「逐句批注」进入；句块来自 host /deepboard-dev/api/script-blocks。
// - 逐句四件套：🗑删 ✏️换 💬评 ✨亮（删/亮免说明即记，评/换填一句话）
// - 口播-画面-分镜三列对应表头与逐行网格（分镜=脚本卡 design / 产物稿第四列）
// - B17 行内编辑：三列双击（或角落铅笔）进 textarea——Esc/点外=取消还原，Ctrl+Enter=提交保存；
//   仅本期逐字稿可编辑（episode.json 工作态，重导入 md 会以源文件覆盖）；产物稿只读（内容在文件里）
// - 逐句进度：已过 N/总数（有批注的句数）
// - Esc 关闭；「半透明对照」按钮锁定 + 按住 Alt 临时透视画布
// - 批注走 /deepboard-dev/api/annotations CRUD（乐观 rev，409 回读重试提示）
const ACTIONS = [
  { type: '删', icon: '🗑', requireText: false, placeholder: '删除理由（可空）' },
  { type: '换', icon: '✏️', requireText: true, placeholder: '期望改法' },
  { type: '评', icon: '💬', requireText: true, placeholder: '写下你的点评' },
  { type: '亮', icon: '✨', requireText: false, placeholder: '强调说明（可空）' },
]
const ACTION_TITLE = { 删: '建议删除', 换: '建议替换', 评: '点评', 亮: '高亮强调' }

// ── B17 行内编辑单元格（模块级组件：父组件每击键重渲染时 textarea 身份不重建，焦点不丢）──
// 只读态：双击（主入口）或角落铅笔（✎，hover 显现）进编辑；编辑态：textarea 非受控
//（defaultValue 只在进入时取一次，提交值直接从事件拿，编辑中不惊动父组件状态）。
const CELL_FIELD_LABEL = { voice: '口播', visual: '画面', design: '分镜' }
const cellTextOf = (block, field) => (field === 'voice' ? block?.voice : field === 'visual' ? block?.visual : block?.storyboard) ?? ''

function StageViewCell({ block, field, className, placeholder, editable, editing, onStartEdit, onCommit, onCancel }) {
  const text = cellTextOf(block, field)
  const active = editing !== null && editing.start === block.start && editing.field === field
  if (active === false) {
    return (
      <span
        className={`${className}${editable ? ' sv-editable' : ''}`}
        title={editable ? `双击编辑${CELL_FIELD_LABEL[field] ?? field}` : undefined}
        onDoubleClick={editable ? () => onStartEdit(block.start, field) : undefined}
      >
        {text !== '' ? text : placeholder}
        {editable ? (
          <button
            type="button"
            className="sv-cell-pencil"
            title={`编辑${CELL_FIELD_LABEL[field] ?? field}`}
            onClick={event => { event.stopPropagation(); onStartEdit(block.start, field) }}
          >✎</button>
        ) : null}
      </span>
    )
  }
  return (
    <span className="sv-cell-editor">
      <textarea
        autoFocus
        defaultValue={text}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); onCancel() }
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
            event.preventDefault()
            onCommit(event.target.value)
          }
        }}
        onBlur={() => onCancel()}
      />
      <span className="sv-cell-hint">Ctrl+Enter 保存 · Esc 取消</span>
    </span>
  )
}

export function StageViewPanel({ source, episode, cwd, notify, onSync, onEpisodePatch, onClose }) {
  const [blocks, setBlocks] = useState(null) // null=加载中
  const [title, setTitle] = useState(source?.title ?? '逐句批注')
  const [error, setError] = useState(null)
  const [annotations, setAnnotations] = useState(Array.isArray(episode?.annotations) ? episode.annotations : [])
  const [rev, setRev] = useState(Number.isSafeInteger(episode?.rev) ? episode.rev : 0)
  const [composer, setComposer] = useState(null) // { start, type } 行内输入态（评/换需一句话）
  const [draft, setDraft] = useState('')
  const [dimmed, setDimmed] = useState(false) // 半透明对照锁定态
  const [altDim, setAltDim] = useState(false) // 按住 Alt 临时态
  // B17 行内编辑态：{ start, field } | null（文本值走 textarea 非受控，不进状态）
  const [editing, setEditing] = useState(null)
  const listRef = useRef(null)
  // 编辑口径：仅本期逐字稿（artifactId=''）——直接编辑=episode.json 工作态；产物稿内容在文件里，保持只读
  const editable = (source?.artifactId ?? '') === ''

  // 打开时句块与批注各拉一次（批注顺带对齐最新 rev）
  useEffect(() => {
    let alive = true
    fetchScriptBlocks(cwd ?? undefined, source?.artifactId ?? '')
      .then(body => {
        if (!alive) return
        setBlocks(Array.isArray(body.blocks) ? body.blocks : [])
        if (typeof body.title === 'string' && body.title !== '') setTitle(body.title)
      })
      .catch(err => { if (alive) setError(err?.message ?? String(err)) })
    fetchAnnotations(cwd ?? undefined)
      .then(body => {
        if (!alive || !Array.isArray(body.annotations)) return
        setAnnotations(body.annotations)
        setRev(body.rev)
      })
      .catch(() => { /* episode 轮询会兜底 */ })
    return () => { alive = false }
  }, [cwd, source?.artifactId])

  // Esc 关闭（输入框聚焦时交给行内逻辑，避免误退整层）；Alt 按住临时半透明，keyup/失焦复位
  useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !event.isComposing) {
        const tag = event.target instanceof HTMLElement ? event.target.tagName : ''
        if (tag === 'INPUT' || tag === 'TEXTAREA') return
        event.preventDefault()
        onClose()
      }
      if (event.key === 'Alt') setAltDim(true)
    }
    const onKeyUp = event => { if (event.key === 'Alt') setAltDim(false) }
    const onBlur = () => setAltDim(false)
    document.addEventListener('keydown', onKey)
    document.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [onClose])

  // 镜头卡进入：focusStart 句滚到可见
  useEffect(() => {
    if (blocks === null || !Number.isSafeInteger(source?.focusStart)) return
    listRef.current?.querySelector(`[data-start="${source.focusStart}"]`)?.scrollIntoView({ block: 'center' })
  }, [blocks, source?.focusStart])

  // 锚定回落：start 位置校验 exact，不匹配按引文 hash 全表找回；仍对不上回 start（越界 -1）
  const anchorIndexOf = useCallback((selector, list) => {
    const start = selector?.start
    if (!Number.isSafeInteger(start)) return -1
    const pos = start - 1
    if (pos >= 0 && pos < list.length && list[pos]?.exact === selector?.exact) return pos
    const byQuote = list.findIndex(block => block.exact === selector?.exact)
    if (byQuote >= 0) return byQuote
    return pos >= 0 && pos < list.length ? pos : -1
  }, [])

  // 批注按目标过滤 + 逐句分组；完全锚不上的进 orphans（稿子大改且引文失效）
  const perBlock = useMemo(() => {
    if (blocks === null) return { groups: [], orphans: [] }
    const groups = blocks.map(() => [])
    const orphans = []
    const targetId = source?.artifactId ?? ''
    for (const item of annotations) {
      if ((item?.target?.artifactId ?? '') !== targetId) continue
      const index = anchorIndexOf(item?.target?.selector, blocks)
      if (index >= 0) groups[index].push(item)
      else orphans.push(item)
    }
    return { groups, orphans }
  }, [annotations, blocks, source?.artifactId, anchorIndexOf])

  const annotatedCount = useMemo(() => perBlock.groups.filter(group => group.length > 0).length, [perBlock])

  const onConflict = useCallback(async () => {
    try {
      const fresh = await fetchAnnotations(cwd ?? undefined)
      if (Array.isArray(fresh.annotations)) {
        setAnnotations(fresh.annotations)
        setRev(fresh.rev)
      }
    } catch { /* 2s 轮询会兜底重取 */ }
    notify?.('刚才有人改了，请重试')
  }, [cwd, notify])

  const applyResult = useCallback((body, failLabel) => error => {
    if (error?.conflict === true) return onConflict()
    notify?.(`${failLabel}：${error?.message ?? error}`)
  }, [notify, onConflict])

  // 增：client 只给句号，host 补 exact/prefix/suffix 锚定三件套
  const createAnnotation = useCallback(async (block, type, value) => {
    try {
      const body = await postAnnotation(rev, {
        target: { artifactId: source?.artifactId ?? '', selector: { start: block.start, exact: '', prefix: '', suffix: '' } },
        body: { type, value, created: new Date().toISOString(), creator: 'human' },
        resolved: false,
      }, cwd ?? undefined)
      setRev(body.rev)
      setAnnotations(Array.isArray(body.annotations) ? body.annotations : [])
      onSync?.(body)
    } catch (error) {
      applyResult('批注保存失败')(error)
    }
  }, [applyResult, cwd, onSync, rev, source?.artifactId])

  // 改/解决：PUT 全量（client 持最新列表，仿 episode 保存的乐观 rev）
  const resolveAnnotation = useCallback(async id => {
    try {
      const body = await putAnnotations(rev, annotations.map(item => (item?.id === id ? { ...item, resolved: true } : item)), cwd ?? undefined)
      setRev(body.rev)
      setAnnotations(Array.isArray(body.annotations) ? body.annotations : [])
      onSync?.(body)
    } catch (error) {
      applyResult('批注保存失败')(error)
    }
  }, [annotations, applyResult, cwd, onSync, rev])

  // 删：单条 DELETE 端点
  const removeAnnotation = useCallback(async id => {
    try {
      const body = await deleteAnnotation(rev, id, cwd ?? undefined)
      setRev(body.rev)
      setAnnotations(Array.isArray(body.annotations) ? body.annotations : [])
      onSync?.(body)
    } catch (error) {
      applyResult('批注删除失败')(error)
    }
  }, [applyResult, cwd, onSync, rev])

  const quickAnnotate = useCallback((block, action) => {
    if (action.requireText) {
      setDraft('')
      setComposer({ start: block.start, type: action.type })
      return
    }
    createAnnotation(block, action.type, '')
  }, [createAnnotation])

  const confirmComposer = useCallback(() => {
    if (composer === null) return
    const action = ACTIONS.find(item => item.type === composer.type)
    const value = draft.trim()
    if (action?.requireText === true && value === '') return
    const block = (blocks ?? [])[composer.start - 1]
    setComposer(null)
    setDraft('')
    if (block !== undefined) createAnnotation(block, composer.type, value)
  }, [blocks, composer, createAnnotation, draft])

  // ── B17 行内编辑：三列直改（口播/画面=行字段，分镜=脚本卡 design）──

  const startEdit = useCallback((start, field) => { setEditing({ start, field }) }, [])
  const cancelEdit = useCallback(() => setEditing(null), [])

  // 句块就地改文本（乐观生效：提交瞬间新文本上屏，不等网络与 2s 轮询）
  const patchBlockText = useCallback((start, field, text) => {
    setBlocks(list => (list === null ? list : list.map(item => (item.start === start
      ? (field === 'design' ? { ...item, storyboard: text } : { ...item, [field]: text })
      : item))))
  }, [])

  // 失败回读：host 句块为准重拉（乐观改过的文本还原，批注 rev 顺带对齐）
  const refetchBlocks = useCallback(() => {
    fetchScriptBlocks(cwd ?? undefined, source?.artifactId ?? '')
      .then(body => { setBlocks(Array.isArray(body.blocks) ? body.blocks : []) })
      .catch(() => { /* 2s 轮询会兜底 */ })
  }, [cwd, source?.artifactId])

  // 提交：POST row-edit（乐观 rev）→ 回执 episode 推回画布（镜头卡口播 strip/设计块即时刷新，
  // 不等 2s 轮询）；409 冲突：回执带最新 episode/rev，直接对齐并提示重试（不自动重发，防覆盖他人编辑）
  const commitEdit = useCallback(async (block, field, text) => {
    setEditing(null)
    const original = cellTextOf(block, field)
    if (text === original) return // 未改动不发包
    if (block.rxx === '') { notify?.('该行没有镜头编号（Rxx），无法定位编辑'); return }
    patchBlockText(block.start, field, text) // 乐观本地生效
    // 乐观 rev 取两侧已知最新（rev=批注/上次编辑回执；episode=2s 轮询）——减少并发 409 噪音
    const baseRev = Math.max(
      Number.isSafeInteger(rev) ? rev : 0,
      Number.isSafeInteger(episode?.rev) ? episode.rev : 0,
    )
    try {
      const body = await postRowEdit({ cwd: cwd ?? undefined, no: block.rxx, field, text, rev: baseRev })
      setRev(body.rev)
      onEpisodePatch?.(body.episode) // 画布镜头卡/侧栏 episode 直更（rows/cards 已落盘）
      notify?.(`${CELL_FIELD_LABEL[field] ?? field}已保存`)
    } catch (err) {
      if (err?.conflict === true) {
        // 冲突：回执带最新数据（error.body.episode/rev）→ 对齐本地并提示重试
        const latest = err?.body?.episode
        if (latest !== null && latest !== undefined) {
          if (Number.isSafeInteger(err.body.rev)) setRev(err.body.rev)
          onEpisodePatch?.(latest)
        }
        refetchBlocks()
        notify?.('刚才有其它改动，已刷新为最新内容，请重新编辑')
      } else {
        patchBlockText(block.start, field, original) // 失败回滚旧文本
        notify?.(`保存失败：${err?.message ?? err}`)
      }
    }
  }, [cwd, episode?.rev, notify, onEpisodePatch, patchBlockText, refetchBlocks, rev])

  const translucent = dimmed || altDim
  const loading = blocks === null
  return createPortal(
    <div className={`stage-view${translucent ? ' stage-view-dim' : ''}`}>
      <div className="stage-view-head">
        {/* P20：控制簇全部收在左侧——右侧留给 DSH 顶右胶囊（对话|工作台）与侧边栏开关，✕ 放右侧会被盖住 */}
        <button type="button" className="stage-view-close" aria-label="关闭逐句批注" onClick={onClose}>✕</button>
        <span className="stage-view-title">逐句批注 · {title}</span>
        <span className="stage-view-progress">已过 {loading ? '…' : annotatedCount}/{loading ? '…' : blocks.length}</span>
        <button
          type="button"
          className={`stage-view-dim-btn${dimmed ? ' active' : ''}`}
          title="半透明对照：按住 Alt 临时透视画布，点此锁定/解锁"
          onClick={() => setDimmed(value => !value)}
        >半透明对照</button>
      </div>
      {error !== null ? (
        <div className="stage-view-note">句块读取失败：{error}</div>
      ) : loading ? (
        <div className="stage-view-note">读取中…</div>
      ) : blocks.length === 0 ? (
        <div className="stage-view-note">未识别到 Rxx 表格行（句块=逐字稿 md 表格行，一行一句）</div>
      ) : (
        <div className="stage-view-body" ref={listRef}>
          <div className="stage-view-grid stage-view-headrow">
            <span>句</span><span>口播</span><span>画面</span><span>分镜</span><span>批注</span>
          </div>
          {blocks.map(block => {
            const rows = perBlock.groups[block.start - 1] ?? []
            return (
              <div
                key={block.start}
                data-start={block.start}
                className={`stage-view-grid stage-view-row${rows.length > 0 ? ' has-anno' : ''}${source?.focusStart === block.start ? ' focus' : ''}`}
              >
                <span className="stage-view-no" title={block.section || ''}>{block.rxx || block.start}</span>
                {/* B17：口播/画面/分镜三列行内编辑（本期逐字稿可编辑，产物稿只读） */}
                <StageViewCell
                  block={block}
                  field="voice"
                  className="stage-view-voice"
                  placeholder="（空）"
                  editable={editable}
                  editing={editing}
                  onStartEdit={startEdit}
                  onCommit={value => commitEdit(block, 'voice', value)}
                  onCancel={cancelEdit}
                />
                <StageViewCell
                  block={block}
                  field="visual"
                  className="stage-view-cell"
                  placeholder="—"
                  editable={editable}
                  editing={editing}
                  onStartEdit={startEdit}
                  onCommit={value => commitEdit(block, 'visual', value)}
                  onCancel={cancelEdit}
                />
                <StageViewCell
                  block={block}
                  field="design"
                  className="stage-view-cell"
                  placeholder="—"
                  editable={editable}
                  editing={editing}
                  onStartEdit={startEdit}
                  onCommit={value => commitEdit(block, 'design', value)}
                  onCancel={cancelEdit}
                />
                <span className="stage-view-anno">
                  {rows.map(item => {
                    const type = typeof item?.body?.type === 'string' ? item.body.type : '评'
                    const value = typeof item?.body?.value === 'string' ? item.body.value.trim() : ''
                    return (
                      <span key={item.id} className={`anno-row sv-anno${item.resolved ? ' resolved' : ''}`}>
                        <span className={`anno-chip anno-${TYPE_TO_KIND[type] ?? 'comment'}`}>{type}</span>
                        <span className="anno-summary">{value !== '' ? value : '（无说明）'}</span>
                        {item.resolved ? (
                          <span className="anno-badge">已解决</span>
                        ) : (
                          <>
                            <button type="button" className="anno-resolve" onClick={() => resolveAnnotation(item.id)}>✓ 解决</button>
                            <button type="button" className="sv-anno-del" title="删除这条批注" onClick={() => removeAnnotation(item.id)}>🗑</button>
                          </>
                        )}
                      </span>
                    )
                  })}
                  <span className="sv-actions">
                    {ACTIONS.map(action => (
                      <button
                        key={action.type}
                        type="button"
                        className={`anno-kind anno-${TYPE_TO_KIND[action.type]}`}
                        title={ACTION_TITLE[action.type]}
                        onClick={() => quickAnnotate(block, action)}
                      >{action.icon}{action.type}</button>
                    ))}
                  </span>
                  {composer !== null && composer.start === block.start ? (
                    <span className="sv-composer">
                      <input
                        type="text"
                        autoFocus
                        value={draft}
                        placeholder={ACTIONS.find(item => item.type === composer.type)?.placeholder ?? ''}
                        onChange={event => setDraft(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); confirmComposer() }
                          if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); setComposer(null); setDraft('') }
                        }}
                      />
                      <button type="button" className="anno-confirm" onClick={confirmComposer}>确认</button>
                    </span>
                  ) : null}
                </span>
              </div>
            )
          })}
          {perBlock.orphans.length > 0 ? (
            <div className="stage-view-note">另有 {perBlock.orphans.length} 条批注锚定失效（稿子已改动且引文对不上），未挂在句上。</div>
          ) : null}
        </div>
      )}
    </div>,
    document.body,
  )
}
