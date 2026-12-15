import { useEffect, useRef, useState, useCallback } from 'react'
import { canRetune } from '../../lib/auth'
import {
  useReceiverStore,
  selectHardware,
  selectView,
  selectDemods,
  selectActiveDemod,
} from '../../store/receiverStore'
import { type WaterfallLine } from '../../types/radio'
import { subscribeStep, sharedStepHz } from '../../lib/sharedStep'
import RackModule, { type ModuleOption } from '../rack/RackModule'
import BandStrip from './BandStrip'
import OwrxBands from './OwrxBands'
import * as Waterfall from '../../lib/waterfall'
import { useSpectrumLabels } from '../../lib/spectrumLabels'
import { useFt8Store } from '../../backends/ft8/ft8Engine'
import type { PaletteName, WaterfallCallbacks, SpectrumStyle } from '../../lib/waterfall'
import { tuneTo } from '../../lib/radio'
import { fs } from '../../lib/fs'
import { useModuleSize } from '../../lib/moduleSize'
import { useSettings, useModuleSetting } from '../../store/settingsStore'
import { FX_ID } from '../../lib/audioFxBinding'
import { KIWI_MAX_ZOOM } from '../../backends/kiwi/KiwiSession'
import { useKiwiDetails } from '../../backends/kiwi/kiwiDetails'

/** Deepest zoom the connected receiver can do itself (0 for OpenWebRX, which shows its whole band). */
const remoteZoomMax = () => useKiwiDetails.getState().details.zoomMax ?? KIWI_MAX_ZOOM
import { DEFAULT_NYQUIST, WIDE_NYQUIST, widthRange, stepWidth, edgesForWidth, toPresetMode } from '../../lib/bands'
import type { DemodMode } from '../../types/radio'

// ── Constants ─────────────────────────────────────────────────────────────────

const PALETTES = ['sdrclassic', 'inferno', 'viridis', 'plasma', 'grayscale'] as const

const OVERLAY_KEYS = ['dbmScale', 'squelchThreshold'] as const

const SIZES: [string, string][] = [['off', 'Off'], ['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]
type PartSize = 'off' | 'small' | 'medium' | 'large'
const partSize = (v: unknown, fallback: PartSize = 'medium'): PartSize =>
  v === 'off' || v === 'small' || v === 'medium' || v === 'large' ? v : fallback
const SZ = { small: 'wf-sz-s', medium: 'wf-sz-m', large: 'wf-sz-l' } as const

// Look of the display. Lives in the module's ⚙ menu and persists under the module id.
const OPTIONS: ModuleOption[] = [
  { key: 'waterfallSize', label: 'Waterfall', type: 'choice', default: 'medium', choices: SIZES },
  { key: 'spectrumSize', label: 'Spectrum', type: 'choice', default: 'medium', choices: SIZES },
  { key: 'traceStyle', label: 'Spectrum style', type: 'choice', default: 'bars',
    choices: [['line', 'Line'], ['filled', 'Filled'], ['bars', 'Bars']] },
  { key: 'peakHold', label: 'Peak hold', type: 'toggle', default: false },
  { key: 'palette', label: 'Waterfall colors', type: 'choice', default: 'sdrclassic',
    choices: PALETTES.map(p => [p, p] as [string, string]) },
  { key: 'staleRows', label: 'Rows from before a zoom', type: 'choice', default: 'dim',
    choices: [['keep', 'Keep'], ['dim', 'Dim'], ['clear', 'Clear']] },
  { key: 'ft8Labels', label: 'FT8 callsigns on spectrum', type: 'toggle', default: false },
  { key: 'dbmScale', label: 'dBm scale', type: 'toggle', default: false },
  { key: 'squelchThreshold', label: 'Squelch line', type: 'toggle', default: false },
]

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

function fmtWidth(w: number): string {
  return w >= 1000 ? `${(w / 1000).toFixed(w % 1000 === 0 ? 0 : 1)} kHz` : `${w} Hz`
}

function fmtHz(hz: number): string {
  if (hz >= 1e9) return `${(hz / 1e9).toFixed(3)}G`
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(3)}M`
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(0)}k`
  return `${hz.toFixed(0)}`
}

// ── Component ─────────────────────────────────────────────────────────────────

// Panning a radio on this computer: inside a cropped view the picture just slides. Once the view reaches the edge of what the
// radio captures (or isn't cropped at all) the radio's own center follows the drag, in steps so the radio isn't retuned on every mouse move.
let hwTarget: number | null = null
let hwTimer: ReturnType<typeof setTimeout> | null = null
function panHardware(st: ReturnType<typeof useReceiverStore.getState>, deltaHz: number): number | false {
  if (!st.radio || !canRetune()) return false
  const hw = st.state.hardware
  const v = st.state.view
  const cropped = v.zoomStart > 0.001 || v.zoomEnd < 0.999
  if (cropped && !((v.zoomStart <= 0.001 && deltaHz < 0) || (v.zoomEnd >= 0.999 && deltaHz > 0))) return false
  const half = hw.sampleRateHz / 2, caps = st.radio.capabilities
  const from = hwTarget ?? hw.hwCenterHz
  const to = Math.max(caps.minHz + half, Math.min(caps.maxHz - half, from + deltaHz))
  if (to === from) return 0
  hwTarget = to
  hwTimer ??= setTimeout(() => {
    hwTimer = null
    const t = hwTarget; hwTarget = null
    if (t !== null) void useReceiverStore.getState().setHwCenter(t)
  }, 200)
  return to - from
}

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
  const [specId] = useState(() => `spec-${Math.random().toString(36).slice(2)}`)
  const initialized = useRef(false)

  // Display config
  const mod = useSettings(s => s.modules.SpectrumWaterfall)
  const palette: PaletteName = (PALETTES as readonly unknown[]).includes(mod?.palette) ? mod!.palette as PaletteName : 'sdrclassic'
  const specStyle: SpectrumStyle = mod?.traceStyle === 'filled' || mod?.traceStyle === 'line' ? mod.traceStyle : 'bars'
  // Each half has its own size, or is off. The old single "Show" choice maps onto these until one is set.
  const oldView = mod?.view
  const specSize = partSize(mod?.spectrumSize, oldView === 'waterfall' ? 'off' : 'medium')
  const wfSize   = partSize(mod?.waterfallSize, oldView === 'spectrum' ? 'off' : 'medium')
  const peakHold = mod?.peakHold === true
  const staleRows: Waterfall.StaleRows = mod?.staleRows === 'keep' || mod?.staleRows === 'clear' ? mod.staleRows : 'dim'
  const ft8Labels = mod?.ft8Labels === true
  const overlayList = OVERLAY_KEYS.filter(k => mod?.[k] === true)
  const overlayKey = overlayList.join(',')
  const kiwiZoom = useReceiverStore(s => s.kiwiZoom)
  const [minDbm,          setMinDbm]          = useState(-120)
  const [maxDbm,          setMaxDbm]          = useState(-20)
  // Auto-range: follow the incoming data so quiet bands (HF noise ~ -120 dBm)
  // still show contrast. Turned off as soon as the user edits the range by hand.
  const [autoRange,       setAutoRange]       = useState(true)
  const autoRef      = useRef(true)
  const autoEma      = useRef<{ lo: number; hi: number } | null>(null)
  const lastAutoAt   = useRef(0)
  const rangeRef     = useRef({ min: -120, max: -20 })

  // Zoom — driven by waterfall callbacks, mirrored back to store + used for ruler
  // A remount (switching tabs) keeps the crop the store remembers.
  const [zoomStart, setZoomStartLocal] = useState(() => useReceiverStore.getState().state.view.zoomStart ?? 0)
  const [zoomEnd,   setZoomEndLocal]   = useState(() => useReceiverStore.getState().state.view.zoomEnd ?? 1)
  const localViewRef = useRef<[number, number]>([0, 1])
  localViewRef.current = [zoomStart, zoomEnd]

  // The notch (shared with the Signal module through settings) is placed by clicking the display.
  const [notchHz, setNotchHz] = useModuleSetting<number | null>(FX_ID, 'notchHz', null)
  const [notchArmed, setNotchArmed] = useState(false)
  const notchArmedRef = useRef(false)
  notchArmedRef.current = notchArmed
  const placeNotch = useRef<(hz: number) => void>(() => {})
  placeNotch.current = hz => { setNotchHz(Math.round(hz)); setNotchArmed(false) }
  useEffect(() => { if (initialized.current) Waterfall.setNotch(specId, notchHz) }, [notchHz, specId])

  // Hover — driven by waterfall, used for ruler label only
  const [hoverHz,  setHoverHz]  = useState(0)
  const [hoverPct, setHoverPct] = useState(-1)

  // Step size — synced from the Tuner via lightweight pub/sub
  const stepHzRef = useRef(sharedStepHz)
  useEffect(() => {
    return subscribeStep(hz => {
      stepHzRef.current = hz
      if (initialized.current)
        Waterfall.updateState(specId, { stepHz: hz })
    })
  }, [specId])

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
      if (notchArmedRef.current) { placeNotch.current(clickedHz); return }   // this click places the notch, not a tune
      if (activeDemod) {
        // Move the active demod to the clicked frequency, keeping its mode/filter.
        // updateDemod handles out-of-span by retuning the hardware if needed.
        await tuneTo({ hz: clickedHz })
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

    spec.id  = specId
    wf.id    = `${specId}-wf`
    ruler.id = `${specId}-ruler`

    Waterfall.init(
      spec.id, wf.id, ruler.id,
      {
        fftSize:         2048,
        historyLines:    700,
        minDbm,
        maxDbm,
        palette,
        enabledOverlays: overlayList,
      },
      {
        OnZoomChanged:    (s, e) => callbacksRef.current.OnZoomChanged(s, e),
        OnHoverHz:        (hz, pct) => callbacksRef.current.OnHoverHz(hz, pct),
        OnWaterfallClick: (hz) => callbacksRef.current.OnWaterfallClick(hz),
        OnPanShift:       (hz) => setPanShift(hz),
        // Remote receivers zoom/pan on the server for real resolution.
        OnWheelZoom: (zoomIn, pivotHz, pivotFrac) => {
          const st = useReceiverStore.getState()
          if (st.backend !== 'kiwi') {
            // A radio on this computer: zooming in crops the picture; zooming out past the whole span widens what the radio captures.
            const [zs, ze] = localViewRef.current
            if (zoomIn || zs > 0.001 || ze < 0.999 || !st.radio || !canRetune()) return false
            const rates = [...st.radio.capabilities.sampleRates].sort((a, b) => a - b)
            const next = rates.find(r => r > st.state.hardware.sampleRateHz * 1.01)
            if (next === undefined) return false
            void st.setSampleRate(next)
            return true
          }
          // Past the receiver's deepest zoom (or while cropped), zoom locally instead.
          const [zs, ze] = localViewRef.current
          const cropped = zs > 0.001 || ze < 0.999
          if ((zoomIn && st.kiwiZoom >= remoteZoomMax()) || (!zoomIn && cropped)) return false
          st.kiwiZoomAt(zoomIn, pivotHz, pivotFrac)
          return true
        },
        OnPanHz: deltaHz => {
          const st = useReceiverStore.getState()
          if (st.backend !== 'kiwi') return panHardware(st, deltaHz)
          if (remoteZoomMax() === 0) return false   // no server-side window: pan the crop here
          const [zs, ze] = localViewRef.current
          if (zs > 0.001 || ze < 0.999) return false   // panning inside a local crop
          return st.kiwiPanBy(deltaHz)
        },
      } satisfies WaterfallCallbacks,
    )

    initialized.current = true
    {
      const [zs, ze] = localViewRef.current
      if (zs > 0.001 || ze < 0.999) Waterfall.updateState(specId, { zoomStart: zs, zoomEnd: ze })
    }
    Waterfall.setSpectrumStyle(specId, specStyle, peakHold)
    Waterfall.setStaleRows(specId, staleRows)
    Waterfall.setNotch(specId, notchHz)

    // Waterfall lines bypass React state — pushed straight to canvas
    const unsubWaterfall = subscribeWaterfall((line: WaterfallLine) => {
      Waterfall.pushLine(specId, line.dbmBins, line.seq, line.reset, line.loHz, line.hiHz)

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
      Waterfall.dispose(specId)
      initialized.current = false
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // FT8 decodes from the last two slots can be shown as labeled markers on the spectrum (the ⚙ menu turns them on).
  // Other modules (peaks, stations) put their marks in the shared label store; they are drawn with the FT8 ones.
  useEffect(() => {
    const show = () => {
      if (!initialized.current) return
      const s = useFt8Store.getState()
      const newest = s.decodes[0]?.slotStartMs
      const ft8: Waterfall.WaterfallMarker[] = !ft8Labels || newest === undefined ? [] : s.decodes
        .filter(d => d.slotStartMs >= newest - 15_000)
        .map(d => ({
          hz: d.freqHz,
          label: d.cq ? `CQ ${d.from ?? ''}`.trim() : (d.from ?? d.text.split(' ')[0]),
          fresh: d.slotStartMs === newest,
          cq: d.cq,
        }))
      Waterfall.setMarkers(specId, [...ft8, ...Object.values(useSpectrumLabels.getState().sets).flat()])
    }
    show()
    const u1 = useFt8Store.subscribe(show), u2 = useSpectrumLabels.subscribe(show)
    return () => { u1(); u2() }
  }, [ft8Labels, specId])

  // ── Sync state changes to waterfall imperatively ──────────────────────────

  useEffect(() => {
    if (!initialized.current) return
    Waterfall.updateState(specId, {
      hwCenterHz:   hardware.hwCenterHz,
      sampleRateHz: hardware.sampleRateHz,
      demods,
      activeDemodId: view.activeDemodId,
      squelchDb:    activeDemod?.squelchDb ?? -90,
      stepHz:       stepHzRef.current,
      minDbm,
      maxDbm,
    })
  }, [hardware.hwCenterHz, hardware.sampleRateHz, demods, view.activeDemodId, activeDemod, minDbm, maxDbm, specId])

  // ── Controls ──────────────────────────────────────────────────────────────

  // Look settings come from the ⚙ menu; push changes to the canvas.
  useEffect(() => { if (initialized.current) Waterfall.setSpectrumStyle(specId, specStyle, peakHold) }, [specStyle, peakHold, specId])
  useEffect(() => { if (initialized.current) Waterfall.updatePalette(specId, palette, rangeRef.current.min, rangeRef.current.max) }, [palette, specId])
  useEffect(() => { if (initialized.current) Waterfall.setStaleRows(specId, staleRows) }, [staleRows, specId])
  useEffect(() => { if (initialized.current) Waterfall.setOverlays(specId, overlayList) }, [overlayKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const setDbmRange = useCallback((min: number, max: number) => {
    autoRef.current = false
    setAutoRange(false)
    rangeRef.current = { min, max }
    setMinDbm(min)
    setMaxDbm(max)
    if (initialized.current)
      Waterfall.updatePalette(specId, palette, min, max)
  }, [palette, specId])

  const resetZoom = useCallback(() => {
    setZoomStartLocal(0)
    setZoomEndLocal(1)
    setZoom(0, 1)
    if (initialized.current)
      Waterfall.updateState(specId, { zoomStart: 0, zoomEnd: 1 })
  }, [setZoom, specId])

  // + / − : the receiver's own zoom first; past its deepest level, crop what it sent.
  const zoomStep = useCallback((dir: 1 | -1) => {
    const st = useReceiverStore.getState()
    const [zs, ze] = localViewRef.current
    const cropped = zs > 0.001 || ze < 0.999
    if ((dir > 0 && st.kiwiZoom >= remoteZoomMax()) || (dir < 0 && cropped)) {
      const span = ze - zs
      const ns = Math.min(1, Math.max(0.004, span * (dir > 0 ? 0.5 : 2)))
      // Zooming in closes in on the tuned frequency (when it is in view); zooming out keeps the middle.
      let c = (zs + ze) / 2
      if (dir > 0) {
        const { demods, hardware: hw } = st.state
        const d = demods.find(x => x.id === st.state.view.activeDemodId) ?? demods[0]
        if (d && hw.sampleRateHz > 0) {
          const f = (d.frequencyHz - (hw.hwCenterHz - hw.sampleRateHz / 2)) / hw.sampleRateHz
          if (f > zs && f < ze) c = f
        }
      }
      let a = c - ns / 2, b = c + ns / 2
      if (a < 0) { b -= a; a = 0 }
      if (b > 1) { a -= b - 1; b = 1 }
      a = Math.max(0, a)
      setZoomStartLocal(a); setZoomEndLocal(b); setZoom(a, b)
      if (initialized.current) Waterfall.updateState(specId, { zoomStart: a, zoomEnd: b })
    } else st.kiwiZoomBy(dir)
  }, [setZoom, specId])

  // A new receiver zoom level replaces any local crop.
  const seenZoom = useRef(kiwiZoom)
  useEffect(() => {
    if (seenZoom.current === kiwiZoom) return   // first run after a remount: keep the restored crop
    seenZoom.current = kiwiZoom
    resetZoom()
  }, [kiwiZoom]) // eslint-disable-line react-hooks/exhaustive-deps

  // Filter width, from the active demod. Steps along a ladder that is fine at CW widths.
  const demod = backend === 'kiwi' ? activeDemod ?? demods[0] : activeDemod
  const pMode = demod ? toPresetMode(demod.mode) : 'AM'
  const width = demod ? Math.round(demod.filterHighHz - demod.filterLowHz) : 0
  const audioRate = useKiwiDetails(s => s.details.audioRateHz)
  const noServerZoom = useKiwiDetails(s => s.details.zoomMax === 0)
  const nyq = noServerZoom || backend !== 'kiwi' ? WIDE_NYQUIST : audioRate && audioRate > 4000 ? audioRate / 2 : DEFAULT_NYQUIST
  const [wMin, wMax] = widthRange(pMode, nyq)
  const changeWidth = (dir: 1 | -1) => {
    if (!demod) return
    const [lo, hi] = edgesForWidth(pMode, stepWidth(width, dir, wMin, wMax), nyq)
    void tuneTo({ hz: demod.frequencyHz, mode: pMode as DemodMode, lowHz: lo, highHz: hi })
  }

  // ── Render ────────────────────────────────────────────────────────────────

  const zoomed    = zoomStart > 0.001 || zoomEnd < 0.999
  const zoomedSpan = hardware.sampleRateHz * (zoomEnd - zoomStart)
  const virtualZoom = Math.max(0, Math.round(Math.log2(1 / Math.max(zoomEnd - zoomStart, 1e-3))))

  const btnBase: React.CSSProperties = {
    fontFamily: 'var(--font-mono)', fontSize: fs(8), padding: '2px 5px',
    borderRadius: 2, cursor: 'pointer', transition: 'all 0.1s', letterSpacing: 1,
  }

  const { size } = useModuleSize('SpectrumWaterfall')
  const cond = size === 'condensed'

  return (
    <RackModule
      moduleId="SpectrumWaterfall"
      title="Waterfall"
      titleStyle="steelstamped"
      isDisplay
      condensed
      options={OPTIONS}
      meta={
        <>
          {/* Most useful first: on a narrow header the later ones drop off rather than wrap */}
          {zoomed && (
            <span style={{ color: 'var(--accent)' }}>
              ZOOM {zoomedSpan >= 1e6
                ? `${(zoomedSpan / 1e6).toFixed(2)}M`
                : `${(zoomedSpan / 1e3).toFixed(0)}k`}
            </span>
          )}
          <span>{fmtSpanHz(hardware.sampleRateHz)} SPAN</span>
          <span>{minDbm} / {maxDbm} dBm</span>
        </>
      }
    >
      {backend === 'kiwi' && !cond && !noServerZoom && <BandStrip />}
      {backend === 'kiwi' && !cond && noServerZoom && <OwrxBands />}

      {/* Spectrum canvas */}
      <div className={`wf-spec ${SZ[specSize === 'off' ? 'medium' : specSize]}${backend !== 'kiwi' ? ' wf-spec--rf' : ''}`}
           style={specSize === 'off' ? { display: 'none' } : undefined}>
        <canvas ref={specRef} className="display-canvas" style={{ width: '100%', height: '100%' }} />
      </div>

      {/* Frequency ruler */}
      <div ref={rulerRef} className="freq-ruler" style={{ position: 'relative', userSelect: 'none', ...(specSize === 'off' && wfSize === 'off' ? { display: 'none' } : {}) }}>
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
      <div className={`${backend === 'kiwi' ? 'scope-wrap wf-kiwi' : 'scope-wrap'} ${SZ[wfSize === 'off' ? 'medium' : wfSize]}`}
           style={{ position: 'relative', ...(wfSize === 'off' ? { display: 'none' } : {}) }}>
        <canvas ref={wfRef} style={{ width: '100%', height: '100%' }} />
      </div>

      {/* Controls bar */}
      {!cond && <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        paddingTop: 6, flexWrap: 'wrap',
        borderTop: '1px solid var(--border)',
      }}>

        {/* Server-side zoom (web receivers) */}
        {backend === 'kiwi' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {/* Two fixed-width numbers so the buttons never move: the receiver's own zoom, then what is magnified locally. */}
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), letterSpacing: 1.5, textTransform: 'uppercase', color: 'var(--text-dim)', whiteSpace: 'nowrap' }}
                  title={`The receiver is zoomed ${kiwiZoom}${virtualZoom > 0 ? `, and ${virtualZoom} more levels are magnified here from what it sends` : '. Past its deepest level, zoom magnifies locally'}`}>
              Zoom <span style={{ display: 'inline-block', minWidth: '2ch', textAlign: 'right' }}>{kiwiZoom}</span>
              <span style={{ display: 'inline-block', minWidth: '2.5ch', textAlign: 'left', marginLeft: 3, color: virtualZoom > 0 ? 'var(--accent)' : undefined, opacity: virtualZoom > 0 ? 1 : 0.4 }}>+{virtualZoom}</span>
            </span>
            <button className="wf-step" onClick={() => zoomStep(-1)} title="Zoom out" aria-label="Zoom out">−</button>
            <button className="wf-step" onClick={() => zoomStep(+1)} title="Zoom in. Past the receiver's deepest zoom this magnifies what it sent" aria-label="Zoom in">+</button>
          </div>
        )}

        {/* Filter bandwidth */}
        {demod && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), letterSpacing: 1.5, textTransform: 'uppercase', color: 'var(--text-dim)' }}>
              BW {fmtWidth(width)}
            </span>
            <button className="wf-step" disabled={width <= wMin} onClick={() => changeWidth(-1)} title="Narrower filter" aria-label="Narrower filter">−</button>
            <button className="wf-step" disabled={width >= wMax} onClick={() => changeWidth(+1)} title="Wider filter" aria-label="Wider filter">+</button>
          </div>
        )}

        {/* Notch (web receivers). The other clean-up switches live in the Signal module. */}
        {backend === 'kiwi' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button aria-pressed={notchArmed || notchHz !== null}
                    title={notchHz !== null ? 'Remove the notch' : notchArmed ? 'Click the spectrum where the tone is. Click here to cancel' : 'Notch out a tone: click this, then click the spectrum on it'}
                    onClick={() => { if (notchHz !== null) setNotchHz(null); else setNotchArmed(a => !a) }}
                    style={{ ...btnBase, border: `1px solid ${notchArmed || notchHz !== null ? '#a04040' : 'var(--border)'}`, color: notchArmed || notchHz !== null ? '#ff8a8a' : 'var(--text-dim)', background: notchArmed ? '#241010' : '#0a0d0f' }}>
              {notchHz !== null ? 'Notch ✕' : notchArmed ? 'Click tone…' : 'Notch'}
            </button>
          </div>
        )}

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
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)' }}>Floor</span>
          <input type="number" value={minDbm} step={5}
            onChange={e => setDbmRange(parseFloat(e.target.value), maxDbm)}
            style={{ width: 46, background: 'transparent', border: '1px solid var(--border)', borderRadius: 2, color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontSize: fs(9), textAlign: 'center', padding: '1px 2px', outline: 'none' }}
          />
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)' }}>→</span>
          <input type="number" value={maxDbm} step={5}
            onChange={e => setDbmRange(minDbm, parseFloat(e.target.value))}
            style={{ width: 46, background: 'transparent', border: '1px solid var(--border)', borderRadius: 2, color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontSize: fs(9), textAlign: 'center', padding: '1px 2px', outline: 'none' }}
          />
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)' }}>dBm</span>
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
      </div>}
    </RackModule>
  )
}

// ── Helpers ───────────────────────────────────────────────────────────────────

export function buildTicks(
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