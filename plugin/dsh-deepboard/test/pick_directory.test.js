import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PICK_DEGRADE_MESSAGE, createPickDirectory, pathFromStdout,
} from '../lib/pick_directory.js'

test('pathFromStdout：取最后一个非空行', () => {
  assert.equal(pathFromStdout('C:\\a\r\n\r\n'), 'C:\\a')
  assert.equal(pathFromStdout(''), '')
  assert.equal(pathFromStdout('\r\n'), '')
  assert.equal(pathFromStdout('F:\\v\nF:\\v\\第5期\n'), 'F:\\v\\第5期')
})

test('pickDirectory：electron 命中则不走 PowerShell', async () => {
  let powershellCalls = 0
  const pick = createPickDirectory({
    electronPick: async () => ({ ok: true, path: 'C:\\a' }),
    powershellPick: async () => { powershellCalls += 1; return { ok: true, path: 'F:\\b' } },
  })
  assert.deepEqual(await pick(), { ok: true, path: 'C:\\a' })
  assert.equal(powershellCalls, 0)
})

test('pickDirectory：electron 不可用/异常回退 PowerShell 路径', async () => {
  const pick = createPickDirectory({
    electronPick: async () => null,
    powershellPick: async () => ({ ok: true, path: 'F:\\v\\第5期' }),
  })
  assert.deepEqual(await pick(), { ok: true, path: 'F:\\v\\第5期' })
  const pick2 = createPickDirectory({
    electronPick: async () => { throw new Error('no electron') },
    powershellPick: async () => ({ ok: true, path: 'F:\\v' }),
  })
  assert.deepEqual(await pick2(), { ok: true, path: 'F:\\v' })
})

test('pickDirectory：PowerShell 取消/超时态 → canceled 而非 error', async () => {
  const pick = createPickDirectory({
    electronPick: async () => null,
    powershellPick: async () => ({ ok: false, canceled: true }),
  })
  assert.deepEqual(await pick(), { ok: false, canceled: true })
})

test('pickDirectory：PowerShell 机制本身不可用 → 第三级手填提示', async () => {
  const pick = createPickDirectory({
    electronPick: async () => null,
    powershellPick: async () => { throw new Error('powershell.exe 不可用：ENOENT') },
  })
  assert.deepEqual(await pick(), { ok: false, error: PICK_DEGRADE_MESSAGE })
})

test('pickDirectory：300ms 连发保护直接 canceled', async () => {
  let stamp = 1000
  const pick = createPickDirectory({ now: () => stamp, electronPick: async () => ({ ok: true, path: 'C:\\a' }) })
  assert.deepEqual(await pick(), { ok: true, path: 'C:\\a' })
  assert.deepEqual(await pick(), { ok: false, canceled: true })
  stamp += 301
  assert.deepEqual(await pick(), { ok: true, path: 'C:\\a' })
})
