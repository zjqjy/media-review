// ── S13-T1 kind 硬推断表：write_artifact 登记时按实际文件扩展名纠正 AI 传的 kind ──
// AI 传错一律以实际文件为准（P18-1：AI 传参错误不再污染画布，产物卡显示真实类型）：
//   - 媒体类（视频/音频/图片/pdf）扩展名是硬证据 → 登记与显示都按扩展名纠正；
//   - 文本类（.md/.txt/.markdown）只定「显示类=文本」，语义类保留 AI 传的
//     text（普通文本）/ transcript（逐字稿谱系，逐句批注/素材回收都认它）；
//   - 表外扩展名（如 .bin）：AI 传的合法语义类照旧，缺省按 file。
// 预览另有 /deepboard-dev/api/file 的 MIME 白名单（index.js MIME_BY_EXT）把守，本表只管「登记/显示类型」。

// 扩展名 → 显示类 kind（小写比较，带点；kind 冲突时 host 静默纠正）
const MEDIA_KIND_EXTS = Object.freeze({
  video: ['.mp4', '.mov', '.webm', '.mkv', '.avi'],
  audio: ['.m4a', '.mp3', '.wav', '.aac', '.flac', '.ogg'],
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'],
  pdf: ['.pdf'],
  html: ['.html', '.htm'], // P34 网页产物：AI 给的 HTML 页面直接在画布实时渲染，不再截图当图片
})

// 文本语义类扩展名：显示类恒为文本，语义类（text/transcript）跟随 AI 传参
const TEXT_EXTS = new Set(['.md', '.txt', '.markdown'])

// 展平查询表（导出供单测实拍映射表）
export const DISPLAY_KIND_BY_EXT = Object.freeze(Object.fromEntries(
  Object.entries(MEDIA_KIND_EXTS).flatMap(([kind, exts]) => exts.map(ext => [ext, kind])),
))

// 合法登记 kind 集合（write_artifact 传参 enum + pdf 显示类）；表外扩展名兜底用它
const KNOWN_KINDS = new Set(['text', 'transcript', 'image', 'video', 'audio', 'file', 'pdf', 'html'])

// 扩展名 → 显示类 kind。aiKind 只在两处参与：文本语义类（保 text/transcript）与表外扩展名（合法语义类兜底）。
export function displayKindOf(ext, aiKind = '') {
  const normalized = String(ext ?? '').toLowerCase()
  if (TEXT_EXTS.has(normalized)) return aiKind === 'transcript' ? 'transcript' : 'text'
  const media = DISPLAY_KIND_BY_EXT[normalized]
  if (media !== undefined) return media
  return KNOWN_KINDS.has(aiKind) ? aiKind : 'file'
}
