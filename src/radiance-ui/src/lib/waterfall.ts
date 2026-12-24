// waterfall.ts — spectrum + waterfall renderer
//
// Key design points:
//   • DPR-aware: internal canvas buffers match physical pixels, CSS size stays fixed
//   • Bilinear interpolation: smooth bin→pixel mapping in both spectrum and waterfall
//   • Spectrum: Catmull-Rom spline outline, vertical palette gradient fill
//   • Overlays: registry-based, each is a pure draw fn — toggled from React
//   • Separate overlay canvases layered on top so data canvases are never cleared mid-frame
//   • Multi-demod: overlay draws a cursor + filter band for each active demodulator

import { watchVisible } from './visibility'
import type { DemodDescriptor } from '../types/radio'
import { scaledPx } from '../store/settingsStore'

// ── Types ─────────────────────────────────────────────────────────────────────

export type PaletteName = 'sdrclassic' | 'inferno' | 'viridis' | 'plasma' | 'grayscale'

export interface WaterfallConfig {
  fftSize:         number
  historyLines:    number
  minDbm:          number
  maxDbm:          number
  palette:         PaletteName
  enabledOverlays: string[]
  /** Only taps tune. No wheel zoom, drag-pan or pinch, so the display never captures a scroll (mini waterfall). */
  tapOnly?:        boolean
}

export interface WaterfallState {
  // Hardware span — matches IqBlock.HwCenterHz and IqBlock.SampleRateHz exactly.
  // The full rendered span is [hwCenterHz - sampleRateHz/2, hwCenterHz + sampleRateHz/2].
  // These only change when the hardware LO is retuned or sample rate changes.
  hwCenterHz:   number
  sampleRateHz: number

  // Active demodulators — rendered as cursors + filter bands on the overlay.
  // Sourced from DeviceState.demods; the waterfall has no opinion about them.
  demods:        DemodDescriptor[]

  // The demod ID currently highlighted in the overlay (thicker cursor, brighter band).
  activeDemodId: string | null

  // Display range for the dBm color mapping
  minDbm: number
  maxDbm: number

  // Squelch line — drawn by the squelchThreshold overlay if enabled
  squelchDb: number

  // Frequency snap step for the hover cursor and click callbacks
  stepHz: number

  // Zoom window as fractions of the full span [0..1].
  // Optional — only passed when explicitly setting zoom (e.g. reset).
  // The waterfall manages zoom internally via scroll wheel; these fields
  // allow the React layer to override it (e.g. "Reset Zoom" button).
  zoomStart?: number
  zoomEnd?:   number
}

export interface WaterfallCallbacks {
  // Zoom window changed by scroll wheel — store should call setZoom() with these values
  OnZoomChanged:    (start: number, end: number) => void
  // Hover position updated — hz = snapped frequency, pct = physical x as % of canvas width
  OnHoverHz:        (hz: number, pct: number) => void
  // User clicked the waterfall — store should call createDemod() or updateDemod()
  OnWaterfallClick: (hz: number) => void
  // Optional. Remote receivers (KiwiSDR) zoom/pan on the *server*: returning true
  // means the host handled it and the built-in client-side crop must not run.
  OnWheelZoom?:     (zoomIn: boolean, pivotHz: number, pivotFrac: number) => boolean
  // Returns how far the window actually moved (it stops at the band edge), or false if the host did not handle it.
  OnPanHz?:         (deltaHz: number) => number | false
  // Optimistic pan offset currently applied to the picture (Hz) — lets the ruler follow it.
  OnPanShift?:      (shiftHz: number) => void
}

/** `color` is "r,g,b". `tick` draws only a short mark at the top (no line or label). */
export interface WaterfallMarker { hz: number; label: string; fresh: boolean; cq?: boolean; color?: string; tick?: boolean }

interface OverlayEntry {
  drawSpec: ((ctx: CanvasRenderingContext2D, pw: number, ph: number, state: WaterfallState, dpr: number) => void) | null
  drawWf:   ((ctx: CanvasRenderingContext2D, pw: number, ph: number, state: WaterfallState, dpr: number) => void) | null
}

type Point = [number, number]

export type SpectrumStyle = 'line' | 'filled' | 'bars'

// ── Instance registry ─────────────────────────────────────────────────────────

/** What to do with history captured at a coarser zoom than the live rows: it can only be stretched, so it looks blocky. */
export type StaleRows = 'keep' | 'dim' | 'clear'

interface Instance {
  pushLine:      (dbmBins: number[] | Float32Array, seq: number, reset?: boolean, loHz?: number, hiHz?: number) => void
  updateState:   (patch: Partial<WaterfallState>) => void
  updatePalette: (name: PaletteName, minDbm: number, maxDbm: number) => void
  setOverlays:   (names: string[]) => void
  setMarkers:    (markers: WaterfallMarker[]) => void
  setNotch:      (hz: number | null) => void
  setSpectrumStyle: (style: SpectrumStyle, peakHold: boolean) => void
  setStaleRows:  (mode: StaleRows) => void
  dispose:      () => void
}

const _instances = new Map<string, Instance>()

// ── Public API ────────────────────────────────────────────────────────────────

export function init(
  specId:    string,
  wfId:      string,
  _rulerId:  string,          // reserved — ruler rendered in React
  config:    WaterfallConfig,
  callbacks: WaterfallCallbacks,
): void {
  const specCanvasMaybe = document.getElementById(specId) as HTMLCanvasElement | null
  const wfCanvasMaybe   = document.getElementById(wfId)   as HTMLCanvasElement | null
  if (!specCanvasMaybe || !wfCanvasMaybe) return

  const specCanvas = specCanvasMaybe
  const wfCanvas   = wfCanvasMaybe

  // ── Overlay canvases ───────────────────────────────────────────────────────
  const specOverlay = createOverlayCanvas(specCanvas)
  const wfOverlay   = createOverlayCanvas(wfCanvas)

  const spec    = specCanvas.getContext('2d')!
  const wf      = wfCanvas.getContext('2d')!
  const specOvl = specOverlay.getContext('2d')!
  const wfOvl   = wfOverlay.getContext('2d')!

  // ── Ring buffer ────────────────────────────────────────────────────────────
  const maxRows = config.historyLines
  const ringBuf = new Array<Float32Array | null>(maxRows).fill(null)
  // Frequency window each row was captured at (NaN = "whatever the view is now").
  // Lets history survive zoom/pan: old rows are re-projected onto the new axis.
  const ringLo  = new Float64Array(maxRows).fill(NaN)
  const ringHi  = new Float64Array(maxRows).fill(NaN)
  let latestDbm: Float32Array | null = null
  let latestLo  = NaN
  let latestHi  = NaN
  // Remote receivers pan on the server, which takes a round trip. While dragging we shift
  // the picture immediately by this many Hz and let the real rows catch up.
  let panShift  = 0
  let panSettle: ReturnType<typeof setTimeout> | null = null
  const notifyShift = () => callbacks.OnPanShift?.(panShift)
  let head      = 0
  let rowCount  = 0

  // Sequence number tracking — used to detect dropped frames
  let lastSeq   = -1

  // ── Palette ────────────────────────────────────────────────────────────────
  let palette = buildPalette(config.palette)
  // Same palette as one 32-bit word per entry (RGBA, little-endian): a pixel is a single store.
  const toPal32 = (p: Uint8Array) => { const o = new Uint32Array(256); for (let i = 0; i < 256; i++) o[i] = (p[i*4] | (p[i*4+1] << 8) | (p[i*4+2] << 16) | (255 << 24)) >>> 0; return o }
  let pal32 = toPal32(palette)

  // ── Zoom ───────────────────────────────────────────────────────────────────
  let zoomStart = 0.0
  let zoomEnd   = 1.0

  // ── State ──────────────────────────────────────────────────────────────────
  let state: WaterfallState = {
    hwCenterHz:   0,
    sampleRateHz: 0,
    demods:       [],
    activeDemodId:null,
    minDbm:       config.minDbm,
    maxDbm:       config.maxDbm,
    squelchDb:    -90,
    stepHz:       25_000,
  }

  // ── Overlay registry ───────────────────────────────────────────────────────
  const overlayRegistry = buildOverlayRegistry()
  let enabledOverlays   = new Set<string>(config.enabledOverlays)

  // ── Hover + dirty flags ────────────────────────────────────────────────────
  let hoverHz:     number | null = null
  // Waterfall is scrolled incrementally: new rows shift the existing pixels down.
  // A full rebuild from the ring buffer only happens when the view changes.
  let wfImg:       ImageData | null = null
  let wfPending    = 0
  let wfFull       = true
  let dataDirty    = false
  let overlayDirty = true
  let rafId:       number | null = null

  // ── DPR-aware resize ───────────────────────────────────────────────────────

  function resize() {
    const d = window.devicePixelRatio || 1
    resizeDprCanvas(specCanvas,  specCanvas.offsetWidth,  specCanvas.offsetHeight,  d)
    resizeDprCanvas(specOverlay, specCanvas.offsetWidth,  specCanvas.offsetHeight,  d)
    resizeDprCanvas(wfCanvas,    wfCanvas.offsetWidth,    wfCanvas.offsetHeight,    d)
    resizeDprCanvas(wfOverlay,   wfCanvas.offsetWidth,    wfCanvas.offsetHeight,    d)
    wfFull       = true
    dataDirty    = true
    overlayDirty = true
  }

  const resizeObs = new ResizeObserver(resize)
  resizeObs.observe(wfCanvas.parentElement!)
  resizeObs.observe(specCanvas.parentElement!)      // either half can be hidden (view mode), then come back
  resize()

  /** The canvas that is on screen: the waterfall, or the spectrum when only that is shown. */
  const shownCanvas = () => (wfCanvas.offsetWidth > 0 ? wfCanvas : specCanvas)

  // ── Coordinate helpers (physical pixels throughout) ────────────────────────

  const getDpr = () => window.devicePixelRatio || 1
  const physW  = (c: HTMLCanvasElement) => c.width
  const physH  = (c: HTMLCanvasElement) => c.height

  function viewFracToSpanFrac(vf: number): number {
    return zoomStart + vf * (zoomEnd - zoomStart)
  }

  function xToHz(cssX: number, cssWidth: number): number {
    const sf = viewFracToSpanFrac(cssX / cssWidth)
    return state.hwCenterHz + panShift - state.sampleRateHz / 2 + sf * state.sampleRateHz
  }

  function hzToPhysX(hz: number, pw: number): number {
    const spanStart = state.hwCenterHz + panShift - state.sampleRateHz / 2
    const sf        = (hz - spanStart) / state.sampleRateHz
    const vf        = (sf - zoomStart) / (zoomEnd - zoomStart)
    return vf * pw
  }

  function snapToStep(hz: number): number {
    const step = state.stepHz || 1
    return Math.round(hz / step) * step
  }

  function lerpDbm(arr: Float32Array, frac: number): number {
    const lo = Math.floor(frac)
    const hi = Math.min(lo + 1, arr.length - 1)
    return arr[lo] * (1 - (frac - lo)) + arr[hi] * (frac - lo)
  }

  function dbmToNorm(dbm: number): number {
    return Math.max(0, Math.min(1, (dbm - state.minDbm) / (state.maxDbm - state.minDbm)))
  }

  // ── Push line ──────────────────────────────────────────────────────────────

  function pushLine(dbmBins: number[] | Float32Array, seq: number, reset = false, loHz = NaN, hiHz = NaN): void {
    // The window the rows describe changed (remote receiver zoomed/panned).
    // History is kept; it is re-projected onto the new axis on the next rebuild.
    if (reset) { wfFull = true; lastSeq = -1 }
    // Detect dropped frames — log but continue; waterfall is a live display
    if (lastSeq !== -1 && seq !== lastSeq + 1) {
      const dropped = seq - lastSeq - 1
      if (dropped > 0) console.debug(`[waterfall] dropped ${dropped} frame(s) (seq ${lastSeq}→${seq})`)
    }
    lastSeq = seq

    const raw = new Float32Array(dbmBins.length)
    for (let i = 0; i < dbmBins.length; i++) raw[i] = (dbmBins as number[])[i]
    latestDbm     = raw
    latestLo      = loHz
    latestHi      = hiHz
    ringBuf[head] = raw
    ringLo[head]  = loHz
    ringHi[head]  = hiHz
    head          = (head + 1) % maxRows
    if (rowCount < maxRows) rowCount++
    wfPending++
    dataDirty    = true
  }

  // ── State / palette updates ────────────────────────────────────────────────

  function updateState(patch: Partial<WaterfallState>): void {
    if (panShift !== 0) {
      if (patch.sampleRateHz !== undefined && patch.sampleRateHz !== state.sampleRateHz) panShift = 0
      else if (patch.hwCenterHz !== undefined && patch.hwCenterHz !== state.hwCenterHz) {
        panShift -= patch.hwCenterHz - state.hwCenterHz          // the server delivered part of the move
        if (Math.abs(panShift) < state.sampleRateHz / 4096) panShift = 0
      }
      notifyShift()
    }
    if (patch.zoomStart !== undefined) { zoomStart = patch.zoomStart; delete (patch as Record<string, unknown>).zoomStart }
    if (patch.zoomEnd   !== undefined) { zoomEnd   = patch.zoomEnd;   delete (patch as Record<string, unknown>).zoomEnd   }
    state        = { ...state, ...patch }
    wfFull       = true
    dataDirty    = true
    overlayDirty = true
  }

  function updatePalette(name: PaletteName, minDbm: number, maxDbm: number): void {
    state.minDbm = minDbm
    state.maxDbm = maxDbm
    palette      = buildPalette(name)
    pal32        = toPal32(palette)
    wfFull       = true
    dataDirty    = true
  }

  let markers: WaterfallMarker[] = []
  function setMarkers(m: WaterfallMarker[]): void {
    markers = m
    overlayDirty = true
  }

  function setOverlays(names: string[]): void {
    enabledOverlays = new Set(names)
    overlayDirty    = true
  }

  // ── Zoom (scroll wheel) ────────────────────────────────────────────────────

  function onWheel(e: WheelEvent): void {
    e.preventDefault()
    const target    = e.currentTarget as HTMLCanvasElement
    const pivot     = e.offsetX / target.offsetWidth

    // Remote receivers zoom server-side for real resolution (not a client crop).
    if (callbacks.OnWheelZoom?.(e.deltaY < 0, xToHz(e.offsetX, target.offsetWidth), pivot)) return

    localZoom(e.deltaY < 0, pivot)
  }

  /** Crop the view on the client. Used when the receiver can't zoom any further. */
  function localZoom(zoomIn: boolean, pivot: number): void {
    const span      = zoomEnd - zoomStart
    const factor    = zoomIn ? 0.8 : 1.25
    const newSpan     = Math.min(1.0, Math.max(0.004, span * factor))
    const pivotFrac = zoomStart + pivot * span
    let newStart    = pivotFrac - pivot * newSpan
    let newEnd      = newStart + newSpan
    if (newStart < 0) { newEnd -= newStart; newStart = 0 }
    if (newEnd   > 1) { newStart -= (newEnd - 1); newEnd = 1 }
    zoomStart    = Math.max(0, newStart)
    zoomEnd      = Math.min(1, newEnd)
    callbacks.OnZoomChanged(zoomStart, zoomEnd)
    wfFull       = true
    dataDirty    = true
    overlayDirty = true
  }

  // ── Edge of the band ───────────────────────────────────────────────────────
  // Pushing against the end of the band lights a soft bar on that edge, which fades once you stop pushing.

  let edgeSide = 0, edgeT = 0
  const EDGE_FADE_MS = 700
  function hitEdge(side: -1 | 1): void { edgeSide = side; edgeT = performance.now(); overlayDirty = true }
  function edgeAlpha(): number { return edgeSide === 0 ? 0 : Math.max(0, 1 - (performance.now() - edgeT) / EDGE_FADE_MS) }
  function drawEdge(ctx: CanvasRenderingContext2D, pw: number, ph: number, d: number, a: number): void {
    if (a <= 0 || pw === 0) return
    const w = Math.round(28 * d), step = Math.max(1, Math.round(2 * d))
    ctx.save()
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--warn').trim() || '#ffb000'
    for (let i = 0; i < w; i += step) {
      ctx.globalAlpha = a * 0.6 * (1 - i / w) ** 2
      ctx.fillRect(edgeSide < 0 ? i : pw - i - step, 0, step, ph)
    }
    ctx.restore()
  }

  // ── Drag to pan ────────────────────────────────────────────────────────────

  let drag: { x0: number; lastX: number; moved: boolean } | null = null

  function onMouseDown(e: MouseEvent): void {
    if (e.button !== 0) return
    drag = { x0: e.clientX, lastX: e.clientX, moved: false }
    window.addEventListener('mousemove', onDragMove)
    window.addEventListener('mouseup',   onDragEnd)
  }

  function onDragMove(e: MouseEvent): void {
    if (!drag) return
    if (!drag.moved && Math.abs(e.clientX - drag.x0) < 4) return
    if (!drag.moved) {
      drag.moved = true
      for (const c of [specOverlay, wfOverlay]) c.style.cursor = 'grabbing'
    }
    const rect      = shownCanvas().getBoundingClientRect()
    const dx        = e.clientX - drag.lastX
    drag.lastX      = e.clientX
    if (dx === 0) return
    const viewSpan  = zoomEnd - zoomStart
    const deltaFrac = -dx / rect.width * viewSpan          // fraction of the full span

    // Dragging right moves the content right, i.e. the window center left.
    const asked = deltaFrac * state.sampleRateHz
    const moved = callbacks.OnPanHz?.(asked)
    if (moved !== undefined && moved !== false) {
      // Show only the move that really happened: past the band edge the picture stays put and the edge lights up,
      // rather than sliding past it and snapping back.
      if (Math.abs(moved) < Math.abs(asked) * 0.999) hitEdge(asked > 0 ? 1 : -1)
      if (moved !== 0) {
        panShift += moved                                     // show the move now, not after the round trip
        notifyShift()
        wfFull = true; dataDirty = true
      }
      overlayDirty = true
      return
    }

    let ns = zoomStart + deltaFrac, ne = zoomEnd + deltaFrac
    if (ns < 0) { ne -= ns; ns = 0; hitEdge(-1) }
    if (ne > 1) { ns -= ne - 1; ne = 1; hitEdge(1) }
    zoomStart = Math.max(0, ns); zoomEnd = Math.min(1, ne)
    callbacks.OnZoomChanged(zoomStart, zoomEnd)
    wfFull = true; dataDirty = true; overlayDirty = true
  }

  // After the drag, let any leftover optimistic shift expire if the server never matched it
  // (e.g. the window was clamped at a band edge).
  function settlePan(): void {
    if (panSettle) clearTimeout(panSettle)
    panSettle = setTimeout(() => {
      panSettle = null
      if (panShift !== 0) { panShift = 0; notifyShift(); wfFull = true; dataDirty = true; overlayDirty = true }
    }, 800)
  }

  function onDragEnd(): void {
    settlePan()
    window.removeEventListener('mousemove', onDragMove)
    window.removeEventListener('mouseup',   onDragEnd)
    for (const c of [specOverlay, wfOverlay]) c.style.cursor = 'crosshair'
    // 'click' fires right after mouseup — keep the flag until then.
    setTimeout(() => { drag = null }, 0)
  }

  // ── Touch: one finger pans, two fingers pinch-zoom, tap tunes ──────────────

  let pinch: { dist: number } | null = null
  const touchDist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)

  // A one-finger touch is decided by its first movement: mostly sideways pans the display,
  // anything else is the page scrolling and leaves the display alone for the rest of the touch.
  // A tap only tunes if the finger stayed put and lifted quickly.
  let touchIntent: 'pending' | 'pan' | 'scroll' = 'pending'
  let touchY0 = 0
  let touchT0 = 0
  let touchWander = false          // moved too far (any direction) or held too long to be a tap
  let touchLastEnd = 0             // when the last touch ended, to ignore the click that follows a non-tap
  let suppressClick = false

  function onTouchStart(e: TouchEvent): void {
    if (e.touches.length === 2) {
      drag = null
      pinch = { dist: touchDist(e.touches) }
      touchIntent = 'pan'          // a pinch is deliberate
      suppressClick = true
    } else if (e.touches.length === 1) {
      const x = e.touches[0].clientX
      drag = { x0: x, lastX: x, moved: false }
      touchIntent = 'pending'
      touchY0 = e.touches[0].clientY
      touchT0 = performance.now()
      touchWander = false
      suppressClick = false
    }
  }

  function onTouchMove(e: TouchEvent): void {
    if (config.tapOnly) {                        // never pans: just note whether this could still be a tap
      if (e.touches.length !== 1) { suppressClick = true; return }
      if (Math.abs(e.touches[0].clientX - (drag?.x0 ?? 0)) > 10 || Math.abs(e.touches[0].clientY - touchY0) > 10) touchWander = true
      return
    }
    if (e.touches.length === 2 && pinch) {
      e.preventDefault()
      const d = touchDist(e.touches)
      const ratio = d / pinch.dist
      if (ratio > 1.35 || ratio < 1 / 1.35) {
        const rect = shownCanvas().getBoundingClientRect()
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left
        if (!callbacks.OnWheelZoom?.(ratio > 1, xToHz(midX, rect.width), midX / rect.width))
          localZoom(ratio > 1, midX / rect.width)
        pinch.dist = d
      }
      return
    }
    if (e.touches.length === 1 && drag) {
      const x  = e.touches[0].clientX
      const ax = Math.abs(x - drag.x0)
      const ay = Math.abs(e.touches[0].clientY - touchY0)
      if (ax > 10 || ay > 10) touchWander = true
      if (touchIntent === 'scroll') return                  // the page is scrolling: hands off
      if (touchIntent === 'pending') {
        if (ay > 10 && ay > ax * 0.6) { touchIntent = 'scroll'; suppressClick = true; return }
        if (ax < 16 || ax < ay * 2) return                  // not clearly sideways yet
        touchIntent = 'pan'
      }
      suppressClick = true
      e.preventDefault()                                    // also stops the synthetic click
      onDragMove({ clientX: x } as MouseEvent)
    }
  }

  function onTouchEnd(e: TouchEvent): void {
    if (e.touches.length < 2) pinch = null
    if (e.touches.length === 0) {
      if (touchWander || performance.now() - touchT0 > 600) suppressClick = true
      touchLastEnd = performance.now()
      if (touchIntent === 'pan') settlePan()
      touchIntent = 'pending'
      setTimeout(() => { drag = null }, 0)
    }
  }

  // ── Mouse interaction ──────────────────────────────────────────────────────

  function onMouseMove(e: MouseEvent): void {
    const shown  = shownCanvas()
    const rect   = shown.getBoundingClientRect()
    const cssX   = e.clientX - rect.left
    hoverHz      = snapToStep(xToHz(cssX, rect.width))
    const physX  = hzToPhysX(hoverHz, physW(shown))
    const pct    = physX / physW(shown) * 100
    callbacks.OnHoverHz(hoverHz, pct)
    overlayDirty = true
  }

  function onMouseLeave(): void {
    hoverHz      = null
    callbacks.OnHoverHz(0, -1)
    overlayDirty = true
  }

  function onClick(e: MouseEvent): void {
    if (drag?.moved) return                      // that was a pan, not a tune
    // The click that follows a touch that scrolled, wandered, pinched or was held is not a tap.
    if (suppressClick && performance.now() - touchLastEnd < 700) { suppressClick = false; return }
    const rect     = shownCanvas().getBoundingClientRect()
    const cssX      = e.clientX - rect.left
    const clickedHz = snapToStep(xToHz(cssX, rect.width))
    callbacks.OnWaterfallClick(clickedHz)
  }

  // ── Render loop ────────────────────────────────────────────────────────────

  // requestAnimationFrame is the normal driver. Some hosts (an embedded/occluded/background view,
  // power-saving) cut rAF to ~1–3 Hz while timers keep running, which made the spectrum crawl while
  // batched waterfall rows still looked fine. A watchdog timer renders whenever rAF has stalled.
  // The watchdog only ticks fast once it has seen rAF stall; otherwise it checks a few times a second,
  // so an idle waterfall does not wake the page 60 times a second.
  //
  // Drawing stops entirely while the waterfall can't be seen (module folded, scrolled away, tab hidden).
  // Rows keep arriving into the ring buffer meanwhile, and the whole picture is rebuilt when it returns.
  let timerId: ReturnType<typeof setTimeout> | null = null
  let disposed = false
  let visible = true
  let lastRafT = performance.now()
  function watchdog(): void {
    timerId = null
    if (disposed || !visible) return
    const stalled = performance.now() - lastRafT > 60
    if (stalled && performance.now() - lastFrameT > 24) draw()
    timerId = setTimeout(watchdog, stalled ? 16 : 250)
  }
  function renderFrame(): void {
    rafId = null
    if (disposed || !visible) return
    rafId = requestAnimationFrame(renderFrame)
    lastRafT = performance.now()
    draw()
  }
  function startLoops(): void {
    lastRafT = performance.now()
    if (rafId === null) rafId = requestAnimationFrame(renderFrame)
    if (timerId === null) timerId = setTimeout(watchdog, 250)
  }
  const stopWatching = watchVisible([specCanvas, wfCanvas], v => {
    if (disposed || v === visible) return
    visible = v
    if (v) { wfFull = true; dataDirty = true; overlayDirty = true; lastFrameT = performance.now(); startLoops() }
    else {
      if (rafId !== null) cancelAnimationFrame(rafId)
      if (timerId !== null) clearTimeout(timerId)
      rafId = null; timerId = null
    }
  })

  function draw(): void {
    const now = performance.now()
    if (now - lastFrameT < 8) return                // rAF and the watchdog never double-draw
    const dt  = Math.min(0.25, (now - lastFrameT) / 1000)
    lastFrameT = now
    // The spectrum eases toward each new row every frame, so it moves at display rate
    // even though rows only arrive ~10–20×/s.
    const animating = stepSpectrum(dt)
    const rowWork = dataDirty
    dataDirty = false
    if (rowWork || animating) renderSpectrum()
    if (rowWork) renderWaterfall()
    if (edgeSide !== 0 && edgeAlpha() > 0) overlayDirty = true        // keep redrawing while the edge glow fades
    else if (edgeSide !== 0) { edgeSide = 0; overlayDirty = true }
    if (overlayDirty) {
      overlayDirty = false
      renderOverlays()
    }
  }

  // ── Spectrum ───────────────────────────────────────────────────────────────

  // Displayed (eased) spectrum and the peak-hold trace, in source bins.
  let dispBins: Float32Array | null = null
  let peakBins: Float32Array | null = null
  let dispLo = NaN, dispHi = NaN
  let lastFrameT = performance.now()
  let specStyle: SpectrumStyle = 'line'
  let peakHold = false
  let colBuf = new Float32Array(0)

  /** Ease the displayed bins toward the newest row. Returns true while anything is still moving. */
  function stepSpectrum(dt: number): boolean {
    if (!latestDbm) return false
    const n = latestDbm.length
    if (!dispBins || dispBins.length !== n || !Object.is(dispLo, latestLo) || !Object.is(dispHi, latestHi)) {
      dispBins = Float32Array.from(latestDbm); peakBins = Float32Array.from(latestDbm)
      dispLo = latestLo; dispHi = latestHi
      return true
    }
    // Faster on the way up so signals still snap in; slower fall keeps it from flickering.
    const up = 1 - Math.exp(-dt / 0.035), down = 1 - Math.exp(-dt / 0.09)
    const decay = 8 * dt                                       // peak hold falls 8 dB/s
    let moving = false
    const pk = peakBins!
    for (let i = 0; i < n; i++) {
      const diff = latestDbm[i] - dispBins[i]
      if (diff > 0.05 || diff < -0.05) { dispBins[i] += diff * (diff > 0 ? up : down); moving = true }
      else dispBins[i] = latestDbm[i]
      if (dispBins[i] >= pk[i]) pk[i] = dispBins[i]
      else if (peakHold) { pk[i] = Math.max(dispBins[i], pk[i] - decay); if (pk[i] > dispBins[i]) moving = true }
      else pk[i] = dispBins[i]
    }
    return moving
  }

  /** Project source bins onto one value per physical pixel column (into colBuf). */
  function project(bins: Float32Array, pw: number): Float32Array {
    if (colBuf.length !== pw) colBuf = new Float32Array(pw)
    const binsIn  = bins.length
    const hasSpan = latestHi > latestLo
    const spanLo  = state.hwCenterHz + panShift - state.sampleRateHz / 2
    const last = binsIn - 1
    const fracAt = (xf: number) => {
      const sf = viewFracToSpanFrac(xf / pw)
      return hasSpan ? (spanLo + sf * state.sampleRateHz - latestLo) / (latestHi - latestLo) : sf
    }
    let p0 = fracAt(0) * binsIn
    for (let x = 0; x < pw; x++) {
      const p1 = fracAt(x + 1) * binsIn
      if (hasSpan && (p0 < 0 || p1 > binsIn) && (p1 < 0 || p0 > binsIn)) { colBuf[x] = state.minDbm; p0 = p1; continue }
      // Each column covers [p0, p1) in bins. Point-sampling it drops bins when there are more bins
      // than pixels, and which ones it drops changes as the view moves (shimmer). Take the max of
      // every bin the column covers instead.
      if (p1 - p0 > 1) {
        const a = Math.max(0, Math.floor(p0)), b = Math.min(last, Math.ceil(p1) - 1)
        let m = -Infinity
        for (let i = a; i <= b; i++) if (bins[i] > m) m = bins[i]
        colBuf[x] = m
      } else {
        colBuf[x] = lerpDbm(bins, Math.max(0, Math.min((p0 + p1) / 2, last)))
      }
      p0 = p1
    }
    return colBuf
  }

  /** Source-bin position under physical column x. */
  function xToBin(x: number, pw: number, binsIn: number): number {
    const hasSpan = latestHi > latestLo
    const spanLo  = state.hwCenterHz + panShift - state.sampleRateHz / 2
    const sf = viewFracToSpanFrac(x / pw)
    return (hasSpan ? (spanLo + sf * state.sampleRateHz - latestLo) / (latestHi - latestLo) : sf) * binsIn
  }

  /** x (physical px) of a position in source bins; inverse of the column mapping above. */
  function binToX(pos: number, pw: number, binsIn: number): number {
    const frac    = pos / binsIn
    const hasSpan = latestHi > latestLo
    const spanLo  = state.hwCenterHz + panShift - state.sampleRateHz / 2
    const sf = hasSpan ? (frac * (latestHi - latestLo) + latestLo - spanLo) / state.sampleRateHz : frac
    return ((sf - zoomStart) / (zoomEnd - zoomStart)) * pw
  }

  function renderSpectrum(): void {
    if (!latestDbm || !dispBins) return

    const pw = physW(specCanvas)
    const ph = physH(specCanvas)
    const d  = getDpr()

    spec.clearRect(0, 0, pw, ph)

    const dbmPerPx = project(dispBins, pw)

    // Palette-colored vertical gradient: color follows signal level (y).
    const fillStrength = specStyle === 'line' ? 0.22 : 1
    const grad = spec.createLinearGradient(0, 0, 0, ph)
    const STOPS = 8
    for (let k = 0; k <= STOPS; k++) {
      const norm = 1 - k / STOPS
      const pi   = Math.floor(norm * 255) * 4
      let r = palette[pi], g = palette[pi + 1], b = palette[pi + 2]
      let a = (0.06 + 0.74 * norm) * fillStrength
      if (specStyle === 'filled') {                            // dark palette ends would vanish: lift toward the trace color
        r = r * 0.6; g = g * 0.6 + 70; b = b * 0.6 + 100
        a = 0.28 + 0.5 * norm
      } else if (specStyle === 'bars') a = 1
      grad.addColorStop(k / STOPS, `rgba(${r | 0},${g | 0},${b | 0},${a.toFixed(3)})`)
    }

    if (specStyle === 'bars') {
      // Bars are glued to groups of source bins (not to screen columns), so panning slides whole
      // bars along instead of re-bucketing the data under fixed columns.
      const binsIn = dispBins.length
      const pxPerBin = Math.abs(binToX(1, pw, binsIn) - binToX(0, pw, binsIn))
      // Each bar is pitch wide with a 1px gap; a wider pitch means less of the row is gap, so the color reads stronger.
      const G = Math.max(1, Math.round(Math.max(3, 2.5 * d) / Math.max(pxPerBin, 1e-6)))
      const gap = Math.max(1, Math.round(d))
      // Groups that touch the view.
      const posA = xToBin(0, pw, binsIn), posB = xToBin(pw, pw, binsIn)
      const gFirst = Math.max(0, Math.floor(Math.min(posA, posB) / G))
      const gLast  = Math.min(Math.floor((binsIn - 1) / G), Math.floor(Math.max(posA, posB) / G))
      spec.beginPath()
      for (let g = gFirst; g <= gLast; g++) {
        const b0 = g * G, b1 = Math.min(binsIn, b0 + G)
        let m = -Infinity
        for (let i = b0; i < b1; i++) if (dispBins[i] > m) m = dispBins[i]
        const xa = Math.round(binToX(b0, pw, binsIn)), xb = Math.round(binToX(b1, pw, binsIn))
        const x0 = Math.min(xa, xb), w = Math.max(1, Math.abs(xb - xa) - gap)
        if (x0 + w < 0 || x0 > pw) continue
        const y = ph - dbmToNorm(m) * ph
        spec.rect(x0, y, w, ph - y)
      }
      spec.fillStyle = grad
      spec.fill()
    } else {
      spec.beginPath()
      spec.moveTo(0, ph)
      for (let x = 0; x < pw; x++) spec.lineTo(x, ph - dbmToNorm(dbmPerPx[x]) * ph)
      spec.lineTo(pw - 1, ph)
      spec.closePath()
      spec.fillStyle = grad
      spec.fill()
    }

    // Peak hold (drawn under the live trace)
    if (peakHold && peakBins) {
      const pkPx = project(peakBins, pw)
      spec.beginPath()
      for (let x = 0; x < pw; x++) {
        const y = ph - dbmToNorm(pkPx[x]) * ph - 1
        if (x === 0) spec.moveTo(x, y); else spec.lineTo(x, y)
      }
      spec.strokeStyle = 'rgba(255, 190, 80, 0.7)'
      spec.lineWidth   = Math.max(1, d)
      spec.stroke()
    }
    if (specStyle === 'bars') return

    // Catmull-Rom smoothed outline (recomputes colBuf only if peak hold overwrote it)
    const live = peakHold ? project(dispBins, pw) : dbmPerPx
    const step = Math.max(1, Math.round(d)) * 2
    const pts: Point[] = []
    for (let x = 0; x < pw; x += step) {
      let m = live[x]
      for (let k = x + 1; k < Math.min(pw, x + step); k++) if (live[k] > m) m = live[k]   // don't skip peaks between points
      pts.push([x, ph - dbmToNorm(m) * ph - 1])
    }
    // Glow = a wider translucent stroke under the line. (shadowBlur on a long path is very expensive.)
    const outline = new Path2D()
    drawCatmullRom(outline as unknown as CanvasRenderingContext2D, pts)
    spec.save()
    spec.lineJoin = 'round'
    if (specStyle === 'line') {
      spec.strokeStyle = 'rgba(0, 180, 255, 0.22)'
      spec.lineWidth   = 4.5 * d
      spec.stroke(outline)
    }
    spec.strokeStyle = 'rgba(0, 210, 255, 0.95)'
    spec.lineWidth   = (specStyle === 'line' ? 1.5 : 1.1) * d
    spec.stroke(outline)
    spec.restore()
  }

  let staleRows: StaleRows = 'dim'
  function setStaleRows(mode: StaleRows): void {
    if (mode === staleRows) return
    staleRows = mode
    wfFull = true; dataDirty = true
  }

  function setSpectrumStyle(style: SpectrumStyle, peak: boolean): void {
    specStyle = style
    if (peak !== peakHold && peakBins && dispBins) peakBins.set(dispBins)
    peakHold  = peak
    dataDirty = true
  }

  // ── Waterfall ──────────────────────────────────────────────────────────────

  // One history row = one CSS pixel (physical px at the current DPR), like a
  // hardware waterfall. Previously rows were stretched to fill the panel, so a
  // few early rows looked like huge blocks.
  // Half a CSS pixel per row on high-density screens (1 device pixel on most phones) keeps rows from looking like blocks.
  const rowPx = () => Math.max(1, Math.round(getDpr() / 2))

  // Column → source-bin mapping. Rows captured at the same window share it, so it is built once
  // per rebuild instead of per pixel per row.
  let mapPw = -1, mapBins = -1, mapLo = NaN, mapHi = NaN, mapSpanLo = NaN, mapSpan = NaN, mapZs = NaN, mapZe = NaN
  let mapI0 = new Int32Array(0), mapF = new Float32Array(0), mapI1 = new Int32Array(0)

  function columnMap(pw: number, bins: number, rowLo: number, rowHi: number): void {
    const spanLo = state.hwCenterHz + panShift - state.sampleRateHz / 2
    if (pw === mapPw && bins === mapBins && rowLo === mapLo && rowHi === mapHi && spanLo === mapSpanLo &&
        state.sampleRateHz === mapSpan && zoomStart === mapZs && zoomEnd === mapZe) return
    if (mapI0.length !== pw) { mapI0 = new Int32Array(pw); mapF = new Float32Array(pw); mapI1 = new Int32Array(pw) }
    const hasSpan = rowHi > rowLo
    const fracAt = (xf: number) => {
      const sf = viewFracToSpanFrac(xf / pw)
      return hasSpan ? (spanLo + sf * state.sampleRateHz - rowLo) / (rowHi - rowLo) : sf
    }
    let q0 = fracAt(0) * bins
    for (let x = 0; x < pw; x++) {
      const q1 = fracAt(x + 1) * bins
      const mid = (q0 + q1) / 2
      if (hasSpan && (mid < 0 || mid > bins)) { mapI0[x] = -1; q0 = q1; continue }   // this row never saw that frequency
      const pos = Math.max(0, Math.min(mid, bins - 1))
      const i0 = Math.floor(pos)
      mapI0[x] = i0
      mapF[x] = pos - i0
      // More than one bin under this pixel: remember the span so paintRow can take the max (no aliasing).
      const lo = Math.max(0, Math.floor(Math.min(q0, q1))), hi = Math.min(bins - 1, Math.ceil(Math.max(q0, q1)) - 1)
      mapI1[x] = hi > lo ? hi : -1
      if (hi > lo) mapI0[x] = lo
      q0 = q1
    }
    mapPw = pw; mapBins = bins; mapLo = rowLo; mapHi = rowHi; mapSpanLo = spanLo
    mapSpan = state.sampleRateHz; mapZs = zoomStart; mapZe = zoomEnd
  }

  /** Paint one history row into `px` (32-bit pixels, pw wide) at line y0, repeated down to y1. */
  function paintRow(px: Uint32Array, pw: number, y0: number, y1: number, rowDbm: Float32Array, rowLo: number, rowHi: number): void {
    const bins = rowDbm.length
    // Wider window than the live rows = lower resolution; only possible after the remote receiver zoomed in.
    const stale = staleRows !== 'keep' && rowHi - rowLo > (latestHi - latestLo) * 1.02
    if (stale && staleRows === 'clear') { px.fill(0, y0 * pw, y1 * pw); return }
    columnMap(pw, bins, rowLo, rowHi)
    const base = y0 * pw
    const min  = state.minDbm
    const inv  = (stale ? 140 : 255) / (state.maxDbm - state.minDbm)
    const last = bins - 1
    for (let x = 0; x < pw; x++) {
      const i = mapI0[x]
      if (i < 0) { px[base + x] = 0; continue }
      const j = mapI1[x]
      let v: number
      if (j >= 0) { v = rowDbm[i]; for (let k = i + 1; k <= j; k++) if (rowDbm[k] > v) v = rowDbm[k] }
      else { const a = rowDbm[i], b = rowDbm[i < last ? i + 1 : last]; v = a + (b - a) * mapF[x] }
      const t = (v - min) * inv
      px[base + x] = pal32[t <= 0 ? 0 : t >= 255 ? 255 : t | 0]
    }
    for (let y = y0 + 1; y < y1; y++) px.copyWithin(y * pw, base, base + pw)
  }

  let rowsImg: ImageData | null = null          // scratch for new rows only
  let lastPw = 0, lastPh = 0

  function renderWaterfall(): void {
    const pw = physW(wfCanvas)
    const ph = physH(wfCanvas)
    if (pw === 0 || ph === 0) return

    const rowH    = rowPx()
    const visible = Math.ceil(ph / rowH)
    if (pw !== lastPw || ph !== lastPh) { lastPw = pw; lastPh = ph; wfFull = true }

    if (wfFull) {
      // Whole picture from the ring buffer (view changed): one pass, one upload.
      if (!wfImg || wfImg.width !== pw || wfImg.height !== ph) wfImg = wf.createImageData(pw, ph)
      const px = new Uint32Array(wfImg.data.buffer)
      px.fill(0)
      const n = Math.min(rowCount, visible)
      for (let row = 0; row < n; row++) {
        const ri = ((head - 1 - row) + maxRows) % maxRows
        const rowDbm = ringBuf[ri]
        if (rowDbm) paintRow(px, pw, row * rowH, Math.min(ph, (row + 1) * rowH), rowDbm, ringLo[ri], ringHi[ri])
      }
      wf.putImageData(wfImg, 0, 0)
    } else if (wfPending > 0) {
      // Steady state: scroll what is already on the canvas (a GPU copy) and upload only the new rows.
      const n     = Math.min(wfPending, visible, rowCount)
      const shift = Math.min(ph, n * rowH)
      if (shift >= ph) wf.clearRect(0, 0, pw, ph)
      else wf.drawImage(wfCanvas, 0, 0, pw, ph - shift, 0, shift, pw, ph - shift)
      if (!rowsImg || rowsImg.width !== pw || rowsImg.height < shift) rowsImg = wf.createImageData(pw, Math.max(shift, rowH * 8))
      const px = new Uint32Array(rowsImg.data.buffer)
      for (let row = 0; row < n; row++) {
        const ri = ((head - 1 - row) + maxRows) % maxRows
        const rowDbm = ringBuf[ri]
        if (rowDbm) paintRow(px, pw, row * rowH, Math.min(shift, (row + 1) * rowH), rowDbm, ringLo[ri], ringHi[ri])
        else px.fill(0, row * rowH * pw, Math.min(shift, (row + 1) * rowH) * pw)
      }
      wf.putImageData(rowsImg, 0, 0, 0, 0, pw, shift)
    } else {
      return
    }

    wfFull    = false
    wfPending = 0
  }

  // ── Overlays ───────────────────────────────────────────────────────────────

  function renderOverlays(): void {
    const d   = getDpr()
    const spw = physW(specOverlay), sph = physH(specOverlay)
    const wpw = physW(wfOverlay),   wph = physH(wfOverlay)

    specOvl.clearRect(0, 0, spw, sph)
    wfOvl.clearRect(0, 0, wpw, wph)

    // Always-on: demod cursors + hover cursor
    drawDemodOverlay(specOvl, spw, sph, d)
    drawDemodOverlay(wfOvl,   wpw, wph, d)

    const ea = edgeAlpha()
    drawEdge(specOvl, spw, sph, d, ea)
    drawEdge(wfOvl,   wpw, wph, d, ea)
    drawMarkers(specOvl, spw, sph, d)
    drawNotch(specOvl, spw, sph, d)
    drawNotch(wfOvl,   wpw, wph, d)

    for (const name of enabledOverlays) {
      const ovl = overlayRegistry[name]
      if (!ovl) continue
      ovl.drawSpec?.(specOvl, spw, sph, state, d)
      ovl.drawWf?.(wfOvl,    wpw, wph, state, d)
    }
  }

  // The manual notch: a dashed marker so you can see where audio is being cut out.
  let notchHz: number | null = null
  function setNotch(hz: number | null): void { notchHz = hz; overlayDirty = true }
  function drawNotch(ctx: CanvasRenderingContext2D, pw: number, ph: number, d: number): void {
    if (notchHz === null || pw === 0) return
    const x = hzToPhysX(notchHz, pw)
    if (x < 0 || x > pw) return
    ctx.save()
    ctx.strokeStyle = 'rgba(255,90,90,0.9)'
    ctx.lineWidth = d
    ctx.setLineDash([4 * d, 3 * d])
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, ph); ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = 'rgba(255,90,90,0.95)'
    ctx.font = `${scaledPx(9) * d}px "Cascadia Mono", Consolas, monospace`
    ctx.textBaseline = 'bottom'
    ctx.fillText('N', Math.min(x + 3 * d, pw - 10 * d), ph - 2 * d)
    ctx.restore()
  }

  // Labels for decoded signals (FT8): a tick at the frequency and a callsign/label on a staggered lane.
  function drawMarkers(ctx: CanvasRenderingContext2D, pw: number, ph: number, d: number): void {
    if (markers.length === 0) return
    ctx.save()
    ctx.font = `${scaledPx(9) * d}px "Cascadia Mono", Consolas, monospace`
    ctx.textBaseline = 'top'
    const laneEnd: number[] = [-1e9, -1e9, -1e9, -1e9]
    for (const m of markers) {
      const x = hzToPhysX(m.hz, pw)
      if (x < 0 || x > pw) continue
      if (m.tick) {
        ctx.globalAlpha = m.fresh ? 1 : 0.45
        ctx.fillStyle = `rgb(${m.color ?? '120,200,255'})`
        ctx.fillRect(x - d, 0, 2 * d, 7 * d)
        continue
      }
      const w = ctx.measureText(m.label).width
      let lane = laneEnd.findIndex(end => x - 2 * d > end)
      if (lane < 0) lane = laneEnd.indexOf(Math.min(...laneEnd))
      laneEnd[lane] = x + w + 4 * d
      const y = 2 * d + lane * 11 * d
      const color = m.color ?? (m.cq ? '95,211,138' : '255,211,77')
      ctx.globalAlpha = m.fresh ? 1 : 0.45
      ctx.strokeStyle = `rgba(${color},0.8)`
      ctx.lineWidth = d
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, ph); ctx.stroke()
      ctx.fillStyle = `rgb(${color})`
      ctx.fillText(m.label, Math.min(x + 2 * d, pw - w - 2 * d), y)
    }
    ctx.restore()
  }

  // Draws a cursor + filter band for every active demodulator.
  // The active demod gets a brighter cursor and a more opaque filter band.
  function drawDemodOverlay(ctx: CanvasRenderingContext2D, pw: number, ph: number, d: number): void {
    ctx.save()

    for (const demod of state.demods) {
      const isActive  = demod.id === state.activeDemodId
      const demodX    = hzToPhysX(demod.frequencyHz, pw)
      const filterLoX = hzToPhysX(demod.frequencyHz + demod.filterLowHz,  pw)
      const filterHiX = hzToPhysX(demod.frequencyHz + demod.filterHighHz, pw)

      // Filter band fill
      ctx.fillStyle = isActive
        ? 'rgba(0, 180, 255, 0.13)'
        : 'rgba(0, 180, 255, 0.06)'
      ctx.fillRect(filterLoX, 0, filterHiX - filterLoX, ph)

      // Filter band edges
      ctx.strokeStyle = isActive
        ? 'rgba(0, 180, 255, 0.45)'
        : 'rgba(0, 180, 255, 0.20)'
      ctx.lineWidth = 1 * d
      vline(ctx, filterLoX, ph)
      vline(ctx, filterHiX, ph)

      // Demod frequency cursor
      ctx.strokeStyle = isActive
        ? 'rgba(255, 220, 0, 0.95)'
        : 'rgba(255, 200, 60, 0.45)'
      ctx.lineWidth   = isActive ? 1.5 * d : 1 * d
      ctx.shadowColor = isActive ? 'rgba(255,200,0,0.4)' : 'none'
      ctx.shadowBlur  = isActive ? 3 * d : 0
      vline(ctx, demodX, ph)
      ctx.shadowBlur = 0
    }

    // Hover cursor — always on top, independent of any demod
    if (hoverHz !== null) {
      const hx = hzToPhysX(hoverHz, pw)
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'
      ctx.lineWidth   = 1 * d
      ctx.setLineDash([4 * d, 4 * d])
      vline(ctx, hx, ph)
      ctx.setLineDash([])
    }

    ctx.restore()
  }

  // ── Overlay registry ───────────────────────────────────────────────────────

  function buildOverlayRegistry(): Record<string, OverlayEntry> {
    return {

      dbmScale: {
        drawSpec(ctx, pw, ph, st, d) {
          const range    = st.maxDbm - st.minDbm
          const interval = range <= 40 ? 5 : range <= 80 ? 10 : 20
          const first    = Math.ceil(st.minDbm / interval) * interval

          ctx.save()
          ctx.font         = `${scaledPx(10) * d}px "Cascadia Mono", Consolas, monospace`
          ctx.textAlign    = 'left'
          ctx.textBaseline = 'middle'

          for (let dbm = first; dbm <= st.maxDbm; dbm += interval) {
            const norm = (dbm - st.minDbm) / (st.maxDbm - st.minDbm)
            const y    = ph - norm * ph

            ctx.strokeStyle = 'rgba(255,255,255,0.08)'
            ctx.lineWidth   = 1 * d
            ctx.beginPath()
            ctx.moveTo(0, y)
            ctx.lineTo(pw, y)
            ctx.stroke()

            ctx.fillStyle = 'rgba(255,255,255,0.45)'
            ctx.fillText(`${dbm}`, 4 * d, y)
          }
          ctx.restore()
        },
        drawWf: null,
      },

      squelchThreshold: {
        drawSpec(ctx, pw, ph, st, d) {
          const norm = (st.squelchDb - st.minDbm) / (st.maxDbm - st.minDbm)
          const y    = ph - norm * ph

          ctx.save()
          ctx.strokeStyle = 'rgba(255, 80, 80, 0.75)'
          ctx.lineWidth   = 1 * d
          ctx.shadowColor = 'rgba(255,60,60,0.4)'
          ctx.shadowBlur  = 3 * d
          ctx.setLineDash([6 * d, 3 * d])
          ctx.beginPath()
          ctx.moveTo(0, y)
          ctx.lineTo(pw, y)
          ctx.stroke()

          ctx.setLineDash([])
          ctx.shadowBlur   = 0
          ctx.font         = `${scaledPx(10) * d}px "Cascadia Mono", Consolas, monospace`
          ctx.textAlign    = 'right'
          ctx.textBaseline = 'bottom'
          ctx.fillStyle    = 'rgba(255,100,100,0.85)'
          ctx.fillText(`SQ ${st.squelchDb.toFixed(0)}`, pw - 4 * d, y - 2 * d)
          ctx.restore()
        },
        drawWf: null,
      },

    }
  }

  // ── Event wiring ───────────────────────────────────────────────────────────

  for (const canvas of [specOverlay, wfOverlay]) {
    if (!config.tapOnly) {
      canvas.addEventListener('wheel',      onWheel,      { passive: false })
      canvas.addEventListener('mousedown',  onMouseDown)
    }
    canvas.addEventListener('mousemove',  onMouseMove)
    canvas.addEventListener('mouseleave', onMouseLeave)
    canvas.addEventListener('click',      onClick)
    canvas.addEventListener('touchstart', onTouchStart, { passive: true })
    canvas.addEventListener('touchmove',  onTouchMove,  { passive: false })
    canvas.addEventListener('touchend',   onTouchEnd)
    canvas.addEventListener('touchcancel', onTouchEnd)
    canvas.style.touchAction = config.tapOnly ? 'auto' : 'pan-y'   // page scrolls vertically; we own horizontal unless tap-only
    canvas.style.cursor = 'crosshair'
  }

  // ── Register instance + start loop ─────────────────────────────────────────

  _instances.set(specId, {
    pushLine,
    updateState,
    updatePalette,
    setOverlays,
    setMarkers,
    setNotch,
    setSpectrumStyle,
    setStaleRows,
    dispose() {
      disposed = true
      if (rafId !== null) cancelAnimationFrame(rafId)
      if (timerId !== null) clearTimeout(timerId)
      resizeObs.disconnect()
      stopWatching()
      specOverlay.remove()
      wfOverlay.remove()
      for (const canvas of [specOverlay, wfOverlay]) {
        canvas.removeEventListener('wheel',      onWheel)
        canvas.removeEventListener('mousemove',  onMouseMove)
        canvas.removeEventListener('mouseleave', onMouseLeave)
        canvas.removeEventListener('mousedown',  onMouseDown)
        canvas.removeEventListener('click',      onClick)
      }
      window.removeEventListener('mousemove', onDragMove)
      window.removeEventListener('mouseup',   onDragEnd)
      _instances.delete(specId)
    },
  })

  startLoops()
}

// ── Public API ────────────────────────────────────────────────────────────────

export function pushLine(specId: string, dbmBins: number[] | Float32Array, seq: number, reset = false, loHz = NaN, hiHz = NaN): void {
  _instances.get(specId)?.pushLine(dbmBins, seq, reset, loHz, hiHz)
}

export function setMarkers(specId: string, markers: WaterfallMarker[]): void {
  _instances.get(specId)?.setMarkers(markers)
}

export function setNotch(specId: string, hz: number | null): void {
  _instances.get(specId)?.setNotch(hz)
}

export function updateState(specId: string, patch: Partial<WaterfallState>): void {
  _instances.get(specId)?.updateState(patch)
}

export function updatePalette(specId: string, name: PaletteName, minDbm: number, maxDbm: number): void {
  _instances.get(specId)?.updatePalette(name, minDbm, maxDbm)
}

export function setSpectrumStyle(specId: string, style: SpectrumStyle, peakHold: boolean): void {
  _instances.get(specId)?.setSpectrumStyle(style, peakHold)
}

export function setStaleRows(specId: string, mode: StaleRows): void {
  _instances.get(specId)?.setStaleRows(mode)
}

export function setOverlays(specId: string, names: string[]): void {
  _instances.get(specId)?.setOverlays(names)
}

export function dispose(specId: string): void {
  _instances.get(specId)?.dispose()
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function createOverlayCanvas(beneath: HTMLCanvasElement): HTMLCanvasElement {
  const ovl = document.createElement('canvas')
  ovl.style.cssText = [
    'position:absolute', 'top:0', 'left:0',
    'width:100%', 'height:100%',
    'pointer-events:auto',
  ].join(';')
  const parent = beneath.parentElement!
  parent.style.position = 'relative'
  parent.appendChild(ovl)
  return ovl
}

function resizeDprCanvas(canvas: HTMLCanvasElement, cssW: number, cssH: number, dpr: number): void {
  // Off screen (another tab, or a hidden half) measures as nothing. Keep what was drawn: a canvas shrunk to nothing
  // also loses the height it takes from its box, and would stay that way.
  if (cssW === 0 || cssH === 0) return
  const pw = Math.round(cssW * dpr)
  const ph = Math.round(cssH * dpr)
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width  = pw
    canvas.height = ph
  }
}

function vline(ctx: CanvasRenderingContext2D, x: number, h: number): void {
  ctx.beginPath()
  ctx.moveTo(x, 0)
  ctx.lineTo(x, h)
  ctx.stroke()
}

function drawCatmullRom(ctx: CanvasRenderingContext2D, pts: Point[], tension = 0.5): void {
  if (pts.length < 2) return
  ctx.moveTo(pts[0][0], pts[0][1])
  for (let i = 0; i < pts.length - 1; i++) {
    const p0   = pts[Math.max(i - 1, 0)]
    const p1   = pts[i]
    const p2   = pts[i + 1]
    const p3   = pts[Math.min(i + 2, pts.length - 1)]
    const cp1x = p1[0] + (p2[0] - p0[0]) * tension / 3
    const cp1y = p1[1] + (p2[1] - p0[1]) * tension / 3
    const cp2x = p2[0] - (p3[0] - p1[0]) * tension / 3
    const cp2y = p2[1] - (p3[1] - p1[1]) * tension / 3
    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2[0], p2[1])
  }
}

// ── Palette ───────────────────────────────────────────────────────────────────

type PaletteStop = [number, [number, number, number]]

function buildPalette(name: PaletteName): Uint8Array {
  const stops = PALETTES[name] ?? PALETTES.sdrclassic
  const out   = new Uint8Array(256 * 4)
  for (let i = 0; i < 256; i++) {
    const t  = i / 255
    let lo   = 0
    for (let s = 0; s < stops.length - 1; s++)
      if (t >= stops[s][0]) lo = s
    const [p0, c0] = stops[lo]
    const [p1, c1] = stops[Math.min(lo + 1, stops.length - 1)]
    const f        = p1 > p0 ? (t - p0) / (p1 - p0) : 0
    out[i * 4]     = Math.round(c0[0] + (c1[0] - c0[0]) * f)
    out[i * 4 + 1] = Math.round(c0[1] + (c1[1] - c0[1]) * f)
    out[i * 4 + 2] = Math.round(c0[2] + (c1[2] - c0[2]) * f)
    out[i * 4 + 3] = 255
  }
  return out
}

const PALETTES: Record<PaletteName, PaletteStop[]> = {
  sdrclassic: [
    [0.00, [0,   0,   0  ]],
    [0.15, [0,   0,   80 ]],
    [0.35, [0,   40,  180]],
    [0.55, [0,   200, 200]],
    [0.75, [255, 200, 0  ]],
    [0.90, [255, 40,  0  ]],
    [1.00, [255, 255, 255]],
  ],
  grayscale: [
    [0.00, [0,   0,   0  ]],
    [1.00, [255, 255, 255]],
  ],
  inferno: [
    [0.00, [0,   0,   4  ]],
    [0.25, [87,  16,  110]],
    [0.50, [188, 55,  84 ]],
    [0.75, [249, 142, 9  ]],
    [1.00, [252, 255, 164]],
  ],
  viridis: [
    [0.00, [68,  1,   84 ]],
    [0.25, [59,  82,  139]],
    [0.50, [33,  145, 140]],
    [0.75, [94,  201, 98 ]],
    [1.00, [253, 231, 37 ]],
  ],
  plasma: [
    [0.00, [13,  8,   135]],
    [0.25, [126, 3,   168]],
    [0.50, [204, 71,  120]],
    [0.75, [248, 149, 64 ]],
    [1.00, [240, 249, 33 ]],
  ],
}