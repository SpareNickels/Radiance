import type { ModuleSize, RackLayout } from '../types/radio'
import type { Viewport } from './useIsMobile'

// Starting points for a tab. They are the tabs a new install starts with, and the choices in the New tab menu.
//
// A template is one list of modules in priority order: what matters most comes first. It is dealt out across
// the columns the screen has (three on desktop, two on a tablet, one on a phone): the 1st module to column 1,
// the 2nd to column 2, the 3rd to column 3, the 4th back to column 1, and so on. The same list reads top to
// bottom on a phone, so put the modules in the order you would want to scroll through them.

interface Template {
  id: string
  label: string
  hint: string
  /** Modules in priority order. */
  order: string[]
  /** Modules shown condensed on this tab. */
  condensed?: string[]
}

export const TAB_TEMPLATES: Template[] = [
  // Radio Control, VFO and Demod only appear for local hardware; for a web receiver they stay hidden.
  { id: 'listen', label: 'Listen', hint: 'Radio, tuner, waterfall, signal, memory and more',
    order: ['KiwiReceiver', 'SpectrumWaterfall', 'KiwiTuner', 'KiwiSignal', 'PeaksPanel', 'Waveform', 'MemoryPanel', 'RecorderPanel', 'TuneHistory', 'ClockPanel',
            'RadioControl', 'VfoPanel', 'DemodPanel'] },
  { id: 'decode', label: 'Decode', hint: 'Decoders, tuner, mini waterfall, map and callsigns',
    order: ['DecodersPanel', 'AnalysisPanel', 'KiwiTuner', 'MiniWaterfall', 'MapPanel', 'CallsignPanel', 'SpeechPanel', 'KiwiSignal'],
    condensed: ['KiwiTuner', 'KiwiSignal'] },
  { id: 'reference', label: 'Reference', hint: 'Radio reference, propagation, map and clock',
    order: ['RadioReference', 'OnAirPanel', 'PropagationPanel', 'MapPanel', 'ClockPanel'] },
  { id: 'blank', label: 'Blank', hint: 'Empty. Add modules in Layout', order: [] },
]

/** The tabs a new install starts with (everything but Blank). */
export const STARTER_TABS = TAB_TEMPLATES.filter(t => t.id !== 'blank')

const COLUMNS: Record<Viewport, number> = { phone: 1, tablet: 2, desktop: 3 }

const slot = (moduleId: string) => ({ moduleId, colSpan: 1, rowSpan: 1 })

export function templateLayout(id: string, viewport: Viewport): RackLayout {
  const t = TAB_TEMPLATES.find(x => x.id === id) ?? TAB_TEMPLATES[0]
  const n = Math.max(1, Math.min(COLUMNS[viewport], t.order.length))
  const cols: string[][] = Array.from({ length: n }, () => [])
  t.order.forEach((m, i) => cols[i % n].push(m))
  const sizes: Record<string, ModuleSize> = {}
  // A tab should show what it is for, so nothing starts folded away (a phone's default is to fold most modules).
  for (const m of t.order) sizes[m] = t.condensed?.includes(m) ? 'condensed' : 'full'
  return { columnCount: n, columns: cols.map(c => ({ slots: c.map(slot) })), sizes }
}
