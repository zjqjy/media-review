import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const distFile = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'client.js')
const bundle = readFileSync(distFile, 'utf8')

test('client 产物存在、非空且体量达 React+React Flow 打包规模', () => {
  assert.ok(bundle.length > 50 * 1024, `dist/client.js 应大于 50KB，实际 ${bundle.length} 字节`)
})

test('client 产物是 rc.5 PendingScript 直载的自执行 IIFE（幂等）', () => {
  // rc.5 对第三方 dsh.client 插件=PendingScript 裸脚本直接执行且可能 eval 两次（console 实锤：
  // CJS 产物炸 exports is not defined；非闭包形态炸 Identifier already declared）。
  // 契约=自执行 IIFE+幂等守卫，禁 exports/module。
  assert.ok(!bundle.includes('__dshStudioBooted'), '不得用 boot 守卫（守卫会让 unmount 后的第二次 eval 无法自愈，overlay 消失不恢复）')
  assert.ok(bundle.includes('__ModuleLoader__.load'), '应自调 __ModuleLoader__.load（PendingScript 直载路径，双 eval 靠 apply 幂等自愈）')
  assert.ok(!/^exports\./m.test(bundle) && !bundle.includes('exports.apply='), '不得依赖 exports 全局（裸脚本未定义）')
  assert.ok(!bundle.includes('module.exports='), '不得依赖 module 全局')
  assert.ok(bundle.includes('studio: client overlay'), '应包含卸载清理 effect 标记')
})

test('client 产物是可解析的 IIFE 脚本（node --check）', () => {
  execFileSync(process.execPath, ['--check', distFile])
})

test('client 产物包含 React 与 React Flow 产物特征', () => {
  assert.ok(bundle.includes('react-dom'), '应包含 react-dom 产物特征')
  assert.ok(bundle.includes('react-flow__'), '应包含 React Flow 类名产物特征')
  assert.ok(bundle.includes('@layer xyflow'), '应包含内联的 xyflow 样式')
  assert.ok(bundle.includes('studio-switch'), '应包含顶部切换 pill 样式/结构')
})

test('client 产物携带中文 UI 文案与 API 路径', () => {
  for (const text of ['工作台', '对话', 'AI 处理器', 'deepboard-dev/api/canvas']) {
    assert.ok(bundle.includes(text), `应包含文案/路径：${text}`)
  }
})

test('client 产物携带发 AI 桥、prompt 模板与工具回写特征（M4）', () => {
  for (const text of ['studio_write_card', '发给 AI', 'prompt(', '没有正在打开的会话']) {
    assert.ok(bundle.includes(text), `应包含 M4 桥/模板特征：${text}`)
  }
})

test('client 产物携带画布内初始化向导特征', () => {
  for (const text of ['项目目录', '逐字稿 md 路径', '初始化', 'deepboard-dev/api/bootstrap']) {
    assert.ok(bundle.includes(text), `应包含初始化向导特征：${text}`)
  }
})

test('client 产物携带打开/新建项目、目录浏览与多会话特征', () => {
  for (const text of ['打开项目', '新建项目', 'pick-directory', '新建会话', '在会话中打开', '暂不绑定']) {
    assert.ok(bundle.includes(text), `应包含项目/多会话特征：${text}`)
  }
})

test('client 产物携带素材节点与发送前预览特征', () => {
  for (const text of ['+ 素材', '发送预览（可直接编辑）', '发送预览 · 输入全貌', '项目目录：']) {
    assert.ok(bundle.includes(text), `应包含素材/预览特征：${text}`)
  }
})

test('client 产物无硬编码模型标签且带 CDP 调试钩子', () => {
  assert.equal(bundle.includes('glm-5.4'), false, '不应残留硬编码模型标签')
  assert.ok(bundle.includes('__studioCtx'), '应包含 CDP 调试钩子')
  assert.ok(bundle.includes('模型跟随会话'), '应包含模型跟随会话灰字')
})

test('client 产物携带 M6 容器与产物渲染特征', () => {
  for (const text of ['打包为容器', '解散容器', '产物未就绪', '/deepboard-dev/api/file']) {
    assert.ok(bundle.includes(text), `应包含 M6 特征：${text}`)
  }
})

test('client 产物携带 N3 交互重映射与死区修复特征', () => {
  // 交互重映射：键位配置经 canvas_keys.js 进产物（esbuild 不改属性名，props 名可检索）
  for (const text of ['panActivationKeyCode', 'panOnDrag', 'zoomOnScroll', 'deleteKeyCode']) {
    assert.ok(bundle.includes(text), `应包含 N3 交互配置特征：${text}`)
  }
  // 快捷键说明浮层：键位表与面板结构随产物打包
  for (const text of ['画布键位', 'canvas-shortcuts', 'canvas-keymap-toggle', '空白左键拖']) {
    assert.ok(bundle.includes(text), `应包含 N3 键位浮层特征：${text}`)
  }
  // 死区修复：sticky/text 卡头把手类名进产物
  for (const text of ['sticky-title', 'text-title']) {
    assert.ok(bundle.includes(text), `应包含 N3 死区修复特征：${text}`)
  }
})
