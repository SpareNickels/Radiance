// RTTY decoder: 45.45 baud, 170 Hz shift, 5-bit ITA2 (Baudot), 1 start / 1.5 stop bits.
//
//  1. Find the mark/space pair: the 170 Hz-spaced pair of spectral peaks with the most power.
//  2. Two correlators (one per tone), each averaged over exactly one bit time (a matched filter).
//  3. d = |mark| − |space|. A falling zero-crossing while idle is a start bit; the filter then
//     peaks half a bit after the crossing, and every later bit is sampled one bit time further on.

import { BlockCollector, findPeak, powerSpectrum } from './dsp.ts'

const LTRS = ['', 'E', '\n', 'A', ' ', 'S', 'I', 'U', '', 'D', 'R', 'J', 'N', 'F', 'C', 'K', 'T', 'Z', 'L', 'W', 'H', 'Y', 'P', 'Q', 'O', 'B', 'G', '<F>', 'M', 'X', 'V', '<L>']
const FIGS = ['', '3', '\n', '-', ' ', '', '8', '7', '', '$', '4', "'", ',', '!', ':', '(', '5', '"', ')', '2', '#', '6', '0', '1', '9', '?', '&', '<F>', '.', '/', ';', '<L>']

const DELAY = 24576

export interface RttyInfo { markHz: number; spaceHz: number; locked: boolean }

class Correlator {
  private buf: Float32Array
  private pos = 0
  private sumI = 0
  private sumQ = 0
  private phase = 0
  private w: number
  constructor(hz: number, rate: number, n: number) {
    this.w = 2 * Math.PI * hz / rate
    this.buf = new Float32Array(n * 2)       // interleaved I/Q history for the boxcar
  }
  /** Mix one sample and return the boxcar-averaged magnitude². */
  step(x: number): number {
    const i = x * Math.cos(this.phase), q = -x * Math.sin(this.phase)
    this.phase += this.w
    if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI
    const p = this.pos * 2
    this.sumI += i - this.buf[p]; this.sumQ += q - this.buf[p + 1]
    this.buf[p] = i; this.buf[p + 1] = q
    this.pos = (this.pos + 1) % (this.buf.length / 2)
    return this.sumI * this.sumI + this.sumQ * this.sumQ
  }
}

export class RttyDecoder {
  reverse = false
  shiftHz = 170
  baud = 45.45

  private rate = 12000
  private collector: BlockCollector | null = null
  private markHz = 0
  private spaceHz = 0
  private mark: Correlator | null = null
  private space: Correlator | null = null
  private bitSamples = 264
  private prevD = 0
  private idle = true
  private t = 0                      // samples since the start edge
  private bits: number[] = []
  private nextBit = 0                // sample time of the next bit to read
  private figs = false
  private delay = new Float32Array(DELAY)
  private dpos = 0
  private onText: (s: string) => void
  private onInfo: (i: RttyInfo) => void

  constructor(onText: (s: string) => void, onInfo: (i: RttyInfo) => void = () => {}) {
    this.onText = onText
    this.onInfo = onInfo
  }

  reset() { this.markHz = 0; this.mark = null; this.space = null; this.idle = true; this.figs = false; this.collector?.reset() }

  private setRate(rate: number) {
    this.rate = rate
    this.bitSamples = rate / this.baud
    this.collector = new BlockCollector(8192, 2048, b => this.retune(b))
    this.mark = null
  }

  private retune(block: Float32Array) {
    const spec = powerSpectrum(block)
    const binHz = this.rate / (spec.length - 1) / 2
    const off = Math.round(this.shiftHz / binHz)
    const lo = Math.round(400 / binHz), hi = Math.round(2600 / binHz)
    let best = lo, bestP = 0
    for (let i = lo; i < hi; i++) {
      const p = Math.min(spec[i], spec[i + off]) * 2 + spec[i] + spec[i + off]    // both tones must be present
      if (p > bestP) { bestP = p; best = i }
    }
    const ref = findPeak(spec, this.rate, 400, 2600)
    const locked = Math.min(spec[best], spec[best + off]) > ref.noise * 12
    if (locked) {
      // Refine each tone to sub-bin precision.
      const f1 = this.refine(spec, best, binHz), f2 = this.refine(spec, best + off, binHz)
      if (!this.mark || Math.abs(f1 - Math.min(this.markHz, this.spaceHz)) > 15) this.setTones(f1, f2)
    }
    this.onInfo({ markHz: Math.round(this.markHz), spaceHz: Math.round(this.spaceHz), locked: locked && !!this.mark })
  }

  private refine(spec: Float32Array, i: number, binHz: number) {
    const a = Math.log(spec[i - 1] + 1e-30), b = Math.log(spec[i] + 1e-30), c = Math.log(spec[i + 1] + 1e-30)
    const d = a - 2 * b + c
    return (i + (d === 0 ? 0 : Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / d)))) * binHz
  }

  private setTones(lowHz: number, highHz: number) {
    this.markHz = this.reverse ? lowHz : highHz
    this.spaceHz = this.reverse ? highHz : lowHz
    const n = Math.round(this.bitSamples)
    this.mark = new Correlator(this.markHz, this.rate, n)
    this.space = new Correlator(this.spaceHz, this.rate, n)
    this.idle = true; this.prevD = 0; this.bits = []
  }

  push(samples: Float32Array, rate: number) {
    if (rate !== this.rate || !this.collector) this.setRate(rate)
    this.collector!.push(samples)
    const m = this.mark, s = this.space
    if (!m || !s) return
    for (let i = 0; i < samples.length; i++) {
      // Run DELAY samples behind the tone finder so the first characters are not lost.
      const x = this.delay[this.dpos]
      this.delay[this.dpos] = samples[i]
      this.dpos = (this.dpos + 1) % DELAY
      const d = m.step(x) - s.step(x)
      if (this.idle) {
        if (this.prevD > 0 && d <= 0) {            // mark → space: start bit began half a bit ago
          this.idle = false
          this.t = 0
          this.bits = []
          this.nextBit = this.bitSamples / 2       // filter peaks here for the start bit itself
        }
      } else {
        this.t++
        if (this.t >= this.nextBit) {
          this.bits.push(d > 0 ? 1 : 0)
          this.nextBit += this.bitSamples
          if (this.bits.length === 7) this.finishChar()
        }
      }
      this.prevD = d
    }
  }

  private finishChar() {
    const b = this.bits
    this.idle = true
    this.prevD = 0
    if (b[0] !== 0 || b[6] !== 1) return           // framing error: not a real character
    let code = 0
    for (let k = 0; k < 5; k++) code |= b[1 + k] << k
    if (code === 27) { this.figs = true; return }
    if (code === 31) { this.figs = false; return }
    const ch = (this.figs ? FIGS : LTRS)[code]
    if (code === 4) this.figs = this.figs && false     // UOS: many stations drop to letters on space
    if (ch) this.onText(ch)
  }
}
