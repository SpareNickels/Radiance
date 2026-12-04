// SSTV decoder: Martin M1/M2, Scottie S1/S2, Robot 36.
//
//  1. FM-demodulate around 1700 Hz (1500 Hz = black … 2300 Hz = white, 1200 Hz = sync).
//  2. Hunt for the VIS header: 1900 Hz leader, 1200 break, 1900 leader, then the start bit.
//     The 7 data bits (+parity) identify the mode.
//  3. Find each line's 1200 Hz sync pulse near where it is expected, re-aligning the line clock
//     every line, then average the frequency over each pixel's time slot.
// Tune USB so the leader tone sits at 1900 Hz (dial 1.9 kHz below the carrier frequency).

import { FmDemod } from './dsp.ts'

export type SstvModeId = 'M1' | 'M2' | 'S1' | 'S2' | 'R36'

interface Chan { off: number; scan: number }        // ms from the sync pulse START; scan time in ms
interface ModeDef {
  id: SstvModeId; name: string; vis: number; width: number; height: number
  sync: number                                      // sync pulse length, ms
  line: number                                      // line period, ms
  firstSyncMs: number                               // where the first sync is expected, ms after the VIS stop bit
  chans: Chan[]                                     // in the color order of the signal
}

const M1_SCAN = 146.432, M2_SCAN = 73.216
const S1_SCAN = 138.24, S2_SCAN = 88.064
const martin = (id: 'M1' | 'M2', vis: number, scan: number): ModeDef => ({
  id, name: id === 'M1' ? 'Martin M1' : 'Martin M2', vis, width: 320, height: 256, sync: 4.862,
  line: 4.862 + 0.572 + 3 * (scan + 0.572), firstSyncMs: 0,
  chans: [0, 1, 2].map(k => ({ off: 4.862 + 0.572 + k * (scan + 0.572), scan })),          // G, B, R
})
const scottie = (id: 'S1' | 'S2', vis: number, scan: number): ModeDef => ({
  id, name: id === 'S1' ? 'Scottie S1' : 'Scottie S2', vis, width: 320, height: 256, sync: 9,
  line: 1.5 + scan + 1.5 + scan + 9 + 1.5 + scan,
  firstSyncMs: 1.5 + scan + 1.5 + scan,                                                    // line 1 has no leading sync
  chans: [{ off: -(2 * scan + 1.5), scan }, { off: -scan, scan }, { off: 10.5, scan }],    // G, B, R
})

export const SSTV_MODES: ModeDef[] = [
  martin('M1', 44, M1_SCAN), martin('M2', 40, M2_SCAN),
  scottie('S1', 60, S1_SCAN), scottie('S2', 56, S2_SCAN),
  { id: 'R36', name: 'Robot 36', vis: 8, width: 320, height: 240, sync: 9, line: 150, firstSyncMs: 0,
    chans: [{ off: 12, scan: 88 }, { off: 12 + 88 + 4.5 + 1.5, scan: 44 }] },               // Y, then R-Y / B-Y alternately
]

export interface SstvInfo {
  state: 'hunting' | 'receiving' | 'idle'
  mode: string
  line: number
  height: number
  note: string
}

const HIST = 48000                                  // 4 s of demodulated frequency at 12 kHz

export class SstvDecoder {
  private rate = 12000
  private demod: FmDemod | null = null
  private f = new Float32Array(HIST)                // smoothed frequency history
  private n = 0                                     // absolute sample counter
  private smooth = 1700
  private slow = 1700                              // heavier smoothing for tone classification in noise

  // run tracking for the VIS hunt
  private cls: 'L' | 'S' | 'O' = 'O'
  private cand: 'L' | 'S' | 'O' = 'O'
  private candStart = 0
  private candCount = 0
  private runs: { c: 'L' | 'S'; start: number; end: number }[] = []
  private curStart = 0

  private state: 'hunt' | 'vis' | 'image' = 'hunt'
  private visT0 = 0
  private leaderMean = 1900
  private mode: ModeDef | null = null
  private expected = 0                              // expected sync start (sample index)
  private lineNo = 0
  private missed = 0
  private yPrev: Uint8ClampedArray | null = null    // Robot36: luminance of the even line
  private crPrev: Float32Array | null = null
  private onImageStart: (mode: string, w: number, h: number) => void
  private onLine: (rgba: Uint8ClampedArray, y: number) => void
  private onInfo: (i: SstvInfo) => void

  constructor(
    onImageStart: (mode: string, w: number, h: number) => void,
    onLine: (rgba: Uint8ClampedArray, y: number) => void,
    onInfo: (i: SstvInfo) => void = () => {},
  ) {
    this.onImageStart = onImageStart
    this.onLine = onLine
    this.onInfo = onInfo
  }

  reset() {
    this.state = 'hunt'; this.mode = null; this.runs = []; this.cls = 'O'; this.cand = 'O'; this.candCount = 0
    this.report('hunting', '')
  }

  private report(state: SstvInfo['state'], note: string) {
    this.onInfo({ state, mode: this.mode?.name ?? '', line: this.lineNo, height: this.mode?.height ?? 0, note })
  }

  private ms(x: number) { return x * this.rate / 1000 }
  private at(i: number) { return this.f[((i % HIST) + HIST) % HIST] }

  /** Mean frequency over [a, b) samples. */
  private mean(a: number, b: number): number {
    const lo = Math.round(a), hi = Math.max(lo + 1, Math.round(b))
    let s = 0
    for (let i = lo; i < hi; i++) s += this.at(i)
    return s / (hi - lo)
  }

  push(samples: Float32Array, rate: number) {
    if (!this.demod || rate !== this.rate) { this.rate = rate; this.demod = new FmDemod(1700, rate, 1000); this.report('hunting', '') }
    for (let i = 0; i < samples.length; i++) {
      const raw = this.demod.step(samples[i])
      this.smooth += (raw - this.smooth) * 0.25
      this.slow += (raw - this.slow) * 0.07
      this.f[this.n % HIST] = this.smooth
      this.n++
      if (this.state === 'hunt') this.hunt()
      else if (this.state === 'vis') this.readVis()
      else this.imageStep()
    }
  }

  // ---- VIS hunt -----------------------------------------------------------------------------

  private classify(f: number): 'L' | 'S' | 'O' {
    if (f > 1820 && f < 1980) return 'L'
    if (f > 1150 && f < 1250) return 'S'
    return 'O'
  }

  private hunt() {
    const c = this.classify(this.slow)
    if (c !== this.cand) { this.cand = c; this.candStart = this.n - 1; this.candCount = 0 }
    this.candCount++
    if (this.candCount === Math.round(this.ms(2)) && c !== this.cls) {
      const prev = this.cls
      if (prev !== 'O') this.runs.push({ c: prev, start: this.curStart, end: this.candStart })
      this.runs = this.runs.slice(-6)
      this.cls = c
      this.curStart = this.candStart
      if (c === 'S') this.tryVis()
    }
  }

  private tryVis() {
    const r = this.runs
    const len = (x: { start: number; end: number }) => (x.end - x.start) / this.rate * 1000
    if (r.length < 3) return
    const a = r[r.length - 3], b = r[r.length - 2], c = r[r.length - 1]
    // Leader (≥150 ms), break (≈10 ms), leader (≥150 ms) just before this start bit.
    if (a.c === 'L' && b.c === 'S' && c.c === 'L' && len(a) >= 150 && len(b) >= 4 && len(b) <= 25 && len(c) >= 150) {
      this.visT0 = this.curStart
      this.leaderMean = this.mean(c.start + this.ms(40), c.end - this.ms(20))
      this.state = 'vis'
      this.report('hunting', 'Reading VIS header…')
    }
  }

  private readVis() {
    if (this.n < this.visT0 + this.ms(300) + this.ms(10)) return
    const bit = (k: number) => this.mean(this.visT0 + this.ms(30 * k + 8), this.visT0 + this.ms(30 * k + 22)) - (this.leaderMean - 1900)
    const start = bit(0), stop = bit(9)
    let code = 0, ones = 0
    for (let k = 1; k <= 7; k++) { if (bit(k) < 1200) { code |= 1 << (k - 1); ones++ } }
    const parity = bit(8) < 1200 ? 1 : 0
    const valid = Math.abs(start - 1200) < 70 && Math.abs(stop - 1200) < 70 && (ones + parity) % 2 === 0
    const mode = valid ? SSTV_MODES.find(m => m.vis === code) : undefined
    this.runs = []; this.cls = 'O'; this.cand = 'O'; this.candCount = 0
    if (!mode) {
      this.state = 'hunt'
      this.report('hunting', valid ? `Unsupported SSTV mode (VIS ${code})` : '')
      return
    }
    this.mode = mode
    this.state = 'image'
    this.lineNo = 0; this.missed = 0; this.yPrev = null; this.crPrev = null
    // (-1.3 ms: the demodulator filters delay the detected start bit by about that much)
    this.expected = this.visT0 + this.ms(300) + this.ms(mode.firstSyncMs) - this.ms(mode.firstSyncMs === 0 ? 1.3 : 0)
    this.onImageStart(mode.name, mode.width, mode.height)
    this.report('receiving', '')
  }

  // ---- image -------------------------------------------------------------------------------

  private imageStep() {
    const m = this.mode!
    const win = this.ms(this.lineNo === 0 ? 40 : 6)                   // search window either side of the expected sync
    const need = this.ms(m.sync) + this.ms(m.chans.reduce((a, c) => Math.max(a, c.off + c.scan), 0)) + win
    if (this.n < this.expected + need + this.ms(5)) return

    // Locate the sync pulse start near `expected`: first run of ≥ 55 % of the sync length below 1350 Hz.
    let s = -1
    const need6 = this.ms(m.sync) * 0.55
    let run = 0
    // Martin/Robot: the first sync is contiguous with the VIS stop bit (also 1200 Hz), so use its nominal time.
    const nominalFirst = this.lineNo === 0 && m.firstSyncMs === 0
    for (let i = Math.round(this.expected - win); !nominalFirst && i <= Math.round(this.expected + win); i++) {
      if (this.at(i) < 1350 && this.at(i) > 1000) { if (++run >= need6) { s = i - run + 1; break } } else run = 0
    }
    if (s < 0) {
      s = this.expected
      if (++this.missed > 6) { this.finish('Lost sync'); return }
    } else this.missed = 0

    if (this.missed < 2) this.decodeLine(s)                            // no sync for 2+ lines: leave the row blank rather than draw noise
    this.lineNo++
    this.expected = s + this.ms(m.line)
    if (this.lineNo % 4 === 0) this.report('receiving', '')
    if (this.lineNo >= m.height) this.finish('')
  }

  private finish(note: string) {
    this.report('hunting', note || 'Image complete')
    this.state = 'hunt'; this.mode = null; this.runs = []; this.cls = 'O'; this.cand = 'O'; this.candCount = 0
  }

  private channel(s: number, ch: Chan, width: number): Float32Array {
    const out = new Float32Array(width)
    const cal = this.leaderMean - 1900
    const t0 = s + this.ms(ch.off), dt = this.ms(ch.scan) / width
    for (let x = 0; x < width; x++) {
      // Use the central part of the pixel slot; the edges are smeared by the demodulator.
      const f = this.mean(t0 + (x + 0.15) * dt, t0 + (x + 0.85) * dt) - cal
      out[x] = Math.max(0, Math.min(1, (f - 1500) / 800))
    }
    return out
  }

  private decodeLine(s: number) {
    const m = this.mode!
    const w = m.width
    if (m.id === 'R36') { this.decodeRobot(s); return }
    const g = this.channel(s, m.chans[0], w), b = this.channel(s, m.chans[1], w), r = this.channel(s, m.chans[2], w)
    const px = new Uint8ClampedArray(w * 4)
    for (let x = 0; x < w; x++) {
      px[x * 4] = r[x] * 255; px[x * 4 + 1] = g[x] * 255; px[x * 4 + 2] = b[x] * 255; px[x * 4 + 3] = 255
    }
    this.onLine(px, this.lineNo)
  }

  private decodeRobot(s: number) {
    const m = this.mode!
    const w = m.width
    const y = this.channel(s, m.chans[0], w)
    const half = this.channel(s, m.chans[1], w / 2)
    // The separator before the chroma tells even (1500 Hz = R-Y) from odd (2300 Hz = B-Y) lines.
    const sep = this.mean(s + this.ms(12 + 88 + 0.5), s + this.ms(12 + 88 + 4)) - (this.leaderMean - 1900)
    const isOdd = sep > 1900
    if (!isOdd) {
      this.yPrev = Uint8ClampedArray.from(y, v => v * 255)
      this.crPrev = half
      return
    }
    if (!this.yPrev || !this.crPrev) return
    const cr = this.crPrev, cb = half
    const rows: [Float32Array | Uint8ClampedArray, number][] = [[this.yPrev, this.lineNo - 1], [Uint8ClampedArray.from(y, v => v * 255), this.lineNo]]
    for (const [yy, row] of rows) {
      const px = new Uint8ClampedArray(w * 4)
      for (let x = 0; x < w; x++) {
        const Y = yy[x], Cr = (cr[x >> 1] - 0.5) * 255, Cb = (cb[x >> 1] - 0.5) * 255
        px[x * 4] = Y + 1.402 * Cr
        px[x * 4 + 1] = Y - 0.344 * Cb - 0.714 * Cr
        px[x * 4 + 2] = Y + 1.772 * Cb
        px[x * 4 + 3] = 255
      }
      this.onLine(px, row)
    }
    this.yPrev = null; this.crPrev = null
  }
}
