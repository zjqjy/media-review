import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CLIPBOARD_KEY, CLIPBOARD_MIME, COPYABLE_TYPES, PASTE_OFFSET,
  loadClipboard, pastePlacement, payloadForProject, readClipboardPayload, saveClipboard, serializeCopy,
} from '../client/src/clipboard.js'

// ── B18 画布复制粘贴：剪贴板纯函数钉住 ──
// 口径：便签/文本/AI 可复制（AI 副本不绑会话）；素材/产物=同 rel 登记副本；镜头卡/容器/网页卡拒复制。

const STICKY = { id: 'sticky1', type: 'sticky', position: { x: 100, y: 200 }, data: { text: '便签内容' } }
const AI_WITH_CONV = {
  id: 'ai1',
  type: 'ai',
  position: { x: 300, y: 200 },
  data: { instruction: '写一版分镜', conversation: 'conv123', clonedFrom: 'ai0', agentPreset: 'ptc' },
}
const ASSET = { id: 'asset1', type: 'asset', position: { x: 0, y: 0 }, data: { path: 'D:\\p\\图.png', note: '备注' } }
const ARTIFACT = { id: 'artifact1', type: 'artifact', position: { x: 500, y: 100 }, data: { art: 'text', title: 'AI 回复', rel: '02_AI产出/t1/r1.md', mime: 'text/markdown' } }
const SHOT = { id: 'R01', type: 'shot', position: { x: 0, y: 0 }, data: { rxx: 'R01' } }
const GROUP = { id: 'group1', type: 'group', position: { x: 0, y: 0 }, data: { title: '容器 1', members: [] } }
const LINK = { id: 'link1', type: 'link', position: { x: 0, y: 0 }, data: { url: 'https://x' } }
const SIZED = { id: 'sticky9', type: 'sticky', position: { x: 0, y: 0 }, data: { text: 'x', cardWidth: 420, cardHeight: 300, locked: true, tint: '#e05a5a', collapsed: true } }

function fakeStorage() {
  const map = new Map()
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
  }
}

test('serializeCopy：类型保真 + 卡种白名单 data 照抄（text/path/rel/instruction）', () => {
  const payload = serializeCopy([STICKY, ASSET, ARTIFACT], [STICKY, ASSET, ARTIFACT])
  assert.equal(payload.version, 1)
  assert.deepEqual(payload.nodes.map(node => node.type), ['sticky', 'asset', 'artifact'])
  assert.equal(payload.nodes[0].data.text, '便签内容')
  assert.equal(payload.nodes[1].data.path, 'D:\\p\\图.png')
  assert.equal(payload.nodes[1].data.note, '备注', '素材备注照抄')
  assert.equal(payload.nodes[2].data.rel, '02_AI产出/t1/r1.md', '产物 rel 照抄=引用同一文件的登记副本')
  assert.equal(payload.nodes[2].data.title, 'AI 回复')
  assert.equal(payload.nodes[2].data.mime, 'text/markdown')
})

test('serializeCopy：AI 副本清会话绑定（conversation/clonedFrom 不随复制），指令/预设照抄', () => {
  const payload = serializeCopy([AI_WITH_CONV], [AI_WITH_CONV])
  const data = payload.nodes[0].data
  assert.equal(data.instruction, '写一版分镜', '指令照抄便于复用')
  assert.equal(data.agentPreset, 'ptc', '预设照抄（同款预设复用）')
  assert.equal('conversation' in data, false, '会话绑定不随复制=新卡不绑会话（拍板口径）')
  assert.equal('clonedFrom' in data, false, '挂回来源标记不随复制')
})

test('serializeCopy：尺寸照抄（cardWidth/cardHeight），locked/tint/collapsed 不抄', () => {
  const payload = serializeCopy([SIZED], [SIZED])
  const data = payload.nodes[0].data
  assert.equal(data.cardWidth, 420)
  assert.equal(data.cardHeight, 300)
  assert.equal('locked' in data, false, '锁定不随复制（副本应该是干净的）')
  assert.equal('tint' in data, false)
  assert.equal('collapsed' in data, false)
})

test('serializeCopy：镜头卡/容器/网页卡拒复制（P30 先例）；混合多选只收可复制卡', () => {
  assert.equal(serializeCopy([SHOT], [SHOT]), null, '镜头卡单选=null')
  assert.equal(serializeCopy([GROUP], [GROUP]), null, '容器单选=null')
  assert.equal(serializeCopy([LINK], [LINK]), null, '网页卡单选=null')
  assert.equal(serializeCopy([], [STICKY]), null, '空选=null')
  const mixed = serializeCopy([SHOT, STICKY, GROUP, ASSET], [SHOT, STICKY, GROUP, ASSET])
  assert.deepEqual(mixed.nodes.map(node => node.type), ['sticky', 'asset'], '混合多选静默剔除不可复制卡')
})

test('serializeCopy：位置双存——容器成员存相对位+绝对位（容器没了粘贴不软飞）', () => {
  const group = { id: 'g1', type: 'group', position: { x: 1000, y: 500 }, data: { title: '容器' } }
  const member = { id: 'sticky2', type: 'sticky', position: { x: 40, y: 30 }, parentId: 'g1', data: { text: '成员' } }
  const payload = serializeCopy([member], [member, group])
  assert.deepEqual(payload.nodes[0].position, { x: 40, y: 30 }, 'position=容器内相对位')
  assert.deepEqual(payload.nodes[0].absPosition, { x: 1040, y: 530 }, 'absPosition=逐级上溯绝对位')
  assert.equal(payload.nodes[0].parentId, 'g1')
})

test('readClipboardPayload：合法载荷 round-trip；损坏 JSON/版本/空节点/非法卡种一律 null', () => {
  const payload = serializeCopy([STICKY], [STICKY])
  const raw = JSON.stringify(payload)
  assert.deepEqual(readClipboardPayload(raw).nodes[0].type, 'sticky')
  assert.equal(readClipboardPayload('not-json'), null, '损坏 JSON=null')
  assert.equal(readClipboardPayload(''), null, '空串=null')
  assert.equal(readClipboardPayload('null'), null)
  assert.equal(readClipboardPayload(JSON.stringify({ version: 2, nodes: payload.nodes })), null, '版本不符=null')
  assert.equal(readClipboardPayload(JSON.stringify({ version: 1, nodes: [] })), null, '空节点数组=null')
  assert.equal(readClipboardPayload(JSON.stringify({ version: 1, nodes: [{ type: 'shot', data: {} }] })), null, '非法卡种=null')
  assert.equal(readClipboardPayload(JSON.stringify({ version: 1, nodes: [null] })), null)
  assert.equal(readClipboardPayload(undefined), null, '非字符串=null')
})

test('saveClipboard/loadClipboard：localStorage 双写 round-trip（刷新后仍可粘）+ 存储损坏兜底', () => {
  const storage = fakeStorage()
  const payload = serializeCopy([AI_WITH_CONV], [AI_WITH_CONV])
  saveClipboard(payload, storage)
  assert.equal(storage.getItem(CLIPBOARD_KEY) !== null, true, '已写入 dsh-deepboard-dev.clipboard 键')
  const loaded = loadClipboard(storage)
  assert.deepEqual(loaded.nodes[0].data.instruction, '写一版分镜')
  assert.equal(loaded.nodes[0].data.conversation, undefined, '回读后仍无会话绑定')
  // 存储损坏：读出非法 JSON → null（按剪贴板不可用处理）
  storage.setItem(CLIPBOARD_KEY, '{{{')
  assert.equal(loadClipboard(storage), null)
  // 写入失败（配额/隐私模式）：不炸，仅内存态
  assert.doesNotThrow(() => saveClipboard(payload, { setItem: () => { throw new Error('quota') } }))
  // 存储缺 key：null
  assert.equal(loadClipboard(fakeStorage()), null)
})

test('pastePlacement：新 id 生成 + 右下偏移 +48 + 类型/数据保真（Ctrl+V 源卡右下落位）', () => {
  const payload = serializeCopy([STICKY, STICKY], [STICKY, STICKY])
  const existing = [STICKY]
  const { nodes } = pastePlacement(payload, existing, null)
  assert.equal(nodes.length, 2)
  assert.equal(nodes[0].id, 'sticky2', '新 id=现有最大序号+1')
  assert.equal(nodes[1].id, 'sticky3', '同批多张 id 连号不撞')
  assert.deepEqual(nodes[0].position, { x: 100 + PASTE_OFFSET, y: 200 + PASTE_OFFSET }, '源位右下偏移')
  assert.equal(nodes[0].type, 'sticky')
  assert.deepEqual(nodes[0].data, { text: '便签内容' }, 'data 保真')
  assert.equal(existing.length, 1, '入参节点数组不 mutate')
})

test('pastePlacement：容器在场保留 parentId+相对位；容器已删回绝对位（防悬空软飞）', () => {
  const group = { id: 'g1', type: 'group', position: { x: 1000, y: 500 }, data: { title: '容器' } }
  const member = { id: 'sticky2', type: 'sticky', position: { x: 40, y: 30 }, parentId: 'g1', data: { text: '成员' } }
  const payload = serializeCopy([member], [member, group])
  // 容器还在：相对位跟容器走（新成员也进容器）
  const withGroup = pastePlacement(payload, [member, group], null).nodes[0]
  assert.equal(withGroup.parentId, 'g1')
  assert.equal(withGroup.extent, 'parent')
  assert.deepEqual(withGroup.position, { x: 40 + PASTE_OFFSET, y: 30 + PASTE_OFFSET })
  // 容器没了：绝对位兜底，无悬空 parentId（B10 同款口径）
  const withoutGroup = pastePlacement(payload, [], null).nodes[0]
  assert.equal(withoutGroup.parentId, undefined)
  assert.deepEqual(withoutGroup.position, { x: 1040 + PASTE_OFFSET, y: 530 + PASTE_OFFSET })
})

test('pastePlacement：右键粘贴 origin=鼠标位置，多张逐张错开不叠', () => {
  const payload = serializeCopy([STICKY, ASSET], [STICKY, ASSET])
  const { nodes } = pastePlacement(payload, [], { x: 60, y: 70 })
  assert.deepEqual(nodes[0].position, { x: 60, y: 70 }, '首张落鼠标位置')
  assert.deepEqual(nodes[1].position, { x: 60 + PASTE_OFFSET, y: 70 + PASTE_OFFSET }, '后续逐张错开')
  assert.equal(nodes[1].type, 'asset')
  // 反复粘贴同一载荷每次出新 id（可重复粘贴）
  const again = pastePlacement(payload, [...nodes], null).nodes[0]
  assert.notEqual(again.id, nodes[0].id)
})

test('payloadForProject：同项目原样放行；跨项目剔除素材/产物留纯内容卡；全剔除=null', () => {
  const full = { version: 1, cwd: 'D:\\a', nodes: serializeCopy([STICKY, ASSET, ARTIFACT], [STICKY, ASSET, ARTIFACT]).nodes }
  assert.equal(payloadForProject(full, 'D:\\a'), full, '同项目原样返回')
  const cross = payloadForProject(full, 'D:\\b')
  assert.deepEqual(cross.nodes.map(node => node.type), ['sticky'], '跨项目只留纯内容卡（便签/文本/AI）')
  assert.equal(cross.cwd, 'D:\\b', '项目戳更新')
  const filesOnly = { version: 1, cwd: 'D:\\a', nodes: serializeCopy([ASSET, ARTIFACT], [ASSET, ARTIFACT]).nodes }
  assert.equal(payloadForProject(filesOnly, 'D:\\b'), null, '纯文件卡跨项目全剔除=null')
  // 无项目戳（旧载荷）不设防：原样返回
  const unstamped = { version: 1, cwd: '', nodes: full.nodes }
  assert.equal(payloadForProject(unstamped, 'D:\\b'), unstamped)
  assert.equal(payloadForProject(null, 'D:\\a'), null)
})

test('常量口径：MIME/键名/白名单/偏移钉住（client 与注册表同一份）', () => {
  assert.equal(CLIPBOARD_MIME, 'application/x-dsh-deepboard-dev-card')
  assert.equal(CLIPBOARD_KEY, 'dsh-deepboard-dev.clipboard')
  assert.deepEqual([...COPYABLE_TYPES].sort(), ['ai', 'artifact', 'asset', 'sticky', 'text'], '镜头卡/容器/网页卡不在白名单')
  assert.equal(PASTE_OFFSET, 48, '对齐既有 +48 偏移口径')
})
