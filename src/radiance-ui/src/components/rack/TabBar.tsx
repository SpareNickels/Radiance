import { useEffect, useRef, useState } from 'react'
import { useLayoutStore } from '../../store/layoutStore'
import { useViewport } from '../../lib/useIsMobile'
import { TAB_TEMPLATES, templateLayout } from '../../lib/tabTemplates'

/** Row of tabs, each a saved screen. On a phone it sits at the bottom, where a thumb reaches it.
 *  Adding a tab is a layout edit: it opens edit mode, and the new tab (like every other change)
 *  is only kept when the layout is saved. While editing, tabs can still be switched to edit each one. */
export default function TabBar() {
  const tabs = useLayoutStore(s => s.tabs)
  const active = useLayoutStore(s => s.activeTab)
  const select = useLayoutStore(s => s.selectTab)
  const addTab = useLayoutStore(s => s.addTab)
  const layout = useLayoutStore(s => s.layout)
  const viewport = useViewport()
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const activeBtn = useRef<HTMLButtonElement>(null)

  // Keep the current tab in view when there are more than fit.
  useEffect(() => { activeBtn.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [active, tabs.length])

  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', down); window.addEventListener('keydown', key)
    return () => { window.removeEventListener('pointerdown', down); window.removeEventListener('keydown', key) }
  }, [open])

  const unique = (base: string) => {
    const names = new Set(tabs.map(t => t.name))
    if (!names.has(base)) return base
    let n = 2
    while (names.has(`${base} ${n}`)) n++
    return `${base} ${n}`
  }

  return (
    <nav className={`tabbar ${viewport === 'phone' ? 'tabbar--bottom' : ''}`} aria-label="Screens">
      <div className="tab-scroll" role="tablist">
        {tabs.map(t => (
          <button key={t.id} ref={t.id === active ? activeBtn : undefined} role="tab" aria-selected={t.id === active}
                  className={`tab ${t.id === active ? 'active' : ''}`}
                  onClick={() => select(t.id)}>{t.name}</button>
        ))}
      </div>
      <div className="tab-add" ref={wrap}>
        <button className="tab tab-new" aria-expanded={open} title="Add a tab (kept when you save the layout)"
                onClick={() => setOpen(o => !o)}>＋<span className="tab-new-label"> New tab</span></button>
        {open && (
          <div className="tab-pop" role="menu">
            <div className="tab-pop-title">New tab</div>
            {TAB_TEMPLATES.map(t => (
              <button key={t.id} role="menuitem" className="tab-pop-item"
                      onClick={() => { addTab(unique(t.label), templateLayout(t.id, viewport)); setOpen(false) }}>
                <span>{t.label}</span><small>{t.hint}</small>
              </button>
            ))}
            <button role="menuitem" className="tab-pop-item"
                    onClick={() => { addTab(unique(`${tabs.find(t => t.id === active)?.name ?? 'Tab'} copy`), layout); setOpen(false) }}>
              <span>Copy of this tab</span><small>Same modules and sizes</small>
            </button>
          </div>
        )}
      </div>
    </nav>
  )
}
