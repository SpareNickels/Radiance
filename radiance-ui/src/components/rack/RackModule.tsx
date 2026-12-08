import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import { useLayoutStore } from '../../store/layoutStore'
import { useIsMobile } from '../../lib/useIsMobile'
import { useModuleSize, type ModuleSize } from '../../lib/moduleSize'
import Nameplate, { type NameplateStyle } from './Nameplate'
import ModuleMenu, { type ModuleOption } from './ModuleMenu'

export type { ModuleOption }

interface Props {
  moduleId:      string
  title:         string
  meta?:         ReactNode
  children:      ReactNode
  titleStyle?:   NameplateStyle
  isDisplay?:    boolean        // display modules get tighter padding
  /** Sizes the module can render besides minimized (which is always available). Default: full only. */
  condensed?:    boolean
  /** Module-specific options, listed in the ⚙ menu and persisted in the settings store. */
  options?:      ModuleOption[]
}

export default function RackModule({
  moduleId,
  title,
  meta,
  children,
  titleStyle = 'brushedaluminum',
  isDisplay  = false,
  condensed  = false,
  options    = [],
}: Props) {
  const { isLocked, isDragging, removeModule } = useLayoutStore()
  // Minimized folds the module down to its title bar. Children stay mounted, so decoders, canvases
  // and audio taps keep running. Condensed is up to the module: it reads its size and trims itself.
  const mobile    = useIsMobile()
  const { size, setSize, toggleFold } = useModuleSize(moduleId)
  // While editing a phone layout every module folds to its title bar, so they are easy to drag.
  const editingPhone = mobile && !isLocked
  const collapsed = size === 'minimized' || editingPhone
  // Folding by header click only while the layout is locked, so it never fights layout editing.
  const foldable  = isLocked
  const sizes: ModuleSize[] = condensed ? ['full', 'condensed', 'minimized'] : ['full', 'minimized']

  const bodyRef = useRef<HTMLDivElement>(null)
  useFoldAnimation(bodyRef, collapsed)

  return (
    <div
      className={[
        'rack-module',
        isDragging ? 'dragging' : '',
        !isLocked  ? 'unlocked' : '',
        collapsed  ? 'collapsed' : '',
        size === 'condensed' ? 'condensed' : '',
      ].join(' ')}
      data-module-id={moduleId}
    >
      {/* Faceplate */}
      <div className={`module-faceplate${foldable ? ' foldable' : ''}`}
           onClick={foldable ? toggleFold : undefined}
           role={foldable ? 'button' : undefined}
           aria-expanded={foldable ? !collapsed : undefined}>
        <div className="faceplate-screw" />

        <Nameplate text={title} style={titleStyle} />

        {meta && (
          <div className="faceplate-meta">{meta}</div>
        )}

        {isLocked && (
          <ModuleMenu moduleId={moduleId} title={title} size={size} sizes={sizes} onSize={setSize} options={options} />
        )}

        {foldable && <span className="faceplate-chevron" aria-hidden>{collapsed ? '▸' : '▾'}</span>}

        {!isLocked && (
          <>
            <div className="module-drag-handle" title="Drag to move">⠿</div>
            <button
              className="module-remove-btn"
              title="Remove from rack"
              onClick={e => { e.stopPropagation(); removeModule(moduleId) }}
            >
              ✕
            </button>
          </>
        )}
      </div>

      {/* Body */}
      <div ref={bodyRef} className={isDisplay ? 'display-body' : 'module-body'}>
        {children}
      </div>
    </div>
  )
}

/**
 * Slides a module body open or shut. The CSS already gives the final states (collapsed = zero height);
 * this plays the way there by animating the measured height, which works in every browser, unlike
 * animating to and from "auto". The contents stay mounted throughout.
 */
function useFoldAnimation(ref: RefObject<HTMLDivElement | null>, collapsed: boolean) {
  const openHeight = useRef(0)
  const openPad = useRef<[string, string]>(['0px', '0px'])
  const wasCollapsed = useRef(collapsed)
  const anim = useRef<Animation | null>(null)

  // Keep track of how tall the open body is (its contents change on their own), so folding knows where to start.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const note = () => {
      if (wasCollapsed.current || anim.current || !el.offsetHeight) return
      openHeight.current = el.offsetHeight
      const s = getComputedStyle(el)
      openPad.current = [s.paddingTop, s.paddingBottom]
    }
    note()
    const ro = new ResizeObserver(note)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  // Also note it on every render while open, so the figure is fresh at the moment of folding.
  useEffect(() => {
    const el = ref.current
    if (!el || collapsed || anim.current || !el.offsetHeight) return
    openHeight.current = el.offsetHeight
    const s = getComputedStyle(el)
    openPad.current = [s.paddingTop, s.paddingBottom]
  })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (wasCollapsed.current === collapsed) return
    wasCollapsed.current = collapsed
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !el.animate) return

    // If a fold is already moving, carry on from where it has got to.
    const current = anim.current ? el.offsetHeight : null
    anim.current?.cancel()
    const shut = { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 }
    // Unfolding: the body is already at its full size, so measure it. Folding: use what we remembered.
    const open = collapsed
      ? { height: `${openHeight.current}px`, paddingTop: openPad.current[0], paddingBottom: openPad.current[1], opacity: 1 }
      : (() => { const s = getComputedStyle(el); return { height: `${el.offsetHeight}px`, paddingTop: s.paddingTop, paddingBottom: s.paddingBottom, opacity: 1 } })()
    let frames: Keyframe[]
    if (collapsed) {
      const from = current ?? openHeight.current
      if (!from) return
      frames = [{ ...open, height: `${from}px` }, shut]
    } else {
      if (!el.offsetHeight) return
      frames = [current != null ? { ...shut, height: `${current}px`, opacity: 0.5 } : shut, open]
    }
    const a = el.animate(frames, { duration: 220, easing: 'ease' })
    anim.current = a
    const done = () => { if (anim.current === a) anim.current = null }
    a.onfinish = done
    a.oncancel = done
  }, [collapsed, ref])
}
