import test from 'node:test'
import assert from 'node:assert/strict'
import { readRecents, upsertRecent } from '../client/src/recents.js'

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
  }
}

test('recents：upsert 新增置顶、title 缺省取 cwd', () => {
  const storage = fakeStorage()
  const first = upsertRecent({ cwd: 'F:\\a' }, storage)
  assert.equal(first.length, 1)
  assert.equal(first[0].cwd, 'F:\\a')
  assert.equal(first[0].title, 'F:\\a')
  assert.ok(first[0].openedAt.length > 0)
  const second = upsertRecent({ cwd: 'F:\\b', title: '第二期' }, storage)
  assert.equal(second.length, 2)
  assert.equal(second[0].cwd, 'F:\\b')
  assert.equal(second[0].title, '第二期')
  assert.deepEqual(readRecents(storage), second)
})

test('recents：同 cwd 更新 title+openedAt 并移到顶部', () => {
  const storage = fakeStorage()
  upsertRecent({ cwd: 'F:\\a', title: '旧标题' }, storage)
  const before = readRecents(storage)[0].openedAt
  const after = upsertRecent({ cwd: 'F:\\a', title: '换稿后的新标题' }, storage)
  assert.equal(after.length, 1)
  assert.equal(after[0].title, '换稿后的新标题')
  assert.ok(after[0].openedAt >= before, 'openedAt 应刷新')
})

test('recents：上限 10 条按时间倒序淘汰最旧', () => {
  const storage = fakeStorage()
  let last
  for (let index = 1; index <= 12; index += 1) {
    last = upsertRecent({ cwd: `F:\\v${index}`, title: `第${index}期` }, storage)
  }
  assert.equal(last.length, 10)
  assert.equal(last[0].cwd, 'F:\\v12')
  assert.equal(last.find(item => item.cwd === 'F:\\v12'), last[0])
  assert.equal(last.find(item => item.cwd === 'F:\\v11'), last[1])
  assert.equal(last.find(item => item.cwd === 'F:\\v1') ?? null, null)
  assert.equal(last.find(item => item.cwd === 'F:\\v2') ?? null, null)
  assert.ok(last.find(item => item.cwd === 'F:\\v3') !== undefined)
})

test('recents：坏 JSON/非法条目过滤为空', () => {
  const storage = fakeStorage({ 'dsh-deepboard-dev:recents': '{oops' })
  assert.deepEqual(readRecents(storage), [])
  const storage2 = fakeStorage({ 'dsh-deepboard-dev:recents': JSON.stringify([null, { cwd: '  ' }, { cwd: 'F:\\ok', title: 't' }]) })
  const list = readRecents(storage2)
  assert.equal(list.length, 1)
  assert.equal(list[0].cwd, 'F:\\ok')
  assert.deepEqual(upsertRecent({ cwd: '  ' }, storage2), list)
})
