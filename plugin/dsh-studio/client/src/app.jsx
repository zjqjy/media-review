import { useEffect, useState } from 'react'
import { Workbench } from './workbench.jsx'

export function StudioApp({ ctx }) {
  const [view, setView] = useState('dialog')
  const [opened, setOpened] = useState(false)

  useEffect(() => {
    const onKey = event => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      setView(current => (current === 'studio' ? 'dialog' : current))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const openStudio = () => {
    setOpened(true)
    setView('studio')
  }

  return (
    <>
      {/* P31 用户定调：恢复「对话|工作台」双词胶囊（语义直观），但样式精修+水平居中于 header 空白带 */}
      <div className="studio-switch" role="group" aria-label="视图切换">
        <button
          type="button"
          className={view === 'dialog' ? 'active' : ''}
          aria-pressed={view === 'dialog'}
          onClick={() => setView('dialog')}
        >对话</button>
        <button
          type="button"
          className={view === 'studio' ? 'active' : ''}
          aria-pressed={view === 'studio'}
          onClick={openStudio}
        >工作台</button>
      </div>
      <section className="studio-overlay" hidden={view !== 'studio'}>
        {opened ? <Workbench active={view === 'studio'} ctx={ctx} switchToDialog={() => setView('dialog')} /> : null}
      </section>
    </>
  )
}
