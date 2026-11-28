import test from 'node:test'
import assert from 'node:assert/strict'
import { createPickDirectory } from '../lib/pick_directory.js'
import {
  PICK_FILE_DEGRADE_MESSAGE, pickFile, runElectronFileDialog, runPowerShellFileDialog, setPickFileRunners,
} from '../lib/pick_file.js'

test('pickFile：PowerShell 注入返回路径（单例）', async t => {
  setPickFileRunners({ powershell: async () => ({ ok: true, path: 'F:\\稿\\逐字稿.md' }) })
  t.after(() => setPickFileRunners({ powershell: runPowerShellFileDialog }))
  assert.deepEqual(await pickFile(), { ok: true, path: 'F:\\稿\\逐字稿.md' })
})

test('pickFile：取消/超时态 → canceled 而非 error', async () => {
  const pick = createPickDirectory({
    electronPick: runElectronFileDialog,
    powershellPick: async () => ({ ok: false, canceled: true }),
    degradeMessage: PICK_FILE_DEGRADE_MESSAGE,
  })
  assert.deepEqual(await pick(), { ok: false, canceled: true })
})

test('pickFile：机制不可用 → 第三级文件手填提示', async () => {
  const pick = createPickDirectory({
    electronPick: async () => { throw new Error('no electron') },
    powershellPick: async () => { throw new Error('powershell.exe 不可用：ENOENT') },
    degradeMessage: PICK_FILE_DEGRADE_MESSAGE,
  })
  assert.deepEqual(await pick(), { ok: false, error: PICK_FILE_DEGRADE_MESSAGE })
})

test('pickFile：electron 命中则不走 PowerShell', async () => {
  let powershellCalls = 0
  const pick = createPickDirectory({
    electronPick: async () => ({ ok: true, path: 'E:\\vault\\稿.md' }),
    powershellPick: async () => { powershellCalls += 1; return { ok: true, path: 'F:\\x.md' } },
    degradeMessage: PICK_FILE_DEGRADE_MESSAGE,
  })
  assert.deepEqual(await pick(), { ok: true, path: 'E:\\vault\\稿.md' })
  assert.equal(powershellCalls, 0)
})
