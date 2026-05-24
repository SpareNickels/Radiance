import type { ReactNode } from 'react'

export type VfdPalette = 'green' | 'amber' | 'blue'

interface Props {
  children:  ReactNode
  header?:   ReactNode
  palette?:  VfdPalette
  maxHeight?: number   // px, 0 = unconstrained
}

export default function VfdScreen({ children, header, palette = 'green', maxHeight = 0 }: Props) {
  return (
    <div className="vfd-bezel">
      <div className={`vfd-screen vfd-${palette}`}>
        {header && (
          <div className="vfd-header">{header}</div>
        )}
        <div
          className="vfd-content"
          style={maxHeight > 0 ? { maxHeight, overflowY: 'auto' } : undefined}
        >
          {children}
        </div>
      </div>
    </div>
  )
}