// Turns the audio stream into the numbers classify.ts looks at. Pure (no DOM), so tests can feed it synthetic audio.
// Imports use explicit .ts extensions so it also runs under plain Node.

import { fft } from '../modes/dsp.ts'
import { findNarrowPeaks, passband, type Features } from './classify.ts'

const N = 1024            // FFT size: about 12 Hz per bin at 12 kHz
const HOP = 256           // about 47 frames a second
const KEEP_AVG = 47 * 3   // frames averaged into the spectrum (about 3 s: longer than FT8's pause between slots)
const KEEP_TONE = 47 * 4  // 4 s of per-frame history
const SLOW_SEC = 60

export class FeatureExtractor {
  private buf = new Float32Array(N)
  private fill = 0
  private rate = 12000
  private hann = new Float64Array(N).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)))
  private spec: Float32Array[] = []                 // newest last
  private env: number[] = []
  private tone: number[] = []
  private frames: Float32Array[] = []               // power spectra of the last 4 s, for per-peak envelopes
  private slow: number[] = []
  private slowAcc = 0
  private slowCount = 0
  private slowAt = 0
  private lastMs = 0
  /** Called with every power spectrum frame (for the audio spectrogram). */
  onFrame: ((p: Float32Array, binHz: number) => void) | null = null

  reset() {
    this.fill = 0; this.spec = []; this.env = []; this.tone = []; this.frames = []; this.slow = []; this.slowAcc = 0; this.slowCount = 0; this.slowAt = 0
  }

  /** Add audio. `nowMs` is the UTC time of the end of this chunk. */
  push(x: Float32Array, rate: number, nowMs: number) {
    if (rate !== this.rate) { this.rate = rate; this.reset() }
    this.lastMs = nowMs
    const startMs = nowMs - x.length / rate * 1000
    for (let i = 0; i < x.length; i++) {
      this.buf[this.fill++] = x[i]
      if (this.fill === N) {
        this.frame(startMs + (i + 1) / rate * 1000)
        this.buf.copyWithin(0, HOP); this.fill = N - HOP
      }
    }
  }

  private frame(ms: number) {
    const re = new Float64Array(N), im = new Float64Array(N)
    for (let i = 0; i < N; i++) re[i] = this.buf[i] * this.hann[i]
    fft(re, im)
    const p = new Float32Array(N / 2 + 1)
    for (let i = 0; i < p.length; i++) p[i] = re[i] * re[i] + im[i] * im[i]
    const binHz = this.rate / N, lo = Math.ceil(300 / binHz), hi = Math.floor(3000 / binHz)
    let tot = 0, best = lo
    for (let i = lo; i <= hi; i++) { tot += p[i]; if (p[i] > p[best]) best = i }
    this.onFrame?.(p, binHz)
    this.spec.push(p); if (this.spec.length > KEEP_AVG) this.spec.shift()
    this.frames.push(p); if (this.frames.length > KEEP_TONE) this.frames.shift()
    this.env.push(tot); if (this.env.length > KEEP_TONE) this.env.shift()
    // A tone counts when its bin holds a good share of the band's energy.
    this.tone.push(p[best] * 4 > tot && tot > 0 ? best * binHz : 0); if (this.tone.length > KEEP_TONE) this.tone.shift()
    // Slow envelope: one value per 0.1 s.
    this.slowAcc += tot; this.slowCount++
    const frameRate = this.rate / HOP
    if (this.slowCount >= frameRate * 0.1) {
      this.slow.push(this.slowAcc / this.slowCount); this.slowAcc = 0; this.slowCount = 0; this.slowAt = ms
      if (this.slow.length > SLOW_SEC * 10) this.slow.shift()
    }
  }

  /** The features of the last few seconds, or null before there is enough audio. */
  snapshot(): Features | null {
    if (this.spec.length < KEEP_AVG || this.env.length < 120) return null
    const binHz = this.rate / N, half = N / 2 + 1
    const avg = new Float32Array(half)
    for (const s of this.spec) for (let i = 0; i < half; i++) avg[i] += s[i] / this.spec.length
    const pb = passband(avg, binHz)
    const { peaks } = findNarrowPeaks(avg, binHz, Math.max(200, pb.loHz), Math.min(3600, pb.hiHz))
    const at = (hz: number) => Math.round(hz / binHz)
    const trace = (hz: number) => {
      const c = at(hz), out = new Float32Array(this.frames.length)
      for (let f = 0; f < this.frames.length; f++) { const s = this.frames[f]; out[f] = s[c - 1] + s[c] + s[c + 1] }
      return out
    }
    return {
      binHz, frameRate: this.rate / HOP, avg, env: Float32Array.from(this.env),
      peakEnv: peaks[0] ? trace(peaks[0].hz) : new Float32Array(this.frames.length),
      peak2Env: peaks[1] ? trace(peaks[1].hz) : null,
      tone: Float32Array.from(this.tone), slow: Float32Array.from(this.slow), slowEndMs: this.slowAt || this.lastMs, peaks,
    }
  }
}
