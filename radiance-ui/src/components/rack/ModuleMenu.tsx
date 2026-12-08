import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSettings } from '../../store/settingsStore'
import type { ModuleSize } from '../../lib/moduleSize'
import { fs } from '../../lib/fs'
import { MODULE_REGISTRY, EFFECT_LABEL } from '../../types/radio'
import { Segmented, Toggle, ControlRow } from '../ui/Controls'

/** A module option shown in its ⚙ menu. Values persist through the settings store under the module's id. */
export type ModuleOption =
  | { key: string; label: string; type: 'toggle'; default: boolean }
  | { key: string; label: string; type: 'choice'; default: string; choices: [value: string, label: string][] }

const SIZE_LABEL: Record<ModuleSize, string> = { full: 'Full', condensed: 'Condensed', minimized: 'Minimized' }

export default function ModuleMenu({ moduleId, title, size, sizes, onSize, options }: {
  moduleId: string; title: string
  size: ModuleSize; sizes: ModuleSize[]; onSize: (s: ModuleSize) => void
  options: ModuleOption[]
}) {
  const def = MODULE_REGISTRY.find(m => m.id === moduleId)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number; maxH?: number }>({ top: 0, left: 0 })
  const btn = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const values = useSettings(s => s.modules[moduleId])
  const setModule = useSettings(s => s.setModule)
  const resetModule = useSettings(s => s.resetModule)

  // Place the menu where it fits: below the button if there is room, else above it, else on
  // whichever side has more and scroll inside it. Measured after render, before paint. Uses the
  // visual viewport so an on-screen keyboard or pinch-zoom doesn't hide part of it.
  useLayoutEffect(() => {
    if (!open || !btn.current || !box.current) return
    const place = () => {
      if (!btn.current || !box.current) return
      const r = btn.current.getBoundingClientRect()
      const vv = window.visualViewport
      const vw = vv?.width ?? window.innerWidth, vh = vv?.height ?? window.innerHeight
      const ox = vv?.offsetLeft ?? 0, oy = vv?.offsetTop ?? 0
      const M = 8
      const w = Math.min(360, vw - 2 * M)
      const left = Math.max(ox + M, Math.min(r.right - w, ox + vw - w - M))
      const h = box.current.scrollHeight + 2
      const below = oy + vh - M - (r.bottom + 4)
      const above = r.top - 4 - (oy + M)
      if (h <= below) setPos({ top: r.bottom + 4, left })
      else if (h <= above) setPos({ top: r.top - 4 - h, left })
      else if (Math.max(below, above) < 160) setPos({ top: oy + M, left, maxH: vh - 2 * M })   // no room either side: use the full height
      else if (below >= above) setPos({ top: r.bottom + 4, left, maxH: below })
      else setPos({ top: oy + M, left, maxH: above })
    }
    place()
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    return () => { window.removeEventListener('resize', place); window.visualViewport?.removeEventListener('resize', place) }
  }, [open, size, options.length])

  useEffect(() => {
    if (!open) return
    // The page scrolling moves the button away from the menu: close rather than leave it adrift.
    // Ignore the first moments: the tail of a flick-scroll that was still moving when the button was tapped.
    const t0 = performance.now()
    const scrolled = (e: Event) => { if (performance.now() - t0 > 300 && !box.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('scroll', scrolled, true)
    return () => window.removeEventListener('scroll', scrolled, true)
  }, [open])

  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => {
      const t = e.target as Node
      if (!box.current?.contains(t) && !btn.current?.contains(t)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', down); window.addEventListener('keydown', key)
    return () => { window.removeEventListener('pointerdown', down); window.removeEventListener('keydown', key) }
  }, [open])

  return (
    <>
      <button ref={btn} className="module-menu-btn" title="Module options" aria-label={`${title} options`}
              aria-expanded={open}
              onPointerDown={e => e.stopPropagation()}
              onClick={e => { e.stopPropagation(); setOpen(o => !o) }}>⚙</button>
      {open && createPortal(
        <div ref={box} className="module-menu" style={{ top: pos.top, left: pos.left, ...(pos.maxH ? { maxHeight: pos.maxH, overflowY: 'auto' as const } : {}) }} onClick={e => e.stopPropagation()} role="dialog" aria-label={`${title} options`}>
          <div className="mm-title">{title}</div>
          {def && <div className="mm-role">{def.role}{def.affects.length > 0 ? ` · changes ${def.affects.map(e => EFFECT_LABEL[e]).join(', ')}` : ' · read-only'}</div>}
          <Segmented label="Size" value={size} onChange={onSize} options={sizes.map(s => [s, SIZE_LABEL[s]] as [ModuleSize, string])} />
          {options.map(o => {
            const cur = values?.[o.key] ?? o.default
            if (o.type === 'toggle') return <Toggle key={o.key} label={o.label} checked={!!cur} onChange={v => setModule(moduleId, o.key, v)} />
            // A few short choices read best as buttons; a longer list is a menu.
            if (o.choices.length <= 4 && o.choices.every(([, l]) => l.length <= 9))
              return <Segmented key={o.key} label={o.label} value={String(cur)} options={o.choices} onChange={v => setModule(moduleId, o.key, v)} />
            return (
              <ControlRow key={o.key} label={o.label}>
                <select className="ctrl-input mm-select" style={{ flex: 1, maxWidth: 'none' }} value={String(cur)} aria-label={o.label}
                        onChange={e => setModule(moduleId, o.key, e.target.value)}>
                  {o.choices.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </ControlRow>
            )
          })}
          <button className="rack-tool-btn mm-reset" style={{ fontSize: fs(9) }} onClick={() => { resetModule(moduleId); setOpen(false) }}>
            Reset this module
          </button>
        </div>,
        document.body,
      )}
    </>
  )
}
