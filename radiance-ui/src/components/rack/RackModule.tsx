import { type ReactNode } from 'react'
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
      <div className={isDisplay ? 'display-body' : 'module-body'} style={collapsed ? { display: 'none' } : undefined}>
        {children}
      </div>
    </div>
  )
}