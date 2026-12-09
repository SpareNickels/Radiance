import type { ModuleSize, RackLayout } from '../types/radio'
import type { Viewport } from './useIsMobile'

// Starting points for a new tab. A template is written as columns for a wide screen; it is folded to
// fit tablets (two columns) and phones (one) so the same idea works on every device.

interface Template {
  id: string
  label: string
  hint: string
  columns: string[][]
  /** Modules shown condensed on this tab. */
  condensed?: string[]
}

export const TAB_TEMPLATES: Template[] = [
  { id: 'listen', label: 'Listen', hint: 'Radio, tuner, waterfall and signal',
    columns: [['KiwiReceiver', 'KiwiTuner', 'MemoryPanel', 'TuneHistory'], ['SpectrumWaterfall', 'KiwiSignal', 'Waveform']] },
  { id: 'digital', label: 'Digital', hint: 'Waterfall with the decoders beside it',
    columns: [['KiwiTuner', 'KiwiSignal', 'SpeechPanel'], ['SpectrumWaterfall', 'DecodersPanel']], condensed: ['KiwiSignal'] },
  { id: 'propagation', label: 'Propagation', hint: 'Conditions, callsign lookup and the radio',
    columns: [['PropagationPanel', 'CallsignPanel'], ['KiwiReceiver', 'KiwiTuner', 'MiniWaterfall']] },
  { id: 'blank', label: 'Blank', hint: 'Empty. Add modules in Layout',
    columns: [[]] },
]

const slot = (moduleId: string) => ({ moduleId, colSpan: 1, rowSpan: 1 })

export function templateLayout(id: string, viewport: Viewport): RackLayout {
  const t = TAB_TEMPLATES.find(x => x.id === id) ?? TAB_TEMPLATES[0]
  const want = viewport === 'phone' ? 1 : viewport === 'tablet' ? 2 : t.columns.length
  // Fold extra columns into the last one we have room for, keeping their order.
  const cols: string[][] = Array.from({ length: Math.max(1, Math.min(want, t.columns.length)) }, () => [])
  t.columns.forEach((c, i) => cols[Math.min(i, cols.length - 1)].push(...c))
  const all = t.columns.flat()
  const sizes: Record<string, ModuleSize> = {}
  // A tab should show what it is for, so nothing starts folded away (a phone's default is to fold most modules).
  for (const m of all) sizes[m] = t.condensed?.includes(m) ? 'condensed' : 'full'
  return { columnCount: cols.length, columns: cols.map(c => ({ slots: c.map(slot) })), sizes }
}
