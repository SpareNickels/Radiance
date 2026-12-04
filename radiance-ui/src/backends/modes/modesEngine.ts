// Narrowband "mode" decoders (CW / RTTY / PSK31 text, WEFAX / SSTV pictures).
//
// One tap on the Kiwi audio (12 kHz mono) feeds whichever decoders are switched on. Everything
// runs on the main thread: these decoders cost a few percent of one core, far less than FT8.
// Pictures are painted into an off-screen canvas owned by the engine, so they survive the panel
// being collapsed or re-mounted.

import { create } from 'zustand'
import { kiwiAudio } from '../kiwi/KiwiAudio'
import { CwDecoder, type CwInfo } from './cw'
import { RttyDecoder, type RttyInfo } from './rtty'
import { Psk31Decoder, type PskInfo } from './psk31'
import { WefaxDecoder, WEFAX_WIDTH, type WefaxInfo } from './wefax'
import { SstvDecoder, type SstvInfo } from './sstv'

export type TextMode = 'CW' | 'RTTY' | 'PSK31'
export type ImageMode = 'SSTV' | 'WEFAX'

const TEXT_KEEP = 6000

// ---- text ---------------------------------------------------------------------------------

interface TextState {
  enabled: boolean
  mode: TextMode
  text: string
  info: string                  // one-line status for the panel
  locked: boolean
  reverse: boolean              // RTTY: swap mark/space
  setEnabled: (on: boolean) => void
  setMode: (m: TextMode) => void
  setReverse: (on: boolean) => void
  clear: () => void
}

export const useTextStore = create<TextState>((set) => ({
  enabled: false, mode: 'CW', text: '', info: '', locked: false, reverse: false,
  setEnabled(on) { set({ enabled: on, info: '', locked: false }); engine.refresh() },
  setMode(m) { set({ mode: m, info: '', locked: false, text: '' }); engine.resetText() },
  setReverse(on) { set({ reverse: on }); engine.rtty.reverse = on; engine.rtty.reset() },
  clear() { set({ text: '' }) },
}))

// ---- images -------------------------------------------------------------------------------

interface ImageState {
  enabled: boolean
  mode: ImageMode
  state: string                 // 'hunting' | 'receiving' | 'syncing' | 'idle'
  detail: string
  lines: number
  height: number
  hasImage: boolean
  lpm: number
  autoSync: boolean
  slantPpm: number
  setEnabled: (on: boolean) => void
  setMode: (m: ImageMode) => void
  setWefax: (o: Partial<Pick<ImageState, 'lpm' | 'autoSync' | 'slantPpm'>>) => void
  wefaxStart: () => void
  clear: () => void
}

export const useImageStore = create<ImageState>((set) => ({
  enabled: false, mode: 'SSTV', state: 'idle', detail: '', lines: 0, height: 0, hasImage: false,
  lpm: 120, autoSync: true, slantPpm: 0,
  setEnabled(on) { set({ enabled: on, state: on ? 'hunting' : 'idle', detail: '' }); engine.refresh() },
  setMode(m) { set({ mode: m, state: 'hunting', detail: '', lines: 0 }); engine.sstv.reset(); engine.wefax.stop() },
  setWefax(o) {
    set(o)
    if (o.lpm !== undefined) engine.wefax.lpm = o.lpm
    if (o.autoSync !== undefined) engine.wefax.autoSync = o.autoSync
    if (o.slantPpm !== undefined) engine.wefax.slantPpm = o.slantPpm
  },
  wefaxStart() { engine.newPicture(WEFAX_WIDTH, 1200); engine.wefax.start() },
  clear() { engine.clearPicture(); set({ hasImage: false, lines: 0 }) },
}))

// ---- engine -------------------------------------------------------------------------------

class ModesEngine {
  cw = new CwDecoder(s => this.addText(s), (i: CwInfo) => this.cwInfo(i))
  rtty = new RttyDecoder(s => this.addText(s), (i: RttyInfo) => this.rttyInfo(i))
  psk = new Psk31Decoder(s => this.addText(s), (i: PskInfo) => this.pskInfo(i))
  wefax = new WefaxDecoder((g, y) => this.wefaxLine(g, y), (i: WefaxInfo) => this.wefaxInfo(i))
  sstv = new SstvDecoder(
    (name, w, h) => { this.newPicture(w, h); useImageStore.setState({ detail: name, height: h, lines: 0, hasImage: true }) },
    (px, y) => this.sstvLine(px, y),
    (i: SstvInfo) => this.sstvInfo(i),
  )

  /** Off-screen picture. The panel attaches this element to the DOM. */
  readonly canvas: HTMLCanvasElement = document.createElement('canvas')
  private ctx = this.canvas.getContext('2d')!

  private unsub: (() => void) | null = null
  private pendingChars = ''
  private flushTimer: ReturnType<typeof setTimeout> | null = null

  constructor() {
    this.canvas.width = 320; this.canvas.height = 240
    this.clearPicture()
    kiwiAudio.onReset(() => { this.resetText(); this.sstv.reset() })
  }

  /** Subscribe to audio only while something is switched on. */
  refresh() {
    const want = useTextStore.getState().enabled || useImageStore.getState().enabled
    if (want && !this.unsub) {
      this.unsub = kiwiAudio.subscribe((s, rate) => this.feed(s, rate))
    } else if (!want && this.unsub) {
      this.unsub(); this.unsub = null
    }
    if (!useImageStore.getState().enabled) this.wefax.stop()
  }

  /** The receiver was retuned; whatever the decoders were locked to is gone. */
  noteRetune() {
    this.resetText()
    if (useImageStore.getState().mode === 'SSTV') this.sstv.reset()
  }

  resetText() { this.cw.reset(); this.rtty.reset(); this.psk.reset() }

  private feed(s: Float32Array, rate: number) {
    const t = useTextStore.getState()
    if (t.enabled) {
      if (t.mode === 'CW') this.cw.push(s, rate)
      else if (t.mode === 'RTTY') this.rtty.push(s, rate)
      else this.psk.push(s, rate)
    }
    const im = useImageStore.getState()
    if (im.enabled) {
      if (im.mode === 'SSTV') this.sstv.push(s, rate)
      else this.wefax.push(s, rate)
    }
  }

  // text ---------------------------------------------------------------------
  private addText(s: string) {
    this.pendingChars += s
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => {        // batch: one store update per animation frame or so
      this.flushTimer = null
      const add = this.pendingChars; this.pendingChars = ''
      useTextStore.setState(st => ({ text: (st.text + add).slice(-TEXT_KEEP) }))
    }, 120)
  }
  private cwInfo(i: CwInfo) {
    if (useTextStore.getState().mode !== 'CW') return
    useTextStore.setState({ locked: i.locked, info: i.toneHz ? `${i.toneHz} Hz · ~${i.wpm} wpm` : 'searching for a tone…' })
  }
  private rttyInfo(i: RttyInfo) {
    if (useTextStore.getState().mode !== 'RTTY') return
    useTextStore.setState({ locked: i.locked, info: i.markHz ? `mark ${i.markHz} · space ${i.spaceHz} Hz` : 'searching for a 170 Hz pair…' })
  }
  private pskInfo(i: PskInfo) {
    if (useTextStore.getState().mode !== 'PSK31') return
    useTextStore.setState({ locked: i.locked, info: i.carrierHz ? `carrier ${i.carrierHz} Hz` : 'searching for a carrier…' })
  }

  // pictures -----------------------------------------------------------------
  clearPicture() {
    this.ctx.fillStyle = '#050708'
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
  }

  newPicture(w: number, h: number) {
    this.canvas.width = w
    this.canvas.height = h
    this.clearPicture()
    useImageStore.setState({ hasImage: false, lines: 0 })
  }

  private ensureHeight(y: number) {
    if (y < this.canvas.height) return
    const old = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height)
    this.canvas.height = this.canvas.height + 600          // resizing clears the canvas
    this.clearPicture()
    this.ctx.putImageData(old, 0, 0)
  }

  private paint(px: Uint8ClampedArray, y: number, w: number) {
    this.ensureHeight(y)
    this.ctx.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, w, 1), 0, y)
  }

  private wefaxLine(g: Uint8ClampedArray, y: number) {
    const px = new Uint8ClampedArray(WEFAX_WIDTH * 4)
    for (let x = 0; x < WEFAX_WIDTH; x++) { px[x * 4] = px[x * 4 + 1] = px[x * 4 + 2] = g[x]; px[x * 4 + 3] = 255 }
    this.paint(px, y, WEFAX_WIDTH)
    if (y % 4 === 0) useImageStore.setState({ hasImage: true, lines: y + 1 })
  }
  private wefaxInfo(i: WefaxInfo) {
    useImageStore.setState({
      state: i.state === 'syncing' ? 'syncing' : i.state,
      detail: i.state === 'syncing' ? 'waiting for phasing lines' : i.state === 'receiving' ? `${i.lpm} LPM` : '',
    })
  }

  private sstvLine(px: Uint8ClampedArray, y: number) {
    this.paint(px, y, this.canvas.width)
    useImageStore.setState({ hasImage: true, lines: y + 1 })
  }
  private sstvInfo(i: SstvInfo) {
    if (useImageStore.getState().mode !== 'SSTV') return
    useImageStore.setState({
      state: i.state,
      detail: i.mode ? `${i.mode}${i.note ? ' · ' + i.note : ''}` : i.note,
      lines: i.line, height: i.height,
    })
  }

  savePng(name: string) {
    this.canvas.toBlob(b => {
      if (!b) return
      const a = document.createElement('a')
      a.href = URL.createObjectURL(b); a.download = name; a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    }, 'image/png')
  }
}

const engine = new ModesEngine()
export const modesEngine = engine

if (import.meta.env.DEV) (window as unknown as { __modes: unknown }).__modes = { engine, useTextStore, useImageStore }
