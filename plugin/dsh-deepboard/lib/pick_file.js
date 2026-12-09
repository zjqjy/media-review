import { execFile } from 'node:child_process'
import { createPickDirectory, pathFromStdout, PICK_TIMEOUT_MS } from './pick_directory.js'

// 与 pick-directory 同构的三级降级：Electron OpenFileDialog → PowerShell OpenFileDialog → 手填提示。
// filter/title 参数化：逐字稿（md）与素材（媒体文件）共用同一工厂。
const POWERSHELL_FILE_TEMPLATE = "Add-Type -AssemblyName System.Windows.Forms; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $d=New-Object System.Windows.Forms.OpenFileDialog; $d.Title='<TITLE>'; $d.Filter='<FILTER>'; if($d.ShowDialog() -eq 'OK'){ $d.FileName }"
const SCRIPT_FILTER = 'Markdown (*.md)|*.md|全部文件|*.*'
export const ASSET_FILTER = '媒体文件|*.mp4;*.mov;*.png;*.jpg;*.jpeg;*.webp;*.mp3;*.wav|全部文件|*.*'

export const PICK_FILE_DEGRADE_MESSAGE = '当前宿主不支持原生文件对话框，请手填路径'

function powershellFileRunner({ title, filter }) {
  const command = POWERSHELL_FILE_TEMPLATE.replace('<TITLE>', title).replace('<FILTER>', filter)
  return () => new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', command], { windowsHide: true, timeout: PICK_TIMEOUT_MS }, (error, stdout) => {
      if (error !== null && error !== undefined && (error.code === 'ENOENT' || error.code === 'EACCES')) {
        reject(new Error(`powershell.exe 不可用：${error.code}`))
        return
      }
      const path = pathFromStdout(stdout)
      resolve(path === '' ? { ok: false, canceled: true } : { ok: true, path })
    })
  })
}

function electronFileRunner({ title, extensions }) {
  return async () => {
    const electronModule = await import('electron')
    const electron = electronModule?.default ?? electronModule
    const dialog = electron?.dialog
    if (dialog === undefined) return null
    const options = {
      title,
      properties: ['openFile'],
      filters: [{ name: extensions[0], extensions: extensions[1] }, { name: '全部文件', extensions: ['*'] }],
    }
    const focused = electron.BrowserWindow?.getFocusedWindow?.()
    const picked = focused !== null && focused !== undefined
      ? await dialog.showOpenDialog(focused, options)
      : await dialog.showOpenDialog(options)
    const chosen = typeof picked?.filePaths?.[0] === 'string' ? picked.filePaths[0] : ''
    if (picked?.canceled === true || chosen === '') return { ok: false, canceled: true }
    return { ok: true, path: chosen }
  }
}

export async function runElectronFileDialog() {
  return electronFileRunner({ title: '选择逐字稿', extensions: ['Markdown (*.md)', ['md']] })()
}

export function runPowerShellFileDialog() {
  return powershellFileRunner({ title: '选择逐字稿', filter: SCRIPT_FILTER })()
}

export async function runElectronAssetDialog() {
  return electronFileRunner({ title: '选择素材文件', extensions: ['媒体文件', ['mp4', 'mov', 'png', 'jpg', 'jpeg', 'webp', 'mp3', 'wav']] })()
}

export const runPowerShellAssetDialog = powershellFileRunner({ title: '选择素材文件', filter: ASSET_FILTER })
// ── 任意文件导入（裸画布也要能进内容：md/文档/压缩包/代码/任意扩展名）──
// 与素材/逐字稿同一套三级降级，只是 filter 放开成「全部文件」，不预设扩展名白名单。
export const ANY_FILE_FILTER = '全部文件|*.*'
export const runElectronAnyFileDialog = () => electronFileRunner({ title: '选择要导入的文件（任意类型）', extensions: ['全部文件', ['*']] })()
export const runPowerShellAnyFileDialog = powershellFileRunner({ title: '选择要导入的文件（任意类型）', filter: ANY_FILE_FILTER })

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

const assetRunners = { electron: runElectronAssetDialog, powershell: runPowerShellAssetDialog }

export function setPickAssetRunners(next = {}) {
  if (next.electron !== undefined) assetRunners.electron = next.electron
  if (next.powershell !== undefined) assetRunners.powershell = next.powershell
}

export const pickAsset = createPickDirectory({
  electronPick: () => assetRunners.electron(),
  powershellPick: () => assetRunners.powershell(),
  degradeMessage: PICK_FILE_DEGRADE_MESSAGE,
})

const anyFileRunners = { electron: runElectronAnyFileDialog, powershell: runPowerShellAnyFileDialog }

export function setPickAnyFileRunners(next = {}) {
  if (next.electron !== undefined) anyFileRunners.electron = next.electron
  if (next.powershell !== undefined) anyFileRunners.powershell = next.powershell
}

// 任意文件选择：不限制扩展名（裸画布/中性项目的导入入口）。
export const pickAnyFile = createPickDirectory({
  electronPick: () => anyFileRunners.electron(),
  powershellPick: () => anyFileRunners.powershell(),
  degradeMessage: PICK_FILE_DEGRADE_MESSAGE,
})
