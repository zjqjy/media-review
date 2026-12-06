// cwd 约定：显式传入优先（打开的项目目录），缺省由 host 按会话工作区推断。
export async function fetchSkills() {
  const res = await fetch('/deepboard-dev/api/skills')
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `技能清单读取失败（HTTP ${res.status}）`)
  return body
}

// ── S16-D 能力包清单：官方包+本地目录包扫描+技能（palette 数据源；cwd 缺省=只回官方+全局包）──
export async function fetchPacks(cwd) {
  const url = cwd ? `/deepboard-dev/api/packs?cwd=${encodeURIComponent(cwd)}` : '/deepboard-dev/api/packs'
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `能力包清单读取失败（HTTP ${res.status}）`)
  return body
}

// ── S17-B 工作流包绑定：GET 解析（含存量认领落盘）/PUT 绑定换绑/DELETE 解绑（删文件=裸画布）──
// binding 形状：{bound:true, packId, boundAt, source:'file'|'migrated'} | {bound:false, corrupt:bool}
export async function fetchPackBinding(cwd) {
  const url = cwd ? `/deepboard-dev/api/pack-binding?cwd=${encodeURIComponent(cwd)}` : '/deepboard-dev/api/pack-binding'
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `工作流包绑定读取失败（HTTP ${res.status}）`)
  return body.binding
}

export async function putPackBinding(cwd, packId) {
  const res = await fetch('/deepboard-dev/api/pack-binding', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...(cwd ? { cwd } : {}), packId }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `工作流包绑定失败（HTTP ${res.status}）`)
  return body.binding
}

export async function deletePackBinding(cwd) {
  const url = cwd ? `/deepboard-dev/api/pack-binding?cwd=${encodeURIComponent(cwd)}` : '/deepboard-dev/api/pack-binding'
  const res = await fetch(url, { method: 'DELETE' })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `工作流包解绑失败（HTTP ${res.status}）`)
  return body.binding
}

// ── S17-C 包阶段态：GET 解析（包自管路径含惰性初始化落盘）；advance 推进（乐观 rev，409 冲突）──
// 响应 {source:'episode'|'pack'|'none', packId?, stages?, rev?}——source='episode' 时客户端直接用
// episode.stages（媒体现状），'pack' 才走本端点的推进。
export async function fetchPackStages(cwd) {
  const url = cwd ? `/deepboard-dev/api/pack-stages?cwd=${encodeURIComponent(cwd)}` : '/deepboard-dev/api/pack-stages'
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `包阶段态读取失败（HTTP ${res.status}）`)
  return body
}

export async function postPackStageAdvance({ cwd, mode, rev }) {
  const res = await fetch('/deepboard-dev/api/pack-stages/advance', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...(cwd ? { cwd } : {}), mode, rev }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(body.error ?? `包阶段推进失败（HTTP ${res.status}）`)
    error.conflict = res.status === 409
    throw error
  }
  return body
}

export async function fetchEpisode(cwd) {
  const url = cwd ? `/deepboard-dev/api/episode?cwd=${encodeURIComponent(cwd)}` : '/deepboard-dev/api/episode'
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(body.usage ? `${body.error}\n${body.usage}` : body.error ?? `episode 读取失败（HTTP ${res.status}）`)
    error.notFound = res.status === 404
    throw error
  }
  return body
}

export async function fetchCanvas(cwd) {
  const url = cwd ? `/deepboard-dev/api/canvas?cwd=${encodeURIComponent(cwd)}` : '/deepboard-dev/api/canvas'
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    // S17-B：notFound（目录不存在 404）供 openProject 区分「裸目录=合法」与「目录不存在」
    const error = new Error(body.error ?? `canvas 读取失败（HTTP ${res.status}）`)
    error.notFound = res.status === 404
    throw error
  }
  return body
}

export async function putCanvas(doc, cwd) {
  const res = await fetch('/deepboard-dev/api/canvas', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cwd ? { ...doc, cwd } : doc),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `canvas 保存失败（HTTP ${res.status}）`)
  return body
}

export async function postBootstrap({ cwd, mdPath, title }) {
  const res = await fetch('/deepboard-dev/api/bootstrap', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      cwd,
      ...(mdPath ? { mdPath } : {}),
      ...(title ? { title } : {}),
    }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `初始化失败（HTTP ${res.status}）`)
  return body
}

export async function putAnnotations(rev, annotations, cwd) {
  const res = await fetch('/deepboard-dev/api/annotations', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cwd ? { rev, annotations, cwd } : { rev, annotations }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(body.error ?? `批注保存失败（HTTP ${res.status}）`)
    error.conflict = res.status === 409
    throw error
  }
  return body
}

// ── S11/M1 批注域 CRUD 与句块只读端点 ──

// 读：rev + 全量批注（浮层打开时对齐最新乐观 rev）
export async function fetchAnnotations(cwd) {
  const url = cwd ? `/deepboard-dev/api/annotations?cwd=${encodeURIComponent(cwd)}` : '/deepboard-dev/api/annotations'
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `批注读取失败（HTTP ${res.status}）`)
  return body
}

// 增：单条创建（host 按句块补 exact/prefix/suffix 锚定）；409 时 error.conflict=true
export async function postAnnotation(rev, annotation, cwd) {
  const res = await fetch('/deepboard-dev/api/annotations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cwd ? { rev, annotation, cwd } : { rev, annotation }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(body.error ?? `批注保存失败（HTTP ${res.status}）`)
    error.conflict = res.status === 409
    throw error
  }
  return body
}

// 删：单条移除；409 时 error.conflict=true
export async function deleteAnnotation(rev, id, cwd) {
  const res = await fetch('/deepboard-dev/api/annotations', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cwd ? { rev, id, cwd } : { rev, id }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(body.error ?? `批注删除失败（HTTP ${res.status}）`)
    error.conflict = res.status === 409
    throw error
  }
  return body
}

// 句块只读：artifactId 空=本期逐字稿，非空=指定 text/transcript 产物
export async function fetchScriptBlocks(cwd, artifactId = '') {
  const params = new URLSearchParams()
  if (cwd) params.set('cwd', cwd)
  if (artifactId !== '') params.set('artifact', artifactId)
  const query = params.toString()
  const res = await fetch(`/deepboard-dev/api/script-blocks${query !== '' ? `?${query}` : ''}`)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `句块读取失败（HTTP ${res.status}）`)
  return body
}

export async function postConversation({ cwd, conversation }) {
  const res = await fetch('/deepboard-dev/api/conversations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cwd ? { cwd, conversation } : { conversation }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `会话绑定保存失败（HTTP ${res.status}）`)
  return body
}

export async function touchConversation({ cwd, id }) {
  const res = await fetch('/deepboard-dev/api/conversations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cwd ? { cwd, touch: { id } } : { touch: { id } }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `会话活跃记录失败（HTTP ${res.status}）`)
  return body
}

export async function pickDirectory() {
  const res = await fetch('/deepboard-dev/api/pick-directory', { method: 'POST' })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `无法打开目录对话框（HTTP ${res.status}）`)
  return body
}

export async function pickFile() {
  const res = await fetch('/deepboard-dev/api/pick-file', { method: 'POST' })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `无法打开文件对话框（HTTP ${res.status}）`)
  return body
}

export async function pickAsset() {
  const res = await fetch('/deepboard-dev/api/pick-asset', { method: 'POST' })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `无法打开素材对话框（HTTP ${res.status}）`)
  return body
}

// S17-E' 任意文件选择（裸画布/中性项目导入入口，不限制扩展名）
export async function pickAnyFile() {
  const res = await fetch('/deepboard-dev/api/pick-any-file', { method: 'POST' })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `无法打开文件对话框（HTTP ${res.status}）`)
  return body
}

// 素材归档导入（A1）：把项目外选中的素材复制进项目 01_素材/外部导入/，返回项目内绝对/相对路径。
export async function postImportAsset({ cwd, path, neutral = false }) {
  const res = await fetch('/deepboard-dev/api/import-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cwd, path, neutral }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `素材导入失败（HTTP ${res.status}）`)
  return body
}

// S15-A 剪贴板上传：图片/文件粘贴 → raw body + x-filename → 落 01_素材/剪贴板/ 建素材卡
export async function postUpload({ cwd, filename, buffer }) {
  const res = await fetch(`/deepboard-dev/api/upload?cwd=${encodeURIComponent(cwd ?? '')}`, {
    method: 'POST',
    headers: { 'x-filename': filename },
    body: buffer,
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `粘贴上传失败（HTTP ${res.status}）`)
  return body
}

export async function postImportScript({ cwd, mdPath, title }) {
  const res = await fetch('/deepboard-dev/api/import-script', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...(cwd ? { cwd } : {}), mdPath, ...(title ? { title } : {}) }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `逐字稿导入失败（HTTP ${res.status}）`)
  return body
}

// 读项目内文件全文（C1 文本素材全文内联）：host 只收项目内相对路径；超时/非 2xx 一律回 null，由调用方回退路径行。
export async function fetchFileText(cwd, rel, timeoutMs = 3000) {
  if (typeof cwd !== 'string' || cwd === '' || typeof rel !== 'string' || rel === '') return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`/deepboard-dev/api/file?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(rel)}`, { signal: controller.signal })
    if (!res.ok) return null
    return await res.text()
  } catch { return null } finally {
    clearTimeout(timer)
  }
}

// 处理发起元素登记（C3 自动连线兜底）：处理发起前调用，host 记住 sessionId->nodeId。
export async function postLastSource({ cwd, sessionId, nodeId }) {
  try {
    await fetch('/deepboard-dev/api/last-source', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cwd, sessionId, nodeId }),
    })
  } catch { /* 登记失败不阻断处理；AI 显式传 sourceNodeId 仍是主路径 */ }
}

// 最近一次处理发起元素读取（S11/M2 挂回兜底）：host 内存登记，重启后为空；读失败由调用方兜底。
export async function fetchLastSource(cwd) {
  const url = cwd ? `/deepboard-dev/api/last-source?cwd=${encodeURIComponent(cwd)}` : '/deepboard-dev/api/last-source'
  const res = await fetch(url)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `发起元素读取失败（HTTP ${res.status}）`)
  return body
}

// ── S11/M3 右键菜单 host 端点封装 ──

// 在系统中打开：host 复核登记（未登记 403）后走 Electron shell.openPath。
export async function postOpenPath({ cwd, path }) {
  const res = await fetch('/deepboard-dev/api/open-path', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cwd, path }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `系统打开失败（HTTP ${res.status}）`)
  return body
}

// 与上一版对比：两个产物 id → 行级 diff 行块（rows=[{type:'same'|'add'|'del', text, a?, b?}]）。
export async function fetchDiffArtifacts(cwd, baseId, targetId) {
  const params = new URLSearchParams()
  if (cwd) params.set('cwd', cwd)
  params.set('base', baseId)
  params.set('target', targetId)
  const res = await fetch(`/deepboard-dev/api/diff-artifacts?${params.toString()}`)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `diff 读取失败（HTTP ${res.status}）`)
  return body
}

// 回滚此版本：以上一版内容追加新版本副本（append-only，不删旧），返回 { artifact, nodeId, episode }。
export async function postRollbackArtifact({ cwd, artifactId, title }) {
  const res = await fetch('/deepboard-dev/api/rollback-artifact', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cwd, artifactId, ...(title ? { title } : {}) }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `回滚失败（HTTP ${res.status}）`)
  return body
}

// ── S13-T3 素材整理与晋升 host 端点封装 ──

// 素材整理（登记感知）：from=画布登记素材路径，to=01_素材/<类别>；host moveFile 并同步素材节点登记，
// 返回 { ok, from, abs, rel, category, nodes }（abs=新绝对路径，本地节点要同步改防旧路径回写）。
export async function postOrganizeAsset({ cwd, from, to }) {
  const res = await fetch('/deepboard-dev/api/organize-asset', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cwd, from, to }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `素材整理失败（HTTP ${res.status}）`)
  return body
}

// 晋升一等动作：02_AI产出 产物 copyFile 进成品目录（原件不动，素材回收 Rxx 匹配不断），
// dest 缺省由 host 按类型定（text/transcript→03_草稿，其余→04_成片）；返回 { ok, artifact, abs, episode }。
export async function postPromoteArtifact({ cwd, artifactId, dest }) {
  const res = await fetch('/deepboard-dev/api/promote-artifact', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cwd, artifactId, ...(dest ? { dest } : {}) }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `晋升失败（HTTP ${res.status}）`)
  return body
}

// ── S16-B EM 只读适配器：EM 项目账本聚合摘要（emCwd 直传，不限本项目目录）──
export async function fetchEmSummary(emCwd) {
  const res = await fetch(`/deepboard-dev/api/em/summary?emCwd=${encodeURIComponent(emCwd ?? '')}`)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `EM 摘要读取失败（HTTP ${res.status}）`)
  return body
}

// ── S16-C kb 知识卡：vault 最近卡列表（感知落卡轮询用；vault 缺省=host 按 KB_VAULT/用户配置解析，
// 未配置时报错由调用方静默吞掉）+ 单卡读取（KbCardNode 活取）──
export async function fetchKbRecent(since = 0) {
  const res = await fetch(`/deepboard-dev/api/kb/recent?since=${encodeURIComponent(String(since ?? 0))}`)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `知识卡列表读取失败（HTTP ${res.status}）`)
  return body
}

export async function fetchKbCard(vault, file) {
  const res = await fetch(`/deepboard-dev/api/kb/card?vault=${encodeURIComponent(vault ?? '')}&file=${encodeURIComponent(file ?? '')}`)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `知识卡读取失败（HTTP ${res.status}）`)
  return body
}

// ── B12 画布镜头操作（在此后插入/上移/下移）──
// op={type:'insert-after',no,voice,visual?} | {type:'up'|'down',no}；返回 { ok, rows, remap, createdNo?, note }，
// remap=旧镜头编号→新编号的精确映射（client 据此本地改名镜头卡防并集复活双卡）。
// 注意 body.note：改动不回写逐字稿源 md（工作态口径），调用方可择要提示。
export async function postScriptOp({ cwd, op }) {
  const res = await fetch('/deepboard-dev/api/script/op', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cwd, op }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `镜头操作失败（HTTP ${res.status}）`)
  return body
}

// ── B17 阶段视图行内编辑：口播/画面/分镜三列直改 ──
// field：'voice'|'visual'=逐字稿行字段（不动句号编号）；'design'=脚本卡 cards[no].design
//（用户编辑记 human 来源、不推进阶段）。乐观 rev：过期提交回 409（error.conflict=true，
// error.body 带最新 episode 供即时对齐）；成功带全量 episode（调用方即时并屏）+ note（工作态口径）。
export async function postRowEdit({ cwd, no, field, text, rev }) {
  const res = await fetch('/deepboard-dev/api/script/row-edit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...(cwd ? { cwd } : {}), no, field, text, rev }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(body.error ?? `行编辑保存失败（HTTP ${res.status}）`)
    error.conflict = res.status === 409
    error.body = body
    throw error
  }
  return body
}

// ── B14 显式阶段推进：侧栏「进入下一阶段」/「跳过」唯一写入口 ──
// mode 缺省 advance（当前阶段记 done、下一阶段转 active）；mode='skip'=当前阶段显式标 skipped。
// 乐观 rev：过期提交回 409（error.conflict=true）。
export async function postStageAdvance({ cwd, rev, mode }) {
  const res = await fetch('/deepboard-dev/api/stages/advance', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cwd, rev, ...(mode ? { mode } : {}) }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(body.error ?? `阶段推进失败（HTTP ${res.status}）`)
    error.conflict = res.status === 409
    throw error
  }
  return body
}
