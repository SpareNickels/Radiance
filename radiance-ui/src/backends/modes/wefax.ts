// WEFAX (HF weather fax) decoder: 120 LPM, IOC 576 ⇒ 1809 pixels per line, FM on a 1900 Hz subcarrier
// (black 1500 Hz … white 2300 Hz). Tune USB 1.9 kHz BELOW the published carrier frequency.
//
// Line sync: every transmission opens with phasing lines (a short white pulse on a black line).
// Locking to those aligns the picture; without them, use nudge() to center it by eye.

import { FmDemod } from './dsp.ts'

export const WEFAX_WIDTH = 1809

export interface WefaxInfo { state: 'idle' | 'syncing' | 'receiving'; lines: number; lpm: number }

export class WefaxDecoder {
  /** Lines per minute: 120 (standard), 60 or 90 are also in use. */
  lpm = 120
  /** Wait for phasing lines before drawing (true), or draw immediately (false). */
  autoSync = true
  /** Receiver/sender clock difference in parts per million (positive = stretch the line). */
  slantPpm = 0

  private rate = 12000
  private demod: FmDemod | null = null
  private running = false
  private synced = false
  private lines = 0
  private pos = 0                     // samples into the current line (negative = skipping)
  private sum = new Float64Array(WEFAX_WIDTH)
  private cnt = new Uint16Array(WEFAX_WIDTH)
  private phasingRun = 0
  private phasingStart: number[] = []
  private onLine: (gray: Uint8ClampedArray, y: number) => void
  private onInfo: (i: WefaxInfo) => void

  constructor(onLine: (gray: Uint8ClampedArray, y: number) => void, onInfo: (i: WefaxInfo) => void = () => {}) {
    this.onLine = onLine
    this.onInfo = onInfo
  }

  start() {
    this.running = true; this.synced = !this.autoSync; this.lines = 0; this.pos = 0
    this.sum.fill(0); this.cnt.fill(0); this.phasingRun = 0; this.phasingStart = []
    this.info()
  }
  stop() { this.running = false; this.info() }
  isRunning() { return this.running }

  /** Shift the line start by `px` pixels (positive = later). */
  nudge(px: number) { this.pos -= px * this.lineSamples() / WEFAX_WIDTH }

  private lineSamples() { return this.rate * 60 / this.lpm * (1 + this.slantPpm * 1e-6) }

  private info() {
    this.onInfo({ state: !this.running ? 'idle' : this.synced ? 'receiving' : 'syncing', lines: this.lines, lpm: this.lpm })
  }

  push(samples: Float32Array, rate: number) {
    if (!this.demod || rate !== this.rate) { this.rate = rate; this.demod = new FmDemod(1900, rate, 900) }
    if (!this.running) return
    const ls = this.lineSamples()
    for (let i = 0; i < samples.length; i++) {
      const f = this.demod.step(samples[i])
      if (this.pos >= 0) {
        const px = Math.min(WEFAX_WIDTH - 1, Math.floor(this.pos / ls * WEFAX_WIDTH))
        this.sum[px] += f; this.cnt[px]++
      }
      this.pos++
      if (this.pos >= ls) { this.pos -= ls; this.finishLine() }
    }
  }

  private finishLine() {
    const line = new Uint8ClampedArray(WEFAX_WIDTH)
    let last = 128
    for (let x = 0; x < WEFAX_WIDTH; x++) {
      if (this.cnt[x]) last = Math.round(255 * (this.sum[x] / this.cnt[x] - 1500) / 800)
      line[x] = last
    }
    this.sum.fill(0); this.cnt.fill(0)

    if (!this.synced) {
      this.checkPhasing(line)
      this.info()
      return
    }
    this.onLine(line, this.lines++)
    if (this.lines % 5 === 0) this.info()
  }

  /** A phasing line is almost all black with one short white pulse (2.5 % of the line). */
  private checkPhasing(line: Uint8ClampedArray) {
    let white = 0, dark = 0
    for (let x = 0; x < WEFAX_WIDTH; x++) { if (line[x] > 170) white++; else if (line[x] < 85) dark++ }
    const isPhasing = white >= WEFAX_WIDTH * 0.01 && white <= WEFAX_WIDTH * 0.1 && dark >= WEFAX_WIDTH * 0.85
    if (isPhasing) {
      // Column where the white run starts (circular: it may wrap around the line edge).
      let start = -1
      for (let x = 0; x < WEFAX_WIDTH; x++) {
        const prev = line[(x + WEFAX_WIDTH - 1) % WEFAX_WIDTH]
        if (line[x] > 170 && prev <= 170) { start = x; break }
      }
      if (start >= 0) { this.phasingStart.push(start); this.phasingRun++ }
      return
    }
    // The phasing block just ended (or never started): lock if there were enough lines.
    if (this.phasingRun >= 4) {
      const s = this.phasingStart.slice(-this.phasingRun).sort((a, b) => a - b)
      const med = s[s.length >> 1]
      this.pos = -med * this.lineSamples() / WEFAX_WIDTH           // next line starts at the pulse
      this.synced = true
      this.lines = 0
      return
    }
    this.phasingRun = 0; this.phasingStart = []
  }
}
