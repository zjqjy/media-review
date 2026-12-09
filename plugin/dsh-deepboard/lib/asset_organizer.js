// ── S13-T3 素材三层身份约定（纯函数，host 端点与 client 菜单共用同一口径） ──
// | 身份     | 位置                                            | 规则                                   |
// | 原始素材 | 01_素材/<类别>/（口播/参考/外部导入/图片/视频…） | 只进不改，AI 只能归类（organize-asset） |
// | 中间素材 | 02_AI产出/<轮次>/（= bootstrap.js ARTIFACTS_ROOT） | 工作区=可弃可清，AI 自由操作            |
// | 成品素材 | 03_草稿/（逐字稿定稿）、04_成片/（整片/分段）     | 只允许晋升写入（promote-artifact），整理/直写一律 403 |
// 配套铁律（M2 断链课）：挪文件必须同步登记；晋升=copyFile（02_AI产出 原件不动，
// 素材回收.py 的 Rxx 文件名匹配以 02 原件为准，链路不断）。

// 原始素材层根目录与素材卡右键「整理到…」缺省三类（01_素材 下任意单级类别都是合法归类目标）
export const RAW_ASSETS_ROOT = '01_素材'
export const RAW_ASSET_CATEGORIES = ['口播', '参考', '外部导入']

// 中间素材层：与 lib/bootstrap.js 的 ARTIFACTS_ROOT 同值（复制字面量防环依赖，单测断言一致）
export const INTERMEDIATE_ROOT = '02_AI产出'

// 成品素材层根目录（晋升白名单）
export const DELIVERABLE_ROOTS = ['03_草稿', '04_成片']

// 反斜杠折成正斜杠 + 去首部 ./ 与 /（Windows 输入与项目内 rel 统一口径）
const relOf = value => String(value ?? '').replace(/\\/g, '/').replace(/^\.?\//, '')

// 相对路径 → 三层身份：'raw' | 'intermediate' | 'deliverable' | ''（约定外）
export function assetLayerOf(rel) {
  const normalized = relOf(rel)
  if (normalized === RAW_ASSETS_ROOT || normalized.startsWith(`${RAW_ASSETS_ROOT}/`)) return 'raw'
  if (normalized === INTERMEDIATE_ROOT || normalized.startsWith(`${INTERMEDIATE_ROOT}/`)) return 'intermediate'
  for (const root of DELIVERABLE_ROOTS) {
    if (normalized === root || normalized.startsWith(`${root}/`)) return 'deliverable'
  }
  return ''
}

// 整理目标校验：只允许 01_素材/<单级类别>/（原始素材层归类，AI 只能归类不能挪层）。
// 合法回类别名（如 '口播'）；非法（成品目录/中间层/多级嵌套/./.. 等）一律回 null，由调用方报 403。
export function organizeTargetCategoryOf(to) {
  const normalized = relOf(to).replace(/\/+$/, '')
  const root = `${RAW_ASSETS_ROOT}/`
  if (normalized.startsWith(root) === false) return null
  const category = normalized.slice(root.length)
  // 只收单级类别：嵌套子目录与 ./.. 这类越层/越界目标不收
  if (category === '' || category === '.' || category === '..' || category.includes('/')) return null
  return category
}

// 晋升白名单（按产物类型）：text/transcript（逐字稿定稿）→ 03_草稿；媒体/文件 → 04_成片。
export function promoteDestWhitelist(kind) {
  if (kind === 'text' || kind === 'transcript') return ['03_草稿']
  return ['04_成片']
}

// dest 是否在该类型的晋升白名单内
export function isAllowedPromoteDest(kind, dest) {
  return promoteDestWhitelist(kind).includes(String(dest ?? ''))
}
