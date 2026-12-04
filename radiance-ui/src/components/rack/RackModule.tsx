import { type ReactNode, useSyncExternalStore } from 'react'
import { useLayoutStore } from '../../store/layoutStore'
import { useCollapseStore, isCollapsed, collapseKey } from '../../store/collapseStore'
import Nameplate, { type NameplateStyle } from './Nameplate'

const MOBILE_QUERY = '(max-width: 767px)'
function useIsMobile() {
  return useSyncExternalStore(
    cb => { const m = window.matchMedia(MOBILE_QUERY); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb) },
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false,
  )
}

interface Props {
  moduleId:      string
  title:         string
  meta?:         ReactNode
  children:      ReactNode
  titleStyle?:   NameplateStyle
  isDisplay?:    boolean        // display modules get tighter padding
}

export default function RackModule({
  moduleId,
  title,
  meta,
  children,
  titleStyle = 'brushedaluminum',
  isDisplay  = false,
}: Props) {
  const { isLocked, isDragging, removeModule } = useLayoutStore()
  // On a phone, tapping the header folds the module down to its title bar.
  // Children stay mounted, so decoders, canvases and audio taps keep running while collapsed.
  const mobile    = useIsMobile()
  const overrides = useCollapseStore(s => s.overrides)
  const toggle    = useCollapseStore(s => s.toggle)
  const collapsed = isCollapsed(overrides, moduleId, mobile)
  // Desktop folds only while the layout is locked, so header clicks never fight layout editing.
  const foldable  = mobile || isLocked

  return (
    <div
      className={[
        'rack-module',
        isDragging ? 'dragging' : '',
        !isLocked  ? 'unlocked' : '',
        collapsed  ? 'collapsed' : '',
      ].join(' ')}
      data-module-id={moduleId}
    >
      {/* Faceplate */}
      <div className={`module-faceplate${foldable ? ' foldable' : ''}`}
           onClick={foldable ? () => toggle(collapseKey(moduleId, mobile), collapsed) : undefined}
           role={foldable ? 'button' : undefined}
           aria-expanded={foldable ? !collapsed : undefined}>
        <div className="faceplate-screw" />

        <Nameplate text={title} style={titleStyle} />

        {meta && (
          <div className="faceplate-meta">{meta}</div>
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
      <div className={isDisplay ? 'display-body' : 'module-body'} style={collapsed ? { display: 'none' } : undefined}>
        {children}
      </div>
    </div>
  )
}