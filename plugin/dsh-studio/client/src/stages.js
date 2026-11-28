// 与 lib/bootstrap.js 的 STAGE_KEYS 一一对应，顺序即流水线。
export const STAGES = [
  { key: 'research', label: '调研' },
  { key: 'outline', label: '大纲' },
  { key: 'script', label: '逐字稿' },
  { key: 'voiceover', label: '口播+粗剪' },
  { key: 'cards', label: '脚本' },
  { key: 'storyboard', label: '分镜' },
  { key: 'assets', label: '素材' },
  { key: 'compose', label: '合成' },
  { key: 'publish', label: '发布' },
  { key: 'review', label: '复盘' },
]
