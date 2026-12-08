import { useEffect, useRef } from 'react'
import {
  useReceiverStore,
  selectHardware,
  selectView,
  selectDemods,
  selectActiveDemod,
} from '../../store/receiverStore'
import { type WaterfallLine } from '../../types/radio'
import RackModule, { type ModuleOption } from '../rack/RackModule'
import * as Waterfall from '../../lib/waterfall'
import type { PaletteName } from '../../lib/waterfall'
import { tuneTo } from '../../lib/radio'
import { useSettings } from '../../store/settingsStore'
import { buildTicks } from './SpectrumWaterfall'

const PALETTES = ['sdrclassic', 'inferno', 'viridis', 'plasma', 'grayscale'] as const

const OPTIONS: ModuleOption[] = [
  { key: 'height', label: 'Height', type: 'choice', default: 'medium',
    choices: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] },
  { key: 'palette', label: 'Colors', type: 'choice', default: 'sdrclassic',
    choices: PALETTES.map(p => [p, p] as [string, string]) },
  { key: 'ruler', label: 'Frequency labels', type: 'toggle', default: true },
]

/**
 * A small waterfall strip for tabs that are about something else. It shows the same band the receiver is
 * showing, and a tap tunes. It never pans or zooms by itself, so it can't catch a scroll meant for the page.
 */
export default function MiniWaterfall() {
  const hardware    = useReceiverStore(selectHardware)
  const demods      = useReceiverStore(selectDemods)
  const activeDemod = useReceiverStore(selectActiveDemod)
  const activeId    = useReceiverStore(selectView).activeDemodId
  const subscribeWaterfall = useReceiverStore(s => s.subscribeWaterfall)

  const specRef  = useRef<HTMLCanvasElement>(null)
  const wfRef    = useRef<HTMLCanvasElement>(null)
  const rulerRef = useRef<HTMLDivElement>(null)
  const id       = useRef(`mini-${Math.random().toString(36).slice(2)}`)
  const ready    = useRef(false)

  const mod     = useSettings(s => s.modules.MiniWaterfall)
  const palette: PaletteName = (PALETTES as readonly unknown[]).includes(mod?.palette) ? mod!.palette as PaletteName : 'sdrclassic'
  const height  = mod?.height === 'small' || mod?.height === 'large' ? mod.height : 'medium'
  const showRuler = mod?.ruler !== false
  const paletteRef = useRef(palette)
  paletteRef.current = palette

  const range = useRef({ min: -120, max: -20 })
  const ema   = useRef<{ lo: number; hi: number } | null>(null)
  const lastAuto = useRef(0)

  useEffect(() => {
    const spec = specRef.current, wf = wfRef.current, ruler = rulerRef.current
    if (!spec || !wf || !ruler || ready.current) return
    spec.id = id.current; wf.id = `${id.current}-wf`; ruler.id = `${id.current}-ruler`

    Waterfall.init(spec.id, wf.id, ruler.id,
      { fftSize: 2048, historyLines: 300, minDbm: range.current.min, maxDbm: range.current.max,
        palette: paletteRef.current, enabledOverlays: [], tapOnly: true },
      {
        OnZoomChanged: () => {},
        OnHoverHz: () => {},
        OnWaterfallClick: hz => { void tuneTo({ hz }) },
      })
    ready.current = true

    const unsub = subscribeWaterfall((line: WaterfallLine) => {
      Waterfall.pushLine(id.current, line.dbmBins, line.seq, line.reset, line.loHz, line.hiHz)
      // Follow the signal level, about twice a second.
      const now = performance.now()
      if (now - lastAuto.current < 500) return
      lastAuto.current = now
      const sorted = Float32Array.from(line.dbmBins).sort()
      const q = (f: number) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))]
      const lo = q(0.05) - 3, hi = Math.max(q(0.995) + 8, lo + 35)
      const e = ema.current ?? { lo, hi }
      e.lo += (lo - e.lo) * 0.2; e.hi += (hi - e.hi) * 0.2
      ema.current = e
      const min = Math.round(e.lo / 5) * 5, max = Math.round(e.hi / 5) * 5
      if (min !== range.current.min || max !== range.current.max) {
        range.current = { min, max }
        Waterfall.updatePalette(id.current, paletteRef.current, min, max)
        Waterfall.updateState(id.current, { minDbm: min, maxDbm: max })
      }
    })
    return () => { unsub(); Waterfall.dispose(id.current); ready.current = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (ready.current) Waterfall.updateState(id.current, {
      hwCenterHz: hardware.hwCenterHz, sampleRateHz: hardware.sampleRateHz,
      demods, activeDemodId: activeId, squelchDb: activeDemod?.squelchDb ?? -90,
    })
  }, [hardware.hwCenterHz, hardware.sampleRateHz, demods, activeId, activeDemod])

  useEffect(() => {
    if (ready.current) Waterfall.updatePalette(id.current, palette, range.current.min, range.current.max)
  }, [palette])

  const ticks = buildTicks(hardware.hwCenterHz, hardware.sampleRateHz, 0, 1)

  return (
    <RackModule moduleId="MiniWaterfall" title="Mini waterfall" titleStyle="steelstamped" isDisplay options={OPTIONS}>
      {/* The spectrum half of the engine is not used here; it stays hidden */}
      <div style={{ display: 'none' }}><canvas ref={specRef} /></div>

      <div ref={rulerRef} className="freq-ruler" style={{ position: 'relative', userSelect: 'none', ...(showRuler ? {} : { display: 'none' }) }}>
        {ticks.map((t, i) => (
          <span key={i} className="ruler-tick-label" style={{ left: `${t.pct.toFixed(2)}%` }}>{t.label}</span>
        ))}
      </div>

      <div className={`mini-wf mini-wf--${height}`} style={{ position: 'relative' }}>
        <canvas ref={wfRef} style={{ width: '100%', height: '100%' }} />
      </div>
    </RackModule>
  )
}
