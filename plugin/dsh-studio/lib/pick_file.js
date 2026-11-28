import { execFile } from 'node:child_process'
import { createPickDirectory, pathFromStdout, PICK_TIMEOUT_MS } from './pick_directory.js'

// 与 pick-directory 同构的三级降级：Electron OpenFileDialog → PowerShell OpenFileDialog → 手填提示。
const POWERSHELL_COMMAND = "Add-Type -AssemblyName System.Windows.Forms; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $d=New-Object System.Windows.Forms.OpenFileDialog; $d.Title='选择逐字稿'; $d.Filter='Markdown (*.md)|*.md|全部文件|*.*'; if($d.ShowDialog() -eq 'OK'){ $d.FileName }"

export const PICK_FILE_DEGRADE_MESSAGE = '当前宿主不支持原生文件对话框，请手填路径'

export async function runElectronFileDialog() {
  const electronModule = await import('electron')
  const electron = electronModule?.default ?? electronModule
  const dialog = electron?.dialog
  if (dialog === undefined) return null
  const options = {
    title: '选择逐字稿',
    properties: ['openFile'],
    filters: [{ name: 'Markdown (*.md)', extensions: ['md'] }, { name: '全部文件', extensions: ['*'] }],
  }
  const focused = electron.BrowserWindow?.getFocusedWindow?.()
  const picked = focused !== null && focused !== undefined
    ? await dialog.showOpenDialog(focused, options)
    : await dialog.showOpenDialog(options)
  const chosen = typeof picked?.filePaths?.[0] === 'string' ? picked.filePaths[0] : ''
  if (picked?.canceled === true || chosen === '') return { ok: false, canceled: true }
  return { ok: true, path: chosen }
}

// 进程跑不起来（powershell.exe 缺失等）抛错走第三级；取消/超时/退出码非 0 归 canceled。
export function runPowerShellFileDialog() {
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

const fileRunners = { electron: runElectronFileDialog, powershell: runPowerShellFileDialog }

export function setPickFileRunners(next = {}) {
  if (next.electron !== undefined) fileRunners.electron = next.electron
  if (next.powershell !== undefined) fileRunners.powershell = next.powershell
}

export const pickFile = createPickDirectory({
  electronPick: () => fileRunners.electron(),
  powershellPick: () => fileRunners.powershell(),
  degradeMessage: PICK_FILE_DEGRADE_MESSAGE,
})
