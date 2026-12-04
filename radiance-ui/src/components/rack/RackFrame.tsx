import { useEffect, useRef, useCallback } from 'react'
import { useLayoutStore } from '../../store/layoutStore'
import { MODULE_REGISTRY } from '../../types/radio'

// Module components — add new ones here as you build them
import VfoPanel          from '../modules/VfoPanel'
import SpectrumWaterfall from '../modules/SpectrumWaterfall'
import RadioControl from '../modules/RadioControl'
import MemoryPanel from '../modules/MemoryPanel'
import DemodPanel from '../modules/DemodPanel'
import KiwiReceiver from '../modules/KiwiReceiver'
import Waveform from '../modules/Waveform'
import KiwiTuner from '../modules/KiwiTuner'
import KiwiSignal from '../modules/KiwiSignal'
import DecodersPanel from '../modules/DecodersPanel'
import { useReceiverStore } from '../../store/receiverStore'

// Map moduleId → component
const MODULE_COMPONENTS: Record<string, React.ComponentType> = {
  VfoPanel,
  SpectrumWaterfall,
  RadioControl,
  MemoryPanel,
  DemodPanel,
  KiwiReceiver,
  Waveform,
  KiwiTuner,
  KiwiSignal,
  DecodersPanel,
}

const SCREWS = Array.from({ length: 16 })

export default function RackFrame() {
  const { layout, isLocked, setDragging, moveModule } = useLayoutStore()

  // Show only what makes sense for the active source. While editing the layout
  // everything is shown so drag/drop indexes stay aligned with the saved layout.
  const backend   = useReceiverStore(s => s.backend)
  const hubUp     = useReceiverStore(s => s.connectionStatus === 'Connected' || s.connectionStatus === 'Receiving')
  const mode: 'hub' | 'kiwi' = backend === 'kiwi' ? 'kiwi' : hubUp ? 'hub' : 'kiwi'
  const dragState = useRef<{
    moduleId:  string
    fromCol:   number
    fromIdx:   number
    el:        HTMLElement
    ghost:     HTMLElement
    offsetX:   number
    offsetY:   number
  } | null>(null)

  // ── Drag and drop (pointer events — works on touch too) ──────────────────

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (isLocked) return

    // Only start drag from the handle
    const handle = (e.target as HTMLElement).closest('.module-drag-handle')
    if (!handle) return

    const slotEl  = (e.target as HTMLElement).closest<HTMLElement>('.rack-slot')
    const moduleEl= slotEl?.querySelector<HTMLElement>('[data-module-id]')
    if (!slotEl || !moduleEl) return

    const moduleId = moduleEl.dataset.moduleId!
    const colEl    = slotEl.closest<HTMLElement>('[data-col]')
    const fromCol  = parseInt(colEl?.dataset.col ?? '0')
    const slots    = Array.from(colEl?.querySelectorAll('.rack-slot') ?? [])
    const fromIdx  = slots.indexOf(slotEl)

    // Ghost element
    const rect  = moduleEl.getBoundingClientRect()
    const ghost = moduleEl.cloneNode(true) as HTMLElement
    ghost.style.cssText = `
      position: fixed;
      pointer-events: none;
      z-index: 9999;
      width: ${rect.width}px;
      opacity: 0.85;
      top: ${rect.top}px;
      left: ${rect.left}px;
      box-shadow: 0 8px 32px rgba(0,0,0,0.6);
      border-color: var(--accent-dim);
    `
    document.body.appendChild(ghost)

    dragState.current = {
      moduleId, fromCol, fromIdx,
      el: moduleEl,
      ghost,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    }

    moduleEl.style.opacity = '0.3'
    setDragging(true)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    e.preventDefault()
  }, [isLocked, setDragging])

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragState.current
    if (!ds) return

    ds.ghost.style.top  = `${e.clientY - ds.offsetY}px`
    ds.ghost.style.left = `${e.clientX - ds.offsetX}px`
  }, [])

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragState.current
    if (!ds) return

    ds.ghost.remove()
    ds.el.style.opacity = ''
    setDragging(false)

    // Find drop target
    const el = document.elementFromPoint(e.clientX, e.clientY)
    const colEl  = el?.closest<HTMLElement>('[data-col]')
    const slotEl = el?.closest<HTMLElement>('.rack-slot')

    if (colEl) {
      const toCol  = parseInt(colEl.dataset.col ?? '0')
      const slots  = Array.from(colEl.querySelectorAll('.rack-slot'))
      let   toIdx  = slots.length  // default: append

      if (slotEl && slots.includes(slotEl)) {
        const slotRect = slotEl.getBoundingClientRect()
        const mid      = slotRect.top + slotRect.height / 2
        toIdx = slots.indexOf(slotEl) + (e.clientY > mid ? 1 : 0)
      }

      moveModule(ds.moduleId, ds.fromCol, ds.fromIdx, toCol, toIdx)
    }

    dragState.current = null
  }, [setDragging, moveModule])

  // Cancel drag on escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragState.current) {
        dragState.current.ghost.remove()
        dragState.current.el.style.opacity = ''
        dragState.current = null
        setDragging(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setDragging])

  // ─────────────────────────────────────────────────────────────────────────

  return (
    <div
      className="rack-frame"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      {/* Left rail */}
      <div className="rack-rail">
        {SCREWS.map((_, i) => <div key={i} className="rail-screw" />)}
      </div>

      {/* Module grid */}
      <div
        className="rack-module-grid"
        style={{ gridTemplateColumns: `repeat(${layout.columnCount}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: layout.columnCount }, (_, ci) => {
          const col = layout.columns[ci] ?? { slots: [] }

          return (
            <div
              key={ci}
              className={`rack-column ${!isLocked ? 'rack-column--editing' : ''}`}
              id={`rack-col-${ci}`}
              data-col={ci}
            >
              {col.slots.map((slot, si) => {
                const Component = MODULE_COMPONENTS[slot.moduleId]
                const def       = MODULE_REGISTRY.find(m => m.id === slot.moduleId)
                if (!Component || !def) return null
                if (isLocked && def.only && def.only !== mode) return null

                return (
                  <div key={`${slot.moduleId}-${si}`} className="rack-slot" data-slot={slot.moduleId}>
                    <Component />
                  </div>
                )
              })}

              {!isLocked && col.slots.length === 0 && (
                <div className="rack-drop-empty">Drop module here</div>
              )}
            </div>
          )
        })}
      </div>

      {/* Right rail */}
      <div className="rack-rail">
        {SCREWS.map((_, i) => <div key={i} className="rail-screw" />)}
      </div>
    </div>
  )
}