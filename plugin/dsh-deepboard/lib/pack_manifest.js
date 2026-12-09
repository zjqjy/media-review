// ── S17-A 工作流包 manifest v2：四件套 schema + 校验（纯层，node --test 可测）──
// S17 plan R0-3：包 manifest 四件套 = stages（阶段）/ elements（新建入口）/ capabilities（能力组）
// / playbook（AI 剧本：{skill} 引用现成技能优先，{inline} 内联指令兜底）。
// v1 兼容：能力包清单 {name, description, skill?, recommendStages?} 天然是合法 v2（四件套全可选，
// 不声明=该维度不启用）——存量 .canvas-packs 零迁移。
// 校验口径：宽容——坏项逐条丢弃、errors 全程收集（S17-B 绑定 UI / 诊断用），只有 manifest 本身
// 非对象才整体拒收（返回 pack=null）。theme（R0-9 皮肤）本期只校验形状不消费（S17-F 消费）。
// 纯 JS：不碰 fs（读文件在 lib/packs.js 扫描层），零依赖可单测。

// playbook 两种形态的键名：skill=引用现成技能（如 /em）；inline=内联指令文本（多段用 \n 分行）。
// 同一 playbook 同时声明 skill+inline 视为歧义，整体丢弃（errors 记一条），宁缺勿错。

// ── S17-B/C 包 id 常量（纯层，client bundle 可 import——pack_binding.js 是 host 端 fs 层不可进 client）──
// R0-7 存量自动认领的目标包：官方媒体包（S17-E 包化后它升级为媒体工作流包，id 不变，向前兼容）
export const MEDIA_PACK_ID = 'official:media'
// EM 官方包（S16-B 只读卡种；S17-E 起升级为 EM 插件包，id 不变）
export const EM_PACK_ID = 'official:em'

// 数组字段通用：取数组，其余（非数组）回 null 由调用方记 errors
function arrayOf(value) {
  return Array.isArray(value) ? value : null
}

// 非空字符串（trim 后）→ 回 trim 值；其余回 ''
function textOf(value) {
  return typeof value === 'string' ? value.trim() : ''
}

// 条目合法性：对象且非数组（数组项/原始值静默滤掉，errors 索引保持原数组下标）
function isItem(item) {
  return item !== null && typeof item === 'object' && Array.isArray(item) === false
}

// stages 校验：[{key, label?, description?}]，裸字符串项=只给 key（label 回落 key）。
// key 必须非空字符串；同 key 去重（保留首个）；label 缺省=key；description 可选。
// errors 的 index 用原数组下标（坏项隔在中间不挤偏后项的定位）。
function stagesOf(manifest, errors) {
  const raw = arrayOf(manifest.stages)
  if (raw === null) {
    if (manifest.stages !== undefined) {
      errors.push({ path: 'stages', message: '应为数组（每项 {key, label?, description?} 或裸阶段 key 字符串）' })
    }
    return undefined
  }
  const out = []
  const seen = new Set()
  for (const [index, item] of raw.entries()) {
    // 裸字符串项：等价 {key: 字符串}（填表最简形态）；其余非对象项静默滤掉
    const source = typeof item === 'string' ? { key: item } : (isItem(item) ? item : null)
    if (source === null) continue
    const key = textOf(source.key)
    if (key === '') {
      errors.push({ path: `stages[${index}]`, message: '缺非空 key（阶段 key 是包内唯一标识）' })
      continue
    }
    if (seen.has(key)) continue // 重复 key 静默去重（保留首个，不算错误）
    seen.add(key)
    const description = textOf(source.description)
    out.push({
      key,
      label: textOf(source.label) !== '' ? textOf(source.label) : key,
      ...(description !== '' ? { description } : {}),
    })
  }
  return out.length > 0 ? out : undefined
}

// elements 校验：[{kind, label?, description?}]——新建入口声明（工具条/右键过滤的数据源，
// S17-C 消费）。kind=卡种 key（须与卡种注册表对上，加载层不验存在性——注册表运行时可用）。
function elementsOf(manifest, errors) {
  const raw = arrayOf(manifest.elements)
  if (raw === null) {
    if (manifest.elements !== undefined) {
      errors.push({ path: 'elements', message: '应为数组（每项 {kind, label?, description?}）' })
    }
    return undefined
  }
  const out = []
  const seen = new Set()
  for (const [index, item] of raw.entries()) {
    if (isItem(item) === false) continue
    const kind = textOf(item.kind)
    if (kind === '') {
      errors.push({ path: `elements[${index}]`, message: '缺非空 kind（卡种 key，与卡种注册表对上才可建）' })
      continue
    }
    if (seen.has(kind)) continue
    seen.add(kind)
    const description = textOf(item.description)
    out.push({
      kind,
      label: textOf(item.label) !== '' ? textOf(item.label) : kind,
      ...(description !== '' ? { description } : {}),
    })
  }
  return out.length > 0 ? out : undefined
}

// capabilities 校验：[{name, id?, description?, skill?}]——能力组声明（palette/挂载的数据源，
// S17-C/D 消费）。name 必填非空；id 缺省回落 name；skill=该能力建议用的技能引用。
function capabilitiesOf(manifest, errors) {
  const raw = arrayOf(manifest.capabilities)
  if (raw === null) {
    if (manifest.capabilities !== undefined) {
      errors.push({ path: 'capabilities', message: '应为数组（每项 {name, id?, description?, skill?}）' })
    }
    return undefined
  }
  const out = []
  const seen = new Set()
  for (const [index, item] of raw.entries()) {
    if (isItem(item) === false) continue
    const name = textOf(item.name)
    if (name === '') {
      errors.push({ path: `capabilities[${index}]`, message: '缺非空 name（能力展示名）' })
      continue
    }
    const id = textOf(item.id) !== '' ? textOf(item.id) : name
    if (seen.has(id)) continue
    seen.add(id)
    const description = textOf(item.description)
    const skill = textOf(item.skill)
    out.push({
      id,
      name,
      ...(description !== '' ? { description } : {}),
      ...(skill !== '' ? { skill } : {}),
    })
  }
  return out.length > 0 ? out : undefined
}

// playbook 校验：{skill}（引用技能）或 {inline}（内联指令），二选一；裸字符串=skill 简写。
// 同时声明 skill+inline = 歧义 → 整体丢弃 + errors（宁缺勿错：错剧本比没剧本更危险）。
function playbookOf(manifest, errors) {
  if (manifest.playbook === undefined) return undefined
  let raw = manifest.playbook
  if (typeof raw === 'string') raw = { skill: raw } // 填表最简形态："playbook": "em"
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ path: 'playbook', message: '应为 {skill} / {inline} / 裸技能名字符串' })
    return undefined
  }
  const skill = textOf(raw.skill)
  const inline = typeof raw.inline === 'string' ? raw.inline : ''
  if (skill !== '' && inline.trim() !== '') {
    errors.push({ path: 'playbook', message: 'skill 与 inline 只能声明其一（歧义即丢弃）' })
    return undefined
  }
  if (skill !== '') return { skill }
  if (inline.trim() !== '') return { inline }
  errors.push({ path: 'playbook', message: 'skill 与 inline 均为空（剧本无内容，丢弃）' })
  return undefined
}

// brand 校验（S17-E 侧栏品牌随包）：{name, sub?}，name 必填非空才收（否则省略=调用方回包名/裸品牌）。
// L2 声明包可声明自己的品牌（侧栏大字与副标题），与 L1 官方包的 brand 字段同构。
function brandOf(manifest, errors) {
  if (manifest.brand === undefined) return undefined
  const raw = manifest.brand
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ path: 'brand', message: '应为对象 {name, sub?}' })
    return undefined
  }
  const name = textOf(raw.name)
  if (name === '') {
    errors.push({ path: 'brand', message: '缺非空 name（侧栏品牌名；不声明则回退包名）' })
    return undefined
  }
  const sub = textOf(raw.sub)
  return { name, ...(sub !== '' ? { sub } : {}) }
}

// theme 校验（R0-9 皮肤，S17-F 消费）：{CSS 变量名: 值} 平面对象，值一律转字符串。
// 非对象/嵌套对象/数组值丢弃 + errors；键须形如 CSS 自定义属性或已知主题维度键。
function themeOf(manifest, errors) {
  if (manifest.theme === undefined) return undefined
  const raw = manifest.theme
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ path: 'theme', message: '应为平面对象（{变量名: 值}）' })
    return undefined
  }
  const out = {}
  let bad = 0
  for (const [key, value] of Object.entries(raw)) {
    const name = textOf(key)
    if (name === '' || (typeof value !== 'string' && typeof value !== 'number')) { bad += 1; continue }
    out[name] = String(value)
  }
  if (bad > 0) errors.push({ path: 'theme', message: `${bad} 项变量值非法（仅字符串/数字）已丢弃` })
  return Object.keys(out).length > 0 ? out : undefined
}

// ── 入口：manifest 对象 → { pack, errors } ──
// pack=null 仅当 manifest 非对象（数组/原始值）——扫描层据此跳过该包。
// 其余一切宽容：v1 字段（name/description/skill/recommendStages）原样透传，v2 四件套坏项
// 逐条丢弃。调用方把 pack 与 id/source/dir 拼成完整包条目。
export function validatePackManifest(manifest, { dirName = 'pack' } = {}) {
  const errors = []
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { pack: null, errors: [{ path: '', message: 'manifest 不是 JSON 对象（数组/原始值），整包拒收' }] }
  }
  const name = textOf(manifest.name) !== '' ? textOf(manifest.name) : dirName
  const description = textOf(manifest.description)
  const skill = textOf(manifest.skill)
  // v1 阶段推荐声明（S16-E）：数组滤非字符串项+trim，空结果省略（与不设同义）
  const recommendRaw = Array.isArray(manifest.recommendStages)
    ? manifest.recommendStages.filter(item => typeof item === 'string' && item.trim() !== '').map(item => item.trim())
    : undefined
  if (manifest.recommendStages !== undefined && Array.isArray(manifest.recommendStages) === false) {
    errors.push({ path: 'recommendStages', message: '应为字符串数组（阶段 key 列表）' })
  }
  // 四件套各算一次（校验器有副作用：往 errors 收集问题，调两次会记双份）
  const stages = stagesOf(manifest, errors)
  const elements = elementsOf(manifest, errors)
  const capabilities = capabilitiesOf(manifest, errors)
  const playbook = playbookOf(manifest, errors)
  const brand = brandOf(manifest, errors)
  const theme = themeOf(manifest, errors)
  const pack = {
    name,
    ...(description !== '' ? { description } : {}),
    ...(skill !== '' ? { skill } : {}),
    ...(recommendRaw !== undefined && recommendRaw.length > 0 ? { recommendStages: recommendRaw } : {}),
    ...(stages !== undefined ? { stages } : {}),
    ...(elements !== undefined ? { elements } : {}),
    ...(capabilities !== undefined ? { capabilities } : {}),
    ...(playbook !== undefined ? { playbook } : {}),
    ...(brand !== undefined ? { brand } : {}),
    ...(theme !== undefined ? { theme } : {}),
  }
  return { pack, errors }
}
