import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import xyflowCss from '@xyflow/react/style.css?inline'
import appCss from './src/style.css?inline'
import { StudioApp } from './src/app.jsx'

window.__ModuleLoader__.load({
  id: 'dsh-studio',
  factory: () => ({ inject: ['sessions', 'workspaces', 'uiWorkspace', 'uiConversation'], apply }),
})

function apply(ctx) {
  window.__studioCtx = ctx // CDP 验收调试用
  for (const stale of document.querySelectorAll('.dsh-studio-host')) stale.remove()
  const style = document.createElement('style')
  style.textContent = `${xyflowCss}\n${appCss}`
  document.head.append(style)
  const host = document.createElement('div')
  host.className = 'dsh-studio-host'
  document.body.append(host)
  const root = createRoot(host)
  root.render(createElement(StudioApp, { ctx }))
  ctx.effect(() => () => {
    root.unmount()
    host.remove()
    style.remove()
  }, 'studio: client overlay')
}
