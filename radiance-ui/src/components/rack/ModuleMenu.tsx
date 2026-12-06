import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSettings } from '../../store/settingsStore'
import type { ModuleSize } from '../../lib/moduleSize'
import { fs } from '../../lib/fs'
import { MODULE_REGISTRY, EFFECT_LABEL } from '../../types/radio'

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
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const btn = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const values = useSettings(s => s.modules[moduleId])
  const setModule = useSettings(s => s.setModule)
  const resetModule = useSettings(s => s.resetModule)

  useLayoutEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    const w = Math.min(320, window.innerWidth - 16)
    setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) })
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
        <div ref={box} className="module-menu" style={{ top: pos.top, left: pos.left }} onClick={e => e.stopPropagation()} role="dialog" aria-label={`${title} options`}>
          <div className="mm-title">{title}</div>
          {def && <div className="mm-role">{def.role}{def.affects.length > 0 ? ` · changes ${def.affects.map(e => EFFECT_LABEL[e]).join(', ')}` : ' · read-only'}</div>}
          <div className="mm-row">
            <span className="mm-label">Size</span>
            <div className="mm-seg">
              {sizes.map(s => (
                <button key={s} className={`rack-tool-btn ${s === size ? 'active' : ''}`} onClick={() => onSize(s)}>{SIZE_LABEL[s]}</button>
              ))}
            </div>
          </div>
          {options.map(o => {
            const cur = values?.[o.key] ?? o.default
            return (
              <div className="mm-row" key={o.key}>
                <span className="mm-label">{o.label}</span>
                {o.type === 'toggle' ? (
                  <button className={`rack-tool-btn ${cur ? 'active' : ''}`} onClick={() => setModule(moduleId, o.key, !cur)}>{cur ? 'On' : 'Off'}</button>
                ) : (
                  <select className="ctrl-input mm-select" value={String(cur)} aria-label={o.label}
                          onChange={e => setModule(moduleId, o.key, e.target.value)}>
                    {o.choices.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                )}
              </div>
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
