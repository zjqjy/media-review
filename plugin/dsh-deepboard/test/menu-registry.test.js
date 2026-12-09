import test from 'node:test'
import assert from 'node:assert/strict'
import { PRESET_ZH, TINT_COLORS, buildMenu } from '../client/src/menu-registry.js'

// 便签基准 env：可删可复制（B18 copyable 白名单），未锁定
const STICKY_ENV = {
  kind: 'node',
  type: 'sticky',
  node: { id: 's1', type: 'sticky', data: {} },
  locked: false,
  deletable: true,
  copyable: true,
}

test('注册表：锁定卡不出现删除，解锁后恢复；锁定/解锁标签互切', () => {
  const locked = buildMenu({ ...STICKY_ENV, locked: true })
  assert.equal(locked.some(item => item.id === 'delete'), false, '锁定卡不出现删除（权限收敛在注册表）')
  assert.equal(locked.some(item => item.id === 'copy'), true, 'B18 复制不随锁定隐藏（复制只读不改卡）')
  const lock = locked.find(item => item.id === 'toggle-lock')
  assert.equal(lock.label, '解锁')
  assert.equal(lock.disabled, undefined, '解锁动作本身必须可点')
  const unlocked = buildMenu({ ...STICKY_ENV })
  assert.equal(unlocked.some(item => item.id === 'delete'), true)
  assert.equal(unlocked.find(item => item.id === 'toggle-lock').label, '锁定')
})

test('注册表：AI 卡全量分组（会话/重跑/全貌/切预设/通用），已绑定切预设置灰', () => {
  const env = {
    kind: 'node',
    type: 'ai',
    node: { id: 'ai1', type: 'ai', data: {} },
    locked: false,
    deletable: true,
    copyable: true,
    bound: false,
    presets: [{ id: 'ptc' }, { id: 'standard' }],
  }
  const items = buildMenu(env)
  const ids = items.map(item => item.id)
  for (const expected of ['bind-conversation', 'open-session', 'rerun-last', 'view-overview', 'switch-preset', 'toggle-lock', 'tint', 'toggle-collapse', 'delete', 'copy']) {
    assert.equal(ids.includes(expected), true, `AI 菜单应包含 ${expected}`)
  }
  const preset = items.find(item => item.id === 'switch-preset')
  assert.equal(preset.disabled, undefined, '未绑定的切预设可用')
  assert.deepEqual(preset.children.map(child => child.value), ['', 'ptc', 'standard'], '首项=宿主默认，其后跟预设清单')
  assert.equal(preset.children[1].label, PRESET_ZH.ptc, '预设名走中文显示')
  const bound = buildMenu({ ...env, bound: true })
  assert.equal(bound.find(item => item.id === 'switch-preset').disabled, true, '已绑定会话：切预设置灰（宿主限制）')
  assert.equal(bound.find(item => item.id === 'switch-preset').title.includes('宿主限制'), true)
})

test('注册表：产物分组——批注/挂回/对比/回滚/晋升/容器按状态出没与置灰', () => {
  const env = {
    kind: 'node',
    type: 'artifact',
    node: { id: 'n1', type: 'artifact', data: { art: 'text' } },
    locked: false,
    deletable: true,
    copyable: true,
    annotatable: true,
    hangable: true,
    isArtifact: true,
    isTextArt: true,
    hasPreviousVersion: true,
    hangBackSourceId: 'ai1',
    inContainer: false,
    hasPath: true,
    promotable: true,
  }
  const ids = buildMenu(env).map(item => item.id)
  for (const expected of ['send-to-ai', 'run-with-skill', 'annotate', 'hangback-copy', 'hangback-new', 'diff-previous', 'rollback', 'promote', 'pack-container', 'open-path', 'copy-path', 'delete', 'copy']) {
    assert.equal(ids.includes(expected), true, `产物菜单应包含 ${expected}`)
  }
  assert.equal(ids.includes('unpack-container'), false, '不在容器不给「移出容器」')
  // B18 拍板：产物卡复制=引用同一文件的登记副本（同 rel 多卡），标题注明「只删卡不删登记」
  const copy = buildMenu(env).find(item => item.id === 'copy')
  assert.match(copy.title, /登记副本/, '产物卡复制项标题带登记副本口径')
  const promote = buildMenu(env).find(item => item.id === 'promote')
  assert.match(promote.label, /晋升到成品目录/, 'S13-T3 晋升一等动作进 artifact 组')

  // 首版：diff/回滚置灰并给中文提示
  const first = buildMenu({ ...env, hasPreviousVersion: false })
  assert.equal(first.find(item => item.id === 'diff-previous').disabled, true)
  assert.equal(first.find(item => item.id === 'rollback').disabled, true)

  // 未在 episode 登记（promotable 缺省）：晋升项不出现
  assert.equal(buildMenu({ ...env, promotable: undefined }).some(item => item.id === 'promote'), false)

  // 原 AI 找不到：挂回复制副本置灰，挂到新 AI 仍可用
  const gray = buildMenu({ ...env, hangBackSourceId: '' })
  assert.equal(gray.find(item => item.id === 'hangback-copy').disabled, true)
  assert.equal(gray.find(item => item.id === 'hangback-new').disabled, undefined)

  // 媒体产物：无逐句批注、无 diff（文本类专属），但挂回/挂到照有（P31：挂回不再绑批注口径）、回滚/晋升保留
  const media = buildMenu({ ...env, annotatable: false, isTextArt: false })
  assert.equal(media.some(item => item.id === 'annotate'), false)
  assert.equal(media.some(item => item.id === 'diff-previous'), false)
  assert.equal(media.some(item => item.id === 'hangback-copy'), true, '媒体产物也能挂回原 AI（P31）')
  assert.equal(media.some(item => item.id === 'hangback-new'), true, '媒体产物也能挂到新 AI（P31）')
  assert.equal(media.some(item => item.id === 'rollback'), true)
  assert.equal(media.some(item => item.id === 'promote'), true)

  // 容器内：移出容器出现，打包隐藏
  const inside = buildMenu({ ...env, inContainer: true })
  assert.equal(inside.some(item => item.id === 'unpack-container'), true)
  assert.equal(inside.some(item => item.id === 'pack-container'), false)
})

test('注册表：镜头卡可删不给复制、批注挂回在位（P32 摘卡不动画稿）', () => {
  const shot = buildMenu({
    kind: 'node',
    type: 'shot',
    node: { id: 'R01', type: 'shot', data: { rxx: 'R01' } },
    locked: false,
    deletable: true,
    annotatable: true,
    hangable: true,
    hangBackSourceId: '',
  })
  assert.equal(shot.some(item => item.id === 'delete'), true, 'P32：镜头卡右键有删除（摘卡不动画稿）')
  assert.equal(shot.some(item => item.id === 'copy'), false, 'B18：镜头卡不给复制（P30 先例：同 rxx 两张卡无意义）')
  assert.equal(shot.some(item => item.id === 'script-managed'), false, '「镜头卡由脚本管理」禁用提示项退役')
  assert.equal(shot.find(item => item.id === 'hangback-copy').disabled, true, '原 AI 缺失挂回置灰')
  // 通用动作仍齐：锁定/颜色/折叠
  for (const expected of ['toggle-lock', 'tint', 'toggle-collapse']) {
    assert.equal(shot.some(item => item.id === expected), true)
  }
})

test('注册表：素材无登记路径不给系统打开/复制路径', () => {
  const withPath = buildMenu({
    kind: 'node', type: 'asset', node: { id: 'a1', type: 'asset', data: { path: 'D:\\x.png' } },
    locked: false, deletable: true, hasPath: true,
  })
  assert.equal(withPath.some(item => item.id === 'open-path'), true)
  assert.equal(withPath.some(item => item.id === 'copy-path'), true)
  const noPath = buildMenu({
    kind: 'node', type: 'asset', node: { id: 'a1', type: 'asset', data: {} },
    locked: false, deletable: true, hasPath: false,
  })
  assert.equal(noPath.some(item => item.id === 'open-path'), false)
  assert.equal(noPath.some(item => item.id === 'copy-path'), false)
})

test('注册表：素材「整理到…」子菜单（口播/参考/外部导入+取消）；无登记路径不出现', () => {
  const withPath = buildMenu({
    kind: 'node', type: 'asset', node: { id: 'a1', type: 'asset', data: { path: 'D:\\x.png' } },
    locked: false, deletable: true, hasPath: true,
  })
  const organize = withPath.find(item => item.id === 'organize')
  assert.ok(organize, '有登记路径给「整理到…」子菜单')
  assert.deepEqual(organize.children.map(child => child.label), ['口播', '参考', '外部导入', '取消'])
  assert.equal(organize.children[0].id, 'organize-to')
  assert.equal(organize.children[0].value, '01_素材/口播', '子项携带原始素材层归类目标')
  const noPath = buildMenu({
    kind: 'node', type: 'asset', node: { id: 'a1', type: 'asset', data: {} },
    locked: false, deletable: true, hasPath: false,
  })
  assert.equal(noPath.some(item => item.id === 'organize'), false, '无登记路径不给整理')
})

test('注册表：便签专属两动作；text 不带便签动作（任务口径）', () => {
  const sticky = buildMenu({ ...STICKY_ENV })
  assert.equal(sticky.some(item => item.id === 'to-ai-instruction'), true)
  assert.equal(sticky.some(item => item.id === 'to-wire-note'), true)
  const text = buildMenu({ ...STICKY_ENV, type: 'text', node: { id: 't1', type: 'text', data: {} } })
  assert.equal(text.some(item => item.id === 'to-ai-instruction'), false)
  assert.equal(text.some(item => item.id === 'delete'), true)
})

test('注册表：连线（编辑边注+删除）与空白处（B18 粘贴+新建三件套）', () => {
  const edge = buildMenu({ kind: 'edge' })
  assert.deepEqual(edge.map(item => item.id), ['edit-edge-note', 'delete-edge'])
  assert.equal(edge[0].editor, true, '编辑边注走行内输入框')
  // B18：粘贴项在空白处菜单首位，剪贴板有卡才启用；S17-E' 起新增「新建网页卡」（原工具条 + 网页 迁入右键）
  const empty = buildMenu({ kind: 'pane' })
  assert.deepEqual(empty.map(item => item.id), ['paste', 'new-sticky', 'new-text', 'new-link', 'new-ai'])
  assert.equal(empty.find(item => item.id === 'paste').disabled, true, '剪贴板空=粘贴置灰')
  const ready = buildMenu({ kind: 'pane', pasteReady: true })
  assert.equal(ready.find(item => item.id === 'paste').disabled, undefined, '剪贴板有卡=粘贴可用')
})

test('注册表：颜色标签 children=6 色板+清除', () => {
  const tint = buildMenu({ ...STICKY_ENV }).find(item => item.id === 'tint')
  const swatches = tint.children.filter(child => child.swatch !== undefined)
  assert.deepEqual(swatches.map(child => child.swatch), TINT_COLORS)
  const clear = tint.children.find(child => child.value === '')
  assert.equal(clear.label, '清除')
})

test('注册表：未知类型与空 env 回空清单（不渲染不炸）', () => {
  assert.deepEqual(buildMenu({ kind: 'node', type: 'unknown' }), [])
  assert.deepEqual(buildMenu({ kind: 'node', type: 'group' }), [])
  assert.deepEqual(buildMenu(null), [])
  assert.deepEqual(buildMenu(undefined), [])
})

test('注册表：B3 重命名——容器首次进菜单（renamable 门控），产物卡补重命名', () => {
  const group = buildMenu({ kind: 'node', type: 'group', node: { id: 'g1', type: 'group', data: {} }, renamable: true })
  assert.deepEqual(group.map(item => item.id), ['rename'], '容器右键=重命名（首个容器菜单）')
  const artifact = buildMenu({ kind: 'node', type: 'artifact', node: { id: 'n1', type: 'artifact', data: { art: 'text' } }, renamable: true, deletable: true })
  assert.equal(artifact.some(item => item.id === 'rename'), true, '产物卡菜单含重命名')
  // renamable 缺省（canvas 未给）不出现；锁定（renamable=false）不出现
  assert.equal(buildMenu({ kind: 'node', type: 'group', node: { id: 'g1', type: 'group', data: {} } }).some(item => item.id === 'rename'), false)
  assert.equal(buildMenu({ kind: 'node', type: 'artifact', node: { id: 'n1', type: 'artifact', data: {} }, renamable: false, deletable: true }).some(item => item.id === 'rename'), false, '锁定不可改名')
})
