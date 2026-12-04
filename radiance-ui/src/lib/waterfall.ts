// waterfall.ts — spectrum + waterfall renderer
//
// Key design points:
//   • DPR-aware: internal canvas buffers match physical pixels, CSS size stays fixed
//   • Bilinear interpolation: smooth bin→pixel mapping in both spectrum and waterfall
//   • Spectrum: Catmull-Rom spline outline, vertical palette gradient fill
//   • Overlays: registry-based, each is a pure draw fn — toggled from React
//   • Separate overlay canvases layered on top so data canvases are never cleared mid-frame
//   • Multi-demod: overlay draws a cursor + filter band for each active demodulator

import type { DemodDescriptor } from '../types/radio'

// ── Types ─────────────────────────────────────────────────────────────────────

export type PaletteName = 'sdrclassic' | 'inferno' | 'viridis' | 'plasma' | 'grayscale'

export interface WaterfallConfig {
  fftSize:         number
  historyLines:    number
  minDbm:          number
  maxDbm:          number
  palette:         PaletteName
  enabledOverlays: string[]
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
  OnPanHz?:         (deltaHz: number) => boolean
  // Optimistic pan offset currently applied to the picture (Hz) — lets the ruler follow it.
  OnPanShift?:      (shiftHz: number) => void
}

export interface WaterfallMarker { hz: number; label: string; fresh: boolean; cq?: boolean }

interface OverlayEntry {
  drawSpec: ((ctx: CanvasRenderingContext2D, pw: number, ph: number, state: WaterfallState, dpr: number) => void) | null
  drawWf:   ((ctx: CanvasRenderingContext2D, pw: number, ph: number, state: WaterfallState, dpr: number) => void) | null
}

type Point = [number, number]

// ── Instance registry ─────────────────────────────────────────────────────────

interface Instance {
  pushLine:      (dbmBins: number[] | Float32Array, seq: number, reset?: boolean, loHz?: number, hiHz?: number) => void
  updateState:   (patch: Partial<WaterfallState>) => void
  updatePalette: (name: PaletteName, minDbm: number, maxDbm: number) => void
  setOverlays:   (names: string[]) => void
  setMarkers:    (markers: WaterfallMarker[]) => void
  dispose:       () => void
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
  resize()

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
    overlayDirty = true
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
    const span      = zoomEnd - zoomStart

    // Remote receivers zoom server-side for real resolution (not a client crop).
    if (callbacks.OnWheelZoom?.(e.deltaY < 0, xToHz(e.offsetX, target.offsetWidth), pivot)) return

    const factor    = e.deltaY > 0 ? 1.25 : 0.8
    let newSpan     = Math.min(1.0, Math.max(0.02, span * factor))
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
    const rect      = wfCanvas.getBoundingClientRect()
    const dx        = e.clientX - drag.lastX
    drag.lastX      = e.clientX
    if (dx === 0) return
    const viewSpan  = zoomEnd - zoomStart
    const deltaFrac = -dx / rect.width * viewSpan          // fraction of the full span

    // Dragging right moves the content right, i.e. the window center left.
    if (callbacks.OnPanHz?.(deltaFrac * state.sampleRateHz)) {
      panShift += deltaFrac * state.sampleRateHz              // show the move now, not after the round trip
      notifyShift()
      wfFull = true; dataDirty = true; overlayDirty = true
      return
    }

    let ns = zoomStart + deltaFrac, ne = zoomEnd + deltaFrac
    if (ns < 0) { ne -= ns; ns = 0 }
    if (ne > 1) { ns -= ne - 1; ne = 1 }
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

  function onTouchStart(e: TouchEvent): void {
    if (e.touches.length === 2) {
      drag = null
      pinch = { dist: touchDist(e.touches) }
    } else if (e.touches.length === 1) {
      const x = e.touches[0].clientX
      drag = { x0: x, lastX: x, moved: false }
    }
  }

  function onTouchMove(e: TouchEvent): void {
    if (e.touches.length === 2 && pinch) {
      e.preventDefault()
      const d = touchDist(e.touches)
      const ratio = d / pinch.dist
      if (ratio > 1.35 || ratio < 1 / 1.35) {
        const rect = wfCanvas.getBoundingClientRect()
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left
        callbacks.OnWheelZoom?.(ratio > 1, xToHz(midX, rect.width), midX / rect.width)
        pinch.dist = d
      }
      return
    }
    if (e.touches.length === 1 && drag) {
      const x = e.touches[0].clientX
      if (!drag.moved && Math.abs(x - drag.x0) < 8) return
      e.preventDefault()                         // also stops the synthetic click
      onDragMove({ clientX: x } as MouseEvent)
    }
  }

  function onTouchEnd(e: TouchEvent): void {
    if (e.touches.length < 2) pinch = null
    if (e.touches.length === 0) { settlePan(); setTimeout(() => { drag = null }, 0) }
  }

  // ── Mouse interaction ──────────────────────────────────────────────────────

  function onMouseMove(e: MouseEvent): void {
    const rect   = wfCanvas.getBoundingClientRect()
    const cssX   = e.clientX - rect.left
    hoverHz      = snapToStep(xToHz(cssX, rect.width))
    const physX  = hzToPhysX(hoverHz, physW(wfCanvas))
    const pct    = physX / physW(wfCanvas) * 100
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
    const rect      = wfCanvas.getBoundingClientRect()
    const cssX      = e.clientX - rect.left
    const clickedHz = snapToStep(xToHz(cssX, rect.width))
    callbacks.OnWaterfallClick(clickedHz)
  }

  // ── Render loop ────────────────────────────────────────────────────────────

  function renderFrame(): void {
    rafId = requestAnimationFrame(renderFrame)
    if (dataDirty) {
      dataDirty = false
      renderSpectrum()
      renderWaterfall()
      overlayDirty = true
    }
    if (overlayDirty) {
      overlayDirty = false
      renderOverlays()
    }
  }

  // ── Spectrum ───────────────────────────────────────────────────────────────

  function renderSpectrum(): void {
    if (!latestDbm) return

    const pw     = physW(specCanvas)
    const ph     = physH(specCanvas)
    const d      = getDpr()
    const binsIn = latestDbm.length

    spec.clearRect(0, 0, pw, ph)

    const dbmPerPx = new Float32Array(pw)
    const hasSpan  = latestHi > latestLo
    const spanLo   = state.hwCenterHz + panShift - state.sampleRateHz / 2
    for (let x = 0; x < pw; x++) {
      const sf    = viewFracToSpanFrac(x / pw)
      let frac    = sf
      if (hasSpan) {
        frac = (spanLo + sf * state.sampleRateHz - latestLo) / (latestHi - latestLo)
        if (frac < 0 || frac > 1) { dbmPerPx[x] = state.minDbm; continue }
      }
      dbmPerPx[x] = lerpDbm(latestDbm, Math.min(frac * binsIn, binsIn - 1))
    }

    // Palette-colored vertical gradient: color follows signal level (y), one fill.
    const grad = spec.createLinearGradient(0, 0, 0, ph)
    const STOPS = 8
    for (let k = 0; k <= STOPS; k++) {
      const norm = 1 - k / STOPS
      const pi   = Math.floor(norm * 255) * 4
      grad.addColorStop(k / STOPS, `rgba(${palette[pi]},${palette[pi + 1]},${palette[pi + 2]},${(0.08 + 0.7 * norm).toFixed(3)})`)
    }
    spec.beginPath()
    spec.moveTo(0, ph)
    for (let x = 0; x < pw; x++) spec.lineTo(x, ph - dbmToNorm(dbmPerPx[x]) * ph)
    spec.lineTo(pw - 1, ph)
    spec.closePath()
    spec.fillStyle = grad
    spec.fill()

    // Catmull-Rom smoothed outline
    const step = Math.max(1, Math.round(d))
    const pts: Point[] = []
    for (let x = 0; x < pw; x += step) {
      pts.push([x, ph - dbmToNorm(dbmPerPx[x]) * ph - 1])
    }
    spec.save()
    spec.strokeStyle = 'rgba(0, 210, 255, 0.95)'
    spec.lineWidth   = 1.5 * d
    spec.shadowColor = 'rgba(0,180,255,0.5)'
    spec.shadowBlur  = 4 * d
    spec.beginPath()
    drawCatmullRom(spec, pts)
    spec.stroke()
    spec.restore()
  }

  // ── Waterfall ──────────────────────────────────────────────────────────────

  // One history row = one CSS pixel (physical px at the current DPR), like a
  // hardware waterfall. Previously rows were stretched to fill the panel, so a
  // few early rows looked like huge blocks.
  const rowPx = () => Math.max(1, Math.round(getDpr()))

  function paintRow(data: Uint8ClampedArray, pw: number, y0: number, y1: number, rowDbm: Float32Array, rowLo: number, rowHi: number): void {
    const binsIn  = rowDbm.length
    const base    = y0 * pw * 4
    const hasSpan = rowHi > rowLo
    const spanLo  = state.hwCenterHz + panShift - state.sampleRateHz / 2
    for (let x = 0; x < pw; x++) {
      const sf   = viewFracToSpanFrac(x / pw)
      const di   = base + x * 4
      let frac   = sf
      if (hasSpan) {
        frac = (spanLo + sf * state.sampleRateHz - rowLo) / (rowHi - rowLo)
        if (frac < 0 || frac > 1) {           // this row never saw that frequency
          data[di] = data[di + 1] = data[di + 2] = data[di + 3] = 0
          continue
        }
      }
      const dbm  = lerpDbm(rowDbm, Math.min(frac * binsIn, binsIn - 1))
      const pi   = Math.floor(dbmToNorm(dbm) * 255) * 4
      data[di]     = palette[pi]
      data[di + 1] = palette[pi + 1]
      data[di + 2] = palette[pi + 2]
      data[di + 3] = 255
    }
    for (let y = y0 + 1; y < y1; y++) data.copyWithin(y * pw * 4, base, base + pw * 4)
  }

  function renderWaterfall(): void {
    const pw = physW(wfCanvas)
    const ph = physH(wfCanvas)
    if (pw === 0 || ph === 0) return

    const rowH    = rowPx()
    const visible = Math.ceil(ph / rowH)

    if (!wfImg || wfImg.width !== pw || wfImg.height !== ph) {
      wfImg  = wf.createImageData(pw, ph)
      wfFull = true
    }
    const data = wfImg.data

    if (wfFull) {
      data.fill(0)
      const n = Math.min(rowCount, visible)
      for (let row = 0; row < n; row++) {
        const ri = ((head - 1 - row) + maxRows) % maxRows
        const rowDbm = ringBuf[ri]
        if (rowDbm) paintRow(data, pw, row * rowH, Math.min(ph, (row + 1) * rowH), rowDbm, ringLo[ri], ringHi[ri])
      }
    } else if (wfPending > 0) {
      const n     = Math.min(wfPending, visible, rowCount)
      const shift = n * rowH
      if (shift >= ph) data.fill(0)
      else data.copyWithin(shift * pw * 4, 0, (ph - shift) * pw * 4)
      for (let row = 0; row < n; row++) {
        const ri = ((head - 1 - row) + maxRows) % maxRows
        const rowDbm = ringBuf[ri]
        if (rowDbm) paintRow(data, pw, row * rowH, Math.min(ph, (row + 1) * rowH), rowDbm, ringLo[ri], ringHi[ri])
      }
    } else {
      return
    }

    wfFull    = false
    wfPending = 0
    wf.putImageData(wfImg, 0, 0)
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

    drawMarkers(specOvl, spw, sph, d)

    for (const name of enabledOverlays) {
      const ovl = overlayRegistry[name]
      if (!ovl) continue
      ovl.drawSpec?.(specOvl, spw, sph, state, d)
      ovl.drawWf?.(wfOvl,    wpw, wph, state, d)
    }
  }

  // Labels for decoded signals (FT8): a tick at the frequency and a callsign/label on a staggered lane.
  function drawMarkers(ctx: CanvasRenderingContext2D, pw: number, ph: number, d: number): void {
    if (markers.length === 0) return
    ctx.save()
    ctx.font = `${9 * d}px monospace`
    ctx.textBaseline = 'top'
    const laneEnd: number[] = [-1e9, -1e9, -1e9, -1e9]
    for (const m of markers) {
      const x = hzToPhysX(m.hz, pw)
      if (x < 0 || x > pw) continue
      const w = ctx.measureText(m.label).width
      let lane = laneEnd.findIndex(end => x - 2 * d > end)
      if (lane < 0) lane = laneEnd.indexOf(Math.min(...laneEnd))
      laneEnd[lane] = x + w + 4 * d
      const y = 2 * d + lane * 11 * d
      const color = m.cq ? '95,211,138' : '255,211,77'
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
          ctx.font         = `${10 * d}px monospace`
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
          ctx.font         = `${10 * d}px monospace`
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
    canvas.addEventListener('wheel',      onWheel,      { passive: false })
    canvas.addEventListener('mousemove',  onMouseMove)
    canvas.addEventListener('mouseleave', onMouseLeave)
    canvas.addEventListener('mousedown',  onMouseDown)
    canvas.addEventListener('click',      onClick)
    canvas.addEventListener('touchstart', onTouchStart, { passive: true })
    canvas.addEventListener('touchmove',  onTouchMove,  { passive: false })
    canvas.addEventListener('touchend',   onTouchEnd)
    canvas.addEventListener('touchcancel', onTouchEnd)
    canvas.style.touchAction = 'pan-y'           // page scrolls vertically; we own horizontal
    canvas.style.cursor = 'crosshair'
  }

  // ── Register instance + start loop ─────────────────────────────────────────

  _instances.set(specId, {
    pushLine,
    updateState,
    updatePalette,
    setOverlays,
    setMarkers,
    dispose() {
      if (rafId !== null) cancelAnimationFrame(rafId)
      resizeObs.disconnect()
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

  renderFrame()
}

// ── Public API ────────────────────────────────────────────────────────────────

export function pushLine(specId: string, dbmBins: number[] | Float32Array, seq: number, reset = false, loHz = NaN, hiHz = NaN): void {
  _instances.get(specId)?.pushLine(dbmBins, seq, reset, loHz, hiHz)
}

export function setMarkers(specId: string, markers: WaterfallMarker[]): void {
  _instances.get(specId)?.setMarkers(markers)
}

export function updateState(specId: string, patch: Partial<WaterfallState>): void {
  _instances.get(specId)?.updateState(patch)
}

export function updatePalette(specId: string, name: PaletteName, minDbm: number, maxDbm: number): void {
  _instances.get(specId)?.updatePalette(name, minDbm, maxDbm)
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