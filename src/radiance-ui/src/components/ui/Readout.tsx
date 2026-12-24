import type { CSSProperties } from 'react'
import SegDisplay from './SegDisplay'
import DotMatrix from './DotMatrix'
import { fs } from '../../lib/fs'
import type { ModuleOption } from '../rack/ModuleMenu'
import type { ReadoutStyle } from '../../store/settingsStore'

/** The ⚙ menu entry that lets a module override the global readout style. Read it with useReadoutStyle(moduleId). */
export const READOUT_OPTION: ModuleOption = {
  key: 'readout', label: 'Readout style', type: 'choice', default: 'global',
  choices: [['global', 'Global'], ['standard', 'Standard'], ['hardware', 'Hardware']],
}

/** Colors a hardware readout can be set to. 'status' is for readouts that mean something (good, fair, bad):
 *  the module supplies the color for each value. */
export const TINTS: Record<string, string> = { cyan: 'var(--accent)', amber: 'var(--warn)', green: '#5fd38d', red: '#ff6b6b' }

export const TINT_OPTION: ModuleOption = {
  key: 'tint', label: 'Readout color', type: 'choice', default: 'cyan',
  choices: [['cyan', 'Cyan'], ['status', 'By condition'], ['amber', 'Amber'], ['green', 'Green'], ['red', 'Red']],
}

/** The color to draw a readout in, given the module's tint setting and what it would use for this value. */
export function tintColor(tint: string, status?: string): string {
  if (tint === 'status') return status && status !== 'var(--text-primary)' ? status : TINTS.cyan
  return TINTS[tint] ?? TINTS.cyan
}

/** The glass of a vacuum-fluorescent display: near black, a fine dot mesh over it, a thin bezel. */
export const HARDWARE_GLASS: CSSProperties = {
  padding: '5px 10px', background: '#02080b', border: '1px solid var(--border)', borderRadius: 2,
  boxShadow: 'inset 0 0 14px rgba(0,0,0,0.9)',
  backgroundImage: 'radial-gradient(rgba(0,0,0,0.55) 0.6px, transparent 0.7px)', backgroundSize: '3px 3px',
}

interface Props {
  text: string
  look: ReadoutStyle
  /** Size in CSS px at 100% text size; follows the user's text-size setting. */
  px: number
  unit?: string
  title?: string
  onClick?: () => void
  style?: CSSProperties
  /** Color of the lit segments in the hardware look. */
  color?: string
  /** Hardware look without the glass panel, for use inside something that already has a frame. */
  bare?: boolean
}

/** Digits and the few symbols seven segments can draw. Anything else is shown in dot matrix. */
const SEGMENTABLE = /^[\d\s.:\-—]*$/

/** A prominent readout in either look. In the hardware look numbers use seven-segment digits and text uses dot matrix. */
export default function Readout({ text, look, px, unit, title, onClick, style, color, bare }: Props) {
  if (look === 'standard') {
    return (
      <div className="freq-readout" title={title} onClick={onClick} style={{ fontSize: fs(px), ...style }}>
        {text}{unit && <span className="freq-unit">{unit}</span>}
      </div>
    )
  }
  return (
    <div title={title} onClick={onClick}
         style={{ ...(bare ? {} : HARDWARE_GLASS), display: 'flex', alignItems: 'flex-end', gap: 8, ...style }}>
      {SEGMENTABLE.test(text)
        ? <SegDisplay text={text} color={color} height={`calc(${px * 0.8}px * var(--ts))`} />
        : <DotMatrix text={text} color={color} height={`calc(${px * 0.65}px * var(--ts))`} />}
      {unit && <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 1, color: color ?? 'var(--accent)', textShadow: `0 0 6px ${color ?? 'var(--accent)'}`, paddingBottom: 1 }}>{unit}</span>}
    </div>
  )
}
