import { useEffect, useRef, useState, useCallback } from 'react'
import {
  useReceiverStore,
  selectHardware,
  selectView,
  selectDemods,
  selectActiveDemod,
} from '../../store/receiverStore'
import { type WaterfallLine } from '../../types/radio'
import { subscribeStep, sharedStepHz } from '../../lib/sharedStep'
import RackModule from '../rack/RackModule'
import BandStrip from './BandStrip'
import * as Waterfall from '../../lib/waterfall'
import { useFt8Store } from '../../backends/ft8/ft8Engine'
import type { PaletteName, WaterfallCallbacks } from '../../lib/waterfall'

// ── Constants ─────────────────────────────────────────────────────────────────

const PALETTES = ['sdrclassic', 'inferno', 'viridis', 'plasma', 'grayscale'] as const

const OVERLAYS: Record<string, string> = {
  dbmScale:         'dBm',
  squelchThreshold: 'Squelch',
}

/** Hover readout: same resolution as the Tuner (100 Hz in MHz). */
function fmtHover(hz: number): string {
  return hz >= 1e6 ? `${(hz / 1e6).toFixed(4)}M` : fmtHz(hz)
}

function fmtSpanHz(hz: number): string {
  return hz >= 1e6 ? `${(hz / 1e6).toFixed(3)} MHz` : hz >= 1e3 ? `${(hz / 1e3).toFixed(hz >= 1e5 ? 0 : 1)} kHz` : `${hz.toFixed(0)} Hz`
}

function fmtTick(f: number, interval: number): string {
  if (f >= 1e6) {
    const d = interval >= 1e6 ? 0 : interval >= 1e5 ? 1 : interval >= 1e4 ? 2 : interval >= 1e3 ? 3 : interval >= 100 ? 4 : 5
    return `${(f / 1e6).toFixed(d)}M`
  }
  if (f >= 1e3) return `${(f / 1e3).toFixed(interval >= 1e3 ? 0 : interval >= 100 ? 1 : 2)}k`
  return `${f.toFixed(0)}`
}

function fmtHz(hz: number): string {
  if (hz >= 1e9) return `${(hz / 1e9).toFixed(3)}G`
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(3)}M`
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(0)}k`
  return `${hz.toFixed(0)}`
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function SpectrumWaterfall() {
  const backend         = useReceiverStore(s => s.backend)
  const hardware        = useReceiverStore(selectHardware)
  const view            = useReceiverStore(selectView)
  const demods          = useReceiverStore(selectDemods)
  const activeDemod     = useReceiverStore(selectActiveDemod)
  const createDemod     = useReceiverStore(s => s.createDemod)
  const updateDemod     = useReceiverStore(s => s.updateDemod)
  const setActiveDemod  = useReceiverStore(s => s.setActiveDemod)
  const setZoom         = useReceiverStore(s => s.setZoom)
  const subscribeWaterfall = useReceiverStore(s => s.subscribeWaterfall)

  // Canvas refs
  const specRef  = useRef<HTMLCanvasElement>(null)
  const wfRef    = useRef<HTMLCanvasElement>(null)
  const rulerRef = useRef<HTMLDivElement>(null)

  // Stable instance key — survives re-renders, unique per mounted instance
  const specId      = useRef(`spec-${Math.random().toString(36).slice(2)}`)
  const initialized = useRef(false)

  // Display config
  const [palette,         setPaletteState]    = useState<PaletteName>('sdrclassic')
  const [minDbm,          setMinDbm]          = useState(-120)
  const [maxDbm,          setMaxDbm]          = useState(-20)
  // Auto-range: follow the incoming data so quiet bands (HF noise ~ -120 dBm)
  // still show contrast. Turned off as soon as the user edits the range by hand.
  const [autoRange,       setAutoRange]       = useState(true)
  const autoRef      = useRef(true)
  const autoEma      = useRef<{ lo: number; hi: number } | null>(null)
  const lastAutoAt   = useRef(0)
  const rangeRef     = useRef({ min: -120, max: -20 })
  const [enabledOverlays, setEnabledOverlays] = useState<Set<string>>(new Set())

  // Zoom — driven by waterfall callbacks, mirrored back to store + used for ruler
  const [zoomStart, setZoomStartLocal] = useState(0)
  const [zoomEnd,   setZoomEndLocal]   = useState(1)

  // Hover — driven by waterfall, used for ruler label only
  const [hoverHz,  setHoverHz]  = useState(0)
  const [hoverPct, setHoverPct] = useState(-1)

  // Step size — synced from VfoPanel via lightweight pub/sub
  const stepHzRef = useRef(sharedStepHz)
  useEffect(() => {
    return subscribeStep(hz => {
      stepHzRef.current = hz
      if (initialized.current)
        Waterfall.updateState(specId.current, { stepHz: hz })
    })
  }, [])

  // ── Ruler ticks ───────────────────────────────────────────────────────────

  const [panShift, setPanShift] = useState(0)
  const ticks = buildTicks(hardware.hwCenterHz + panShift, hardware.sampleRateHz, zoomStart, zoomEnd)

  // ── Waterfall callbacks — stable refs so init effect runs only once ────────
  //
  // OnWaterfallClick needs current state, so we patch it via ref whenever
  // the relevant state changes, without re-running the init effect.

  const callbacksRef = useRef<WaterfallCallbacks>({
    OnZoomChanged:    (start, end) => {
      setZoomStartLocal(start)
      setZoomEndLocal(end)
      setZoom(start, end)
    },
    OnHoverHz:        (hz, pct) => { setHoverHz(hz); setHoverPct(pct) },
    OnWaterfallClick: () => {},   // patched below
  })

  useEffect(() => {
    callbacksRef.current.OnWaterfallClick = async (clickedHz: number) => {
      if (activeDemod) {
        // Move the active demod to the clicked frequency, keeping its mode/filter.
        // updateDemod handles out-of-span by retuning the hardware if needed.
        await updateDemod(
          activeDemod.id,
          clickedHz,
          activeDemod.mode,
          activeDemod.filterLowHz,
          activeDemod.filterHighHz,
        )
      } else {
        // No active demod — create one with WFM defaults.
        // createDemod handles out-of-span retuning internally.
        const id = await createDemod(clickedHz, 'WFM', -100_000, 100_000)
        if (id) setActiveDemod(id)
      }
    }
  }, [activeDemod, createDemod, updateDemod, setActiveDemod])

  // ── Init — runs once after canvases mount ─────────────────────────────────

  useEffect(() => {
    const spec  = specRef.current
    const wf    = wfRef.current
    const ruler = rulerRef.current
    if (!spec || !wf || !ruler || initialized.current) return

    spec.id  = specId.current
    wf.id    = `${specId.current}-wf`
    ruler.id = `${specId.current}-ruler`

    Waterfall.init(
      spec.id, wf.id, ruler.id,
      {
        fftSize:         2048,
        historyLines:    300,
        minDbm,
        maxDbm,
        palette,
        enabledOverlays: [...enabledOverlays],
      },
      {
        OnZoomChanged:    (s, e) => callbacksRef.current.OnZoomChanged(s, e),
        OnHoverHz:        (hz, pct) => callbacksRef.current.OnHoverHz(hz, pct),
        OnWaterfallClick: (hz) => callbacksRef.current.OnWaterfallClick(hz),
        OnPanShift:       (hz) => setPanShift(hz),
        // Remote receivers zoom/pan on the server for real resolution.
        OnWheelZoom: (zoomIn, pivotHz, pivotFrac) => {
          const st = useReceiverStore.getState()
          if (st.backend !== 'kiwi') return false
          st.kiwiZoomAt(zoomIn, pivotHz, pivotFrac)
          return true
        },
        OnPanHz: deltaHz => {
          const st = useReceiverStore.getState()
          if (st.backend !== 'kiwi') return false
          st.kiwiPanBy(deltaHz)
          return true
        },
      } satisfies WaterfallCallbacks,
    )

    initialized.current = true

    // Waterfall lines bypass React state — pushed straight to canvas
    const unsubWaterfall = subscribeWaterfall((line: WaterfallLine) => {
      Waterfall.pushLine(specId.current, line.dbmBins, line.seq, line.reset, line.loHz, line.hiHz)

      // Auto-range, evaluated ~2x per second
      if (!autoRef.current) return
      const now = performance.now()
      if (now - lastAutoAt.current < 500) return
      lastAutoAt.current = now
      const sorted = Float32Array.from(line.dbmBins).sort()
      const q = (f: number) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))]
      const lo = q(0.05) - 3
      const hi = Math.max(q(0.995) + 8, lo + 35)
      const e = autoEma.current ?? { lo, hi }
      e.lo += (lo - e.lo) * 0.2
      e.hi += (hi - e.hi) * 0.2
      autoEma.current = e
      const min = Math.round(e.lo / 5) * 5, max = Math.round(e.hi / 5) * 5
      if (min !== rangeRef.current.min || max !== rangeRef.current.max) {
        rangeRef.current = { min, max }
        setMinDbm(min)
        setMaxDbm(max)
      }
    })

    return () => {
      unsubWaterfall()
      Waterfall.dispose(specId.current)
      initialized.current = false
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // FT8 decodes from the last two slots appear as labeled markers on the spectrum.
  useEffect(() => {
    return useFt8Store.subscribe(s => {
      if (!initialized.current) return
      const newest = s.decodes[0]?.slotStartMs
      const m: Waterfall.WaterfallMarker[] = newest === undefined ? [] : s.decodes
        .filter(d => d.slotStartMs >= newest - 15_000)
        .map(d => ({
          hz: d.freqHz,
          label: d.cq ? `CQ ${d.from ?? ''}`.trim() : (d.from ?? d.text.split(' ')[0]),
          fresh: d.slotStartMs === newest,
          cq: d.cq,
        }))
      Waterfall.setMarkers(specId.current, m)
    })
  }, [])

  // ── Sync state changes to waterfall imperatively ──────────────────────────

  useEffect(() => {
    if (!initialized.current) return
    Waterfall.updateState(specId.current, {
      hwCenterHz:   hardware.hwCenterHz,
      sampleRateHz: hardware.sampleRateHz,
      demods,
      activeDemodId: view.activeDemodId,
      squelchDb:    activeDemod?.squelchDb ?? -90,
      stepHz:       stepHzRef.current,
      minDbm,
      maxDbm,
    })
  }, [hardware.hwCenterHz, hardware.sampleRateHz, demods, view.activeDemodId, activeDemod, minDbm, maxDbm])

  // ── Controls ──────────────────────────────────────────────────────────────

  const setPalette = useCallback((name: PaletteName) => {
    setPaletteState(name)
    if (initialized.current)
      Waterfall.updatePalette(specId.current, name, minDbm, maxDbm)
  }, [minDbm, maxDbm])

  const setDbmRange = useCallback((min: number, max: number) => {
    autoRef.current = false
    setAutoRange(false)
    rangeRef.current = { min, max }
    setMinDbm(min)
    setMaxDbm(max)
    if (initialized.current)
      Waterfall.updatePalette(specId.current, palette, min, max)
  }, [palette])

  const toggleOverlay = useCallback((name: string) => {
    setEnabledOverlays(prev => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name); else next.add(name)
      if (initialized.current)
        Waterfall.setOverlays(specId.current, [...next])
      return next
    })
  }, [])

  const resetZoom = useCallback(() => {
    setZoomStartLocal(0)
    setZoomEndLocal(1)
    setZoom(0, 1)
    if (initialized.current)
      Waterfall.updateState(specId.current, { zoomStart: 0, zoomEnd: 1 })
  }, [setZoom])

  // ── Render ────────────────────────────────────────────────────────────────

  const zoomed     = zoomStart > 0.001 || zoomEnd < 0.999
  const zoomedSpan = hardware.sampleRateHz * (zoomEnd - zoomStart)

  const btnBase: React.CSSProperties = {
    fontFamily: 'var(--font-mono)', fontSize: 8, padding: '2px 5px',
    borderRadius: 2, cursor: 'pointer', transition: 'all 0.1s', letterSpacing: 1,
  }

  return (
    <RackModule
      moduleId="SpectrumWaterfall"
      title="Spectrum / Waterfall"
      titleStyle="steelstamped"
      isDisplay
      meta={
        <>
          <span>{fmtSpanHz(hardware.sampleRateHz)} SPAN</span>
          {zoomed && (
            <span style={{ color: 'var(--accent)' }}>
              ZOOM {zoomedSpan >= 1e6
                ? `${(zoomedSpan / 1e6).toFixed(2)}M`
                : `${(zoomedSpan / 1e3).toFixed(0)}k`}
            </span>
          )}
          <span>{minDbm} / {maxDbm} dBm</span>
        </>
      }
    >
      {backend === 'kiwi' && <BandStrip />}

      {/* Spectrum canvas */}
      <div style={{ position: 'relative', height: backend === 'kiwi' ? 150 : 110, flexShrink: 0 }}>
        <canvas ref={specRef} className="display-canvas" style={{ width: '100%', height: '100%' }} />
      </div>

      {/* Frequency ruler */}
      <div ref={rulerRef} className="freq-ruler" style={{ position: 'relative', userSelect: 'none' }}>
        {ticks.map((t, i) => (
          <span key={i} className="ruler-tick-label" style={{ left: `${t.pct.toFixed(2)}%` }}>
            {t.label}
          </span>
        ))}
        {hoverPct >= 0 && (
          <span className="ruler-tick-label" style={{
            left: `${hoverPct.toFixed(2)}%`,
            color: 'var(--accent)', fontWeight: 'bold',
            background: 'var(--bg-deep)', padding: '0 2px', zIndex: 2,
          }}>
            {fmtHover(hoverHz)}
          </span>
        )}
      </div>

      {/* Waterfall canvas */}
      <div className={backend === 'kiwi' ? 'scope-wrap wf-kiwi' : 'scope-wrap'} style={{ position: 'relative' }}>
        <canvas ref={wfRef} style={{ width: '100%', height: '100%' }} />
      </div>

      {/* Controls bar */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        paddingTop: 6, flexWrap: 'wrap',
        borderTop: '1px solid var(--border)',
      }}>

        {/* Palette */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 8, letterSpacing: 1.5, textTransform: 'uppercase', color: 'var(--text-dim)' }}>
            Palette
          </span>
          <div style={{ display: 'flex', gap: 2 }}>
            {PALETTES.map(p => (
              <button key={p} onClick={() => setPalette(p)} style={{
                ...btnBase,
                border:     `1px solid ${palette === p ? 'var(--accent-dim)' : 'var(--border)'}`,
                color:      palette === p ? 'var(--accent)'      : 'var(--text-dim)',
                background: palette === p ? 'var(--accent-glow)' : '#0a0d0f',
              }}>
                {p}
              </button>
            ))}
          </div>
        </div>

        {/* Overlays */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 8, letterSpacing: 1.5, textTransform: 'uppercase', color: 'var(--text-dim)' }}>
            Show
          </span>
          {Object.entries(OVERLAYS).map(([key, label]) => {
            const on = enabledOverlays.has(key)
            return (
              <button key={key} onClick={() => toggleOverlay(key)} style={{
                ...btnBase,
                border:     `1px solid ${on ? 'var(--accent-dim)' : 'var(--border)'}`,
                color:      on ? 'var(--accent)'      : 'var(--text-dim)',
                background: on ? 'var(--accent-glow)' : '#0a0d0f',
              }}>
                {label}
              </button>
            )
          })}
        </div>

        {/* dBm range */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
          <button
            onClick={() => { autoRef.current = !autoRange; autoEma.current = null; setAutoRange(a => !a) }}
            title="Follow the incoming signal level"
            style={{
              ...btnBase,
              border:     `1px solid ${autoRange ? 'var(--accent-dim)' : 'var(--border)'}`,
              color:      autoRange ? 'var(--accent)'      : 'var(--text-dim)',
              background: autoRange ? 'var(--accent-glow)' : '#0a0d0f',
            }}>
            Auto
          </button>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 8, color: 'var(--text-dim)' }}>Floor</span>
          <input type="number" value={minDbm} step={5}
            onChange={e => setDbmRange(parseFloat(e.target.value), maxDbm)}
            style={{ width: 46, background: 'transparent', border: '1px solid var(--border)', borderRadius: 2, color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontSize: 9, textAlign: 'center', padding: '1px 2px', outline: 'none' }}
          />
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 8, color: 'var(--text-dim)' }}>→</span>
          <input type="number" value={maxDbm} step={5}
            onChange={e => setDbmRange(minDbm, parseFloat(e.target.value))}
            style={{ width: 46, background: 'transparent', border: '1px solid var(--border)', borderRadius: 2, color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontSize: 9, textAlign: 'center', padding: '1px 2px', outline: 'none' }}
          />
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 8, color: 'var(--text-dim)' }}>dBm</span>
        </div>

        {/* Zoom reset */}
        {zoomed && (
          <button onClick={resetZoom} style={{
            ...btnBase,
            border: '1px solid var(--accent-dim)', color: 'var(--accent)', background: 'var(--accent-glow)',
          }}>
            Reset Zoom
          </button>
        )}
      </div>
    </RackModule>
  )
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function buildTicks(
  hwCenterHz:   number,
  sampleRateHz: number,
  zoomStart:    number,
  zoomEnd:      number,
): { pct: number; label: string }[] {
  const spanStart = hwCenterHz - sampleRateHz / 2
  const start     = spanStart + zoomStart * sampleRateHz
  const end       = spanStart + zoomEnd   * sampleRateHz
  const span      = end - start
  if (span <= 0) return []

  // Smallest 1-2-5 interval that keeps the ruler at about six labels, at any zoom.
  const raw = span / 6
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const interval = [1, 2, 5, 10].map(m => m * mag).find(i => i >= raw) ?? mag * 10

  const ticks: { pct: number; label: string }[] = []
  const first = Math.ceil(start / interval) * interval
  for (let f = first; f <= end; f += interval)
    ticks.push({ pct: (f - start) / span * 100, label: fmtTick(f, interval) })
  return ticks
}