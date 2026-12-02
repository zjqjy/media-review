import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import xyflowCss from '@xyflow/react/style.css?inline'
import appCss from './src/style.css?inline'
import { StudioApp } from './src/app.jsx'

// rc.5 对第三方 dsh.client 插件走 PendingScript 裸脚本直接执行（可能被 eval 两次）：
// 必须 IIFE 幂等形态（标识符全闭包内，禁 exports/module 全局）。不加 boot 守卫：
// apply 开头清 stale host 重建，幂等；守卫反而会让 unmount 后的第二次 eval 无法自愈（overlay 消失不恢复）。
window.__ModuleLoader__.load({
  id: 'dsh-deepboard-dev',
  factory: () => ({ inject: ['sessions', 'workspaces', 'uiWorkspace', 'uiConversation', 'remote.agentPresets'], apply }),
})

function apply(ctx) {
  window.__studioCtx = ctx // CDP 验收调试用
  for (const stale of document.querySelectorAll('.dsh-deepboard-dev-host')) stale.remove()
  const style = document.createElement('style')
  style.textContent = `${xyflowCss}
${appCss}`
  document.head.append(style)
  const host = document.createElement('div')
  host.className = 'dsh-deepboard-dev-host'
  document.body.append(host)
  const root = createRoot(host)
  root.render(createElement(StudioApp, { ctx }))
  ctx.effect(() => () => {
    root.unmount()
    host.remove()
    style.remove()
  }, 'studio: client overlay')
}
