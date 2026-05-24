import { type ReactNode } from 'react'
import { useLayoutStore } from '../../store/layoutStore'
import Nameplate, { type NameplateStyle } from './Nameplate'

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

  return (
    <div
      className={[
        'rack-module',
        isDragging ? 'dragging' : '',
        !isLocked  ? 'unlocked' : '',
      ].join(' ')}
      data-module-id={moduleId}
    >
      {/* Faceplate */}
      <div className="module-faceplate">
        <div className="faceplate-screw" />

        <Nameplate text={title} style={titleStyle} />

        {meta && (
          <div className="faceplate-meta">{meta}</div>
        )}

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
      <div className={isDisplay ? 'display-body' : 'module-body'}>
        {children}
      </div>
    </div>
  )
}