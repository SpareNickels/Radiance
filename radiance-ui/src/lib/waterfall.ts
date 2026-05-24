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
}

interface OverlayEntry {
  drawSpec: ((ctx: CanvasRenderingContext2D, pw: number, ph: number, state: WaterfallState, dpr: number) => void) | null
  drawWf:   ((ctx: CanvasRenderingContext2D, pw: number, ph: number, state: WaterfallState, dpr: number) => void) | null
}

type Point = [number, number]

// ── Instance registry ─────────────────────────────────────────────────────────

interface Instance {
  pushLine:      (dbmBins: number[] | Float32Array, seq: number) => void
  updateState:   (patch: Partial<WaterfallState>) => void
  updatePalette: (name: PaletteName, minDbm: number, maxDbm: number) => void
  setOverlays:   (names: string[]) => void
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
  let latestDbm: Float32Array | null = null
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
    return state.hwCenterHz - state.sampleRateHz / 2 + sf * state.sampleRateHz
  }

  function hzToPhysX(hz: number, pw: number): number {
    const spanStart = state.hwCenterHz - state.sampleRateHz / 2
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

  function pushLine(dbmBins: number[] | Float32Array, seq: number): void {
    // Detect dropped frames — log but continue; waterfall is a live display
    if (lastSeq !== -1 && seq !== lastSeq + 1) {
      const dropped = seq - lastSeq - 1
      if (dropped > 0) console.debug(`[waterfall] dropped ${dropped} frame(s) (seq ${lastSeq}→${seq})`)
    }
    lastSeq = seq

    const raw = new Float32Array(dbmBins.length)
    for (let i = 0; i < dbmBins.length; i++) raw[i] = (dbmBins as number[])[i]
    latestDbm     = raw
    ringBuf[head] = raw
    head          = (head + 1) % maxRows
    if (rowCount < maxRows) rowCount++
    dataDirty    = true
    overlayDirty = true
  }

  // ── State / palette updates ────────────────────────────────────────────────

  function updateState(patch: Partial<WaterfallState>): void {
    if (patch.zoomStart !== undefined) { zoomStart = patch.zoomStart; delete (patch as Record<string, unknown>).zoomStart }
    if (patch.zoomEnd   !== undefined) { zoomEnd   = patch.zoomEnd;   delete (patch as Record<string, unknown>).zoomEnd   }
    state        = { ...state, ...patch }
    dataDirty    = true
    overlayDirty = true
  }

  function updatePalette(name: PaletteName, minDbm: number, maxDbm: number): void {
    state.minDbm = minDbm
    state.maxDbm = maxDbm
    palette      = buildPalette(name)
    dataDirty    = true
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
    dataDirty    = true
    overlayDirty = true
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
    for (let x = 0; x < pw; x++) {
      const sf    = viewFracToSpanFrac(x / pw)
      dbmPerPx[x] = lerpDbm(latestDbm, Math.min(sf * binsIn, binsIn - 1))
    }

    // Vertical gradient fill
    for (let x = 0; x < pw; x++) {
      const norm = dbmToNorm(dbmPerPx[x])
      const sigH = Math.max(1, Math.floor(norm * ph))
      const yTop = ph - sigH
      const pi   = Math.floor(norm * 255) * 4
      const r    = palette[pi], g = palette[pi + 1], b = palette[pi + 2]
      const grad = spec.createLinearGradient(x, yTop, x, ph)
      grad.addColorStop(0,   `rgba(${r},${g},${b},0.85)`)
      grad.addColorStop(0.6, `rgba(${r},${g},${b},0.35)`)
      grad.addColorStop(1,   `rgba(${r},${g},${b},0.05)`)
      spec.fillStyle = grad
      spec.fillRect(x, yTop, 1, sigH)
    }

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

  function renderWaterfall(): void {
    if (rowCount === 0) return

    const pw      = physW(wfCanvas)
    const ph      = physH(wfCanvas)
    const imgData = wf.createImageData(pw, ph)
    const data    = imgData.data
    const rowH    = ph / Math.min(rowCount, maxRows)

    for (let row = 0; row < rowCount; row++) {
      const idx    = ((head - 1 - row) + maxRows) % maxRows
      const rowDbm = ringBuf[idx]
      if (!rowDbm) continue

      const binsIn  = rowDbm.length
      const yStart  = Math.floor(row * rowH)
      const yEnd    = Math.min(ph, Math.floor((row + 1) * rowH) + 1)
      const nextIdx = ((head - 2 - row) + maxRows) % maxRows
      const nextDbm = ringBuf[nextIdx]

      const rowPx = new Float32Array(pw)
      let nextPx: Float32Array | null = null
      for (let x = 0; x < pw; x++) {
        const sf = viewFracToSpanFrac(x / pw)
        rowPx[x] = lerpDbm(rowDbm, Math.min(sf * binsIn, binsIn - 1))
      }
      if (nextDbm && rowH < 1) {
        nextPx = new Float32Array(pw)
        for (let x = 0; x < pw; x++) {
          const sf  = viewFracToSpanFrac(x / pw)
          nextPx[x] = lerpDbm(nextDbm, Math.min(sf * binsIn, binsIn - 1))
        }
      }

      for (let y = yStart; y < yEnd; y++) {
        const vt = rowH < 1 ? (y - yStart) / Math.max(1, yEnd - yStart) : 0
        for (let x = 0; x < pw; x++) {
          let dbm = rowPx[x]
          if (nextPx && vt > 0) dbm = dbm * (1 - vt) + nextPx[x] * vt
          const norm = dbmToNorm(dbm)
          const pi   = Math.floor(norm * 255) * 4
          const di   = (y * pw + x) * 4
          data[di]     = palette[pi]
          data[di + 1] = palette[pi + 1]
          data[di + 2] = palette[pi + 2]
          data[di + 3] = 255
        }
      }
    }

    wf.putImageData(imgData, 0, 0)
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

    for (const name of enabledOverlays) {
      const ovl = overlayRegistry[name]
      if (!ovl) continue
      ovl.drawSpec?.(specOvl, spw, sph, state, d)
      ovl.drawWf?.(wfOvl,    wpw, wph, state, d)
    }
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
    canvas.addEventListener('click',      onClick)
    canvas.style.cursor = 'crosshair'
  }

  // ── Register instance + start loop ─────────────────────────────────────────

  _instances.set(specId, {
    pushLine,
    updateState,
    updatePalette,
    setOverlays,
    dispose() {
      if (rafId !== null) cancelAnimationFrame(rafId)
      resizeObs.disconnect()
      specOverlay.remove()
      wfOverlay.remove()
      for (const canvas of [specOverlay, wfOverlay]) {
        canvas.removeEventListener('wheel',      onWheel)
        canvas.removeEventListener('mousemove',  onMouseMove)
        canvas.removeEventListener('mouseleave', onMouseLeave)
        canvas.removeEventListener('click',      onClick)
      }
      _instances.delete(specId)
    },
  })

  renderFrame()
}

// ── Public API ────────────────────────────────────────────────────────────────

export function pushLine(specId: string, dbmBins: number[] | Float32Array, seq: number): void {
  _instances.get(specId)?.pushLine(dbmBins, seq)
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