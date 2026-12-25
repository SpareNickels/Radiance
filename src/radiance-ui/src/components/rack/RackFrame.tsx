import { useEffect, useRef, useCallback } from 'react'
import { useLayoutStore } from '../../store/layoutStore'
import { MODULE_REGISTRY } from '../../types/radio'
import { meets, useCapabilities } from '../../backends/capabilities'

// Module components — add new ones here as you build them
import SpectrumWaterfall from '../modules/SpectrumWaterfall'
import MiniWaterfall from '../modules/MiniWaterfall'
import TuneHistory from '../modules/TuneHistory'
import RadioControl from '../modules/RadioControl'
import { createPortal } from 'react-dom'
import { ModuleShown } from '../../lib/moduleShown'
import { useModuleHosts } from './moduleHosts'
import MemoryPanel from '../modules/MemoryPanel'
import DemodPanel from '../modules/DemodPanel'
import PresencePanel from '../modules/PresencePanel'
import { isOwner, useAuth } from '../../lib/auth'
import RadioPicker from '../modules/RadioPicker'
import DemoRadio from '../modules/DemoRadio'
import { DEMO } from '../../lib/demo'
import Waveform from '../modules/Waveform'
import Tuner from '../modules/Tuner'
import SignalMeter from '../modules/SignalMeter'
import DecodersPanel from '../modules/DecodersPanel'
import SpeechPanel from '../modules/SpeechPanel'
import RecorderPanel from '../modules/RecorderPanel'
import PeaksPanel from '../modules/PeaksPanel'
import OnAirPanel from '../modules/OnAirPanel'
import AnalysisPanel from '../modules/AnalysisPanel'
import PropagationPanel from '../modules/PropagationPanel'
import CallsignPanel from '../modules/CallsignPanel'
import ClockPanel from '../modules/ClockPanel'
import MapPanel from '../modules/MapPanel'
import RadioReference from '../modules/RadioReference'
import ModuleBoundary from './ModuleBoundary'

// Map moduleId → component
const MODULE_COMPONENTS: Record<string, React.ComponentType> = {
  SpectrumWaterfall,
  MiniWaterfall,
  TuneHistory,
  RadioControl,
  MemoryPanel,
  DemodPanel,
  PresencePanel,
  RadioPicker: DEMO ? DemoRadio : RadioPicker,
  Waveform,
  Tuner,
  SignalMeter,
  DecodersPanel,
  ...(DEMO ? {} : { SpeechPanel }),
  RecorderPanel,
  PeaksPanel,
  OnAirPanel,
  AnalysisPanel,
  PropagationPanel,
  CallsignPanel,
  ClockPanel,
  MapPanel,
  RadioReference,
}

const SCREWS = Array.from({ length: 16 })

/** Modules that share the free height of a fixed column, with their relative share. Display modules scale their
 *  canvases to it; the others (text panels) keep their size and scroll inside it. */
const ELASTIC: Record<string, { grow: number; scrolls?: boolean }> = {
  SpectrumWaterfall: { grow: 4 },
  Waveform:          { grow: 1 },
  DecodersPanel:     { grow: 3, scrolls: true },
  SpeechPanel:       { grow: 2, scrolls: true },
  RecorderPanel:     { grow: 2, scrolls: true },
  PeaksPanel:        { grow: 2, scrolls: true },
  OnAirPanel:        { grow: 3, scrolls: true },
  AnalysisPanel:     { grow: 3, scrolls: true },
}

export default function RackFrame() {
  const { layout, isLocked, setDragging, moveModule, tabs, activeTab } = useLayoutStore()

  // Show only what makes sense for the active source. While editing the layout
  // everything is shown so drag/drop indexes stay aligned with the saved layout.
  const caps = useCapabilities()
  const owner = useAuth(a => isOwner(a.me))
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

  const frameRef = useRef<HTMLDivElement>(null)
  // On touch, the title bar is also how you scroll, so a drag from it starts only after a short hold.
  const pending = useRef<{ timer: number; x: number; y: number } | null>(null)
  const clearPending = () => { if (pending.current) { clearTimeout(pending.current.timer); pending.current = null } }

  const beginDrag = useCallback((target: HTMLElement, x: number, y: number, pointerId: number) => {
    const slotEl  = target.closest<HTMLElement>('.rack-slot')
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
      offsetX: x - rect.left,
      offsetY: y - rect.top,
    }

    moduleEl.style.opacity = '0.3'
    setDragging(true)
    try { frameRef.current?.setPointerCapture(pointerId) } catch { /* pointer already gone */ }
    if (navigator.vibrate) navigator.vibrate(10)
  }, [setDragging])

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (isLocked) return
    const t = e.target as HTMLElement
    const onHandle = !!t.closest('.module-drag-handle')
    // Anywhere on a title bar picks the module up, except its own buttons (✕).
    if (!onHandle && (t.closest('button, input, select, textarea') || !t.closest('.module-faceplate'))) return

    if (onHandle || e.pointerType !== 'touch') {
      beginDrag(t, e.clientX, e.clientY, e.pointerId)
      e.preventDefault()
      return
    }
    const { clientX: x, clientY: y, pointerId } = e
    clearPending()
    pending.current = { x, y, timer: window.setTimeout(() => { pending.current = null; beginDrag(t, x, y, pointerId) }, 220) }
  }, [isLocked, beginDrag])

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragState.current
    if (!ds) {
      // Moved before the hold finished: the person is scrolling, not dragging.
      const p = pending.current
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) clearPending()
      return
    }

    ds.ghost.style.top  = `${e.clientY - ds.offsetY}px`
    ds.ghost.style.left = `${e.clientX - ds.offsetX}px`
  }, [])

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    clearPending()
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

  // While a module is held, the page must not scroll under the finger.
  useEffect(() => {
    const block = (e: TouchEvent) => { if (dragState.current) e.preventDefault() }
    window.addEventListener('touchmove', block, { passive: false })
    return () => window.removeEventListener('touchmove', block)
  }, [])

  const onPointerCancel = useCallback(() => {
    clearPending()
    const ds = dragState.current
    if (!ds) return
    ds.ghost.remove(); ds.el.style.opacity = ''; dragState.current = null; setDragging(false)
  }, [setDragging])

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

  // What this tab shows, and what any tab holds: a module on another tab is kept running, off screen.
  const usable = (id: string) => {
    const def = MODULE_REGISTRY.find(m => m.id === id)
    return !!MODULE_COMPONENTS[id] && !!def && !(def.ownerOnly && !owner) && !(isLocked && !meets(def.requires, caps))
  }
  const modulesOf = (l: typeof layout) => l.columns.slice(0, l.columnCount).flatMap(c => c.slots.map(s => s.moduleId)).filter(usable)
  const onScreen = [...new Set(modulesOf(layout))]
  const onAnyTab = new Set([...onScreen, ...tabs.filter(t => t.id !== activeTab).flatMap(t => modulesOf(t.layout))])
  const { alive, hostFor, attach } = useModuleHosts(onScreen, onAnyTab)

  return (
    <div
      className={`rack-frame${layout.columns[0]?.fit === 'fixed' && layout.columnCount === 1 ? ' rack-frame--fit' : ''}`}
      ref={frameRef}
      onPointerCancel={onPointerCancel}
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
              className={`rack-column ${!isLocked ? 'rack-column--editing' : ''} ${col.fit === 'fixed' ? 'rack-column--fixed' : ''}`}
              id={`rack-col-${ci}`}
              data-col={ci}
            >
              {col.slots.map((slot, si) => {
                if (!usable(slot.moduleId)) return null

                const el = ELASTIC[slot.moduleId]
                return (
                  <div key={`${slot.moduleId}-${si}`} data-slot={slot.moduleId}
                       className={`rack-slot${el ? (el.scrolls ? ' rack-slot--scrolls' : ' rack-slot--elastic') : ''}`}
                       style={el ? { '--grow': el.grow } as React.CSSProperties : undefined}
                       ref={attach(slot.moduleId)} />
                )
              })}

              {!isLocked && col.slots.length === 0 && (
                <div className="rack-drop-empty">Drop module here</div>
              )}
            </div>
          )
        })}
      </div>

      {/* The modules themselves. Rendered here so their events still reach the frame, and shown in the slots above. */}
      {alive.map(id => {
        const Component = MODULE_COMPONENTS[id]
        const name = MODULE_REGISTRY.find(m => m.id === id)!.displayName
        return createPortal(
          <ModuleShown value={onScreen.includes(id)}>
            <ModuleBoundary name={name}><Component /></ModuleBoundary>
          </ModuleShown>,
          hostFor(id), id)
      })}

      {/* Right rail */}
      <div className="rack-rail">
        {SCREWS.map((_, i) => <div key={i} className="rail-screw" />)}
      </div>
    </div>
  )
}