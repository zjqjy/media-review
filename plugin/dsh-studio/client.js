window.__ModuleLoader__.load({
  id: 'dsh-studio',
  factory: () => {
    const module = { exports: {} }
    module.exports.inject = ['sessions', 'workspaces']
    module.exports.apply = ctx => {
      // 占位标：证明 client 侧装载成功，M3 换画布
      const tag = document.createElement('div')
      tag.textContent = 'Studio v0.1.0'
      tag.style.cssText = 'position:fixed;z-index:300;left:12px;bottom:12px;font:600 12px system-ui;color:#9aa0a6;background:rgba(30,31,35,.9);border:1px solid #2f3033;border-radius:999px;padding:4px 12px;pointer-events:none'
      document.body.appendChild(tag)
      ctx.effect(() => () => tag.remove(), 'studio: tag')
    }
    return module.exports
  },
})
