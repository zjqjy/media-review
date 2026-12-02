import { execFile } from 'node:child_process'

// 三级降级：Electron dialog → PowerShell FolderBrowserDialog（仓库 S6/S7 同族惯用法）→ 手填提示。
const POWERSHELL_COMMAND = "Add-Type -AssemblyName System.Windows.Forms; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $d=New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description='选择项目目录'; if($d.ShowDialog() -eq 'OK'){ $d.SelectedPath }"

export const PICK_DEGRADE_MESSAGE = '当前宿主不支持原生目录对话框，请手填路径'
export const PICK_TIMEOUT_MS = 120000
const PICK_DEBOUNCE_MS = 300

export function pathFromStdout(stdout) {
  const line = String(stdout ?? '').split(/\r?\n/).map(item => item.trim()).filter(item => item !== '').pop()
  return line ?? ''
}

export async function runElectronDialog() {
  const electronModule = await import('electron')
  const electron = electronModule?.default ?? electronModule
  const dialog = electron?.dialog
  if (dialog === undefined) return null
  const options = { title: '选择项目目录', properties: ['openDirectory', 'createDirectory'] }
  const focused = electron.BrowserWindow?.getFocusedWindow?.()
  const picked = focused !== null && focused !== undefined
    ? await dialog.showOpenDialog(focused, options)
    : await dialog.showOpenDialog(options)
  const chosen = typeof picked?.filePaths?.[0] === 'string' ? picked.filePaths[0] : ''
  if (picked?.canceled === true || chosen === '') return { ok: false, canceled: true }
  return { ok: true, path: chosen }
}

// 进程跑不起来（powershell.exe 缺失等）抛错走第三级；取消/超时/退出码非 0 归 canceled。
export function runPowerShellDialog() {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', POWERSHELL_COMMAND], { windowsHide: true, timeout: PICK_TIMEOUT_MS }, (error, stdout) => {
      if (error !== null && error !== undefined && (error.code === 'ENOENT' || error.code === 'EACCES')) {
        reject(new Error(`powershell.exe 不可用：${error.code}`))
        return
      }
      const path = pathFromStdout(stdout)
      resolve(path === '' ? { ok: false, canceled: true } : { ok: true, path })
    })
  })
}

export function createPickDirectory({ electronPick = runElectronDialog, powershellPick = runPowerShellDialog, now = Date.now, degradeMessage = PICK_DEGRADE_MESSAGE } = {}) {
  let lastPickAt = 0
  return async function pickDirectory() {
    const stamp = now()
    if (stamp - lastPickAt < PICK_DEBOUNCE_MS) return { ok: false, canceled: true }
    lastPickAt = stamp
    let electronResult = null
    try {
      electronResult = await electronPick()
    } catch {
      electronResult = null
    }
    if (electronResult !== null && electronResult !== undefined) return electronResult
    try {
      return await powershellPick()
    } catch {
      return { ok: false, error: degradeMessage }
    }
  }
}

const singletonRunners = { electron: runElectronDialog, powershell: runPowerShellDialog }

export function setPickRunners(next = {}) {
  if (next.electron !== undefined) singletonRunners.electron = next.electron
  if (next.powershell !== undefined) singletonRunners.powershell = next.powershell
}

export const pickDirectory = createPickDirectory({
  electronPick: () => singletonRunners.electron(),
  powershellPick: () => singletonRunners.powershell(),
})
