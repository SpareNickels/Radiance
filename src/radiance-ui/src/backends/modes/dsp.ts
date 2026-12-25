// Small DSP helpers shared by the narrowband decoders (CW, RTTY, PSK31, WEFAX, SSTV).
// Imports use explicit .ts extensions so the decoders can also be run under plain Node for tests.

/** In-place radix-2 complex FFT. re/im length must be a power of two. */
export function fft(re: Float32Array | Float64Array, im: Float32Array | Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { const tr = re[i]; re[i] = re[j]; re[j] = tr; const ti = im[i]; im[i] = im[j]; im[j] = ti }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len
    const wr = Math.cos(ang), wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = i + k + len / 2
        const xr = re[b] * cr - im[b] * ci
        const xi = re[b] * ci + im[b] * cr
        re[b] = re[a] - xr; im[b] = im[a] - xi
        re[a] += xr; im[a] += xi
        const t = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = t
      }
    }
  }
}

/** Power spectrum (|X|²) of a real block, Hann-windowed. Returns bins 0..n/2. */
export function powerSpectrum(block: Float32Array): Float32Array {
  const n = block.length
  const re = new Float64Array(n), im = new Float64Array(n)
  for (let i = 0; i < n; i++) re[i] = block[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)))
  fft(re, im)
  const out = new Float32Array(n / 2 + 1)
  for (let i = 0; i < out.length; i++) out[i] = re[i] * re[i] + im[i] * im[i]
  return out
}

export interface Peak { hz: number; power: number; noise: number }

/** Strongest spectral peak in [loHz, hiHz], interpolated, plus the median power as a noise reference. */
export function findPeak(spec: Float32Array, rate: number, loHz: number, hiHz: number): Peak {
  const n = (spec.length - 1) * 2
  const binHz = rate / n
  const lo = Math.max(2, Math.floor(loHz / binHz)), hi = Math.min(spec.length - 3, Math.ceil(hiHz / binHz))
  let best = lo
  const vals: number[] = []
  for (let i = lo; i <= hi; i++) { vals.push(spec[i]); if (spec[i] > spec[best]) best = i }
  vals.sort((a, b) => a - b)
  const noise = vals[vals.length >> 1] || 1e-20
  // Parabolic interpolation on log power for sub-bin accuracy.
  const a = Math.log(spec[best - 1] + 1e-30), b = Math.log(spec[best] + 1e-30), c = Math.log(spec[best + 1] + 1e-30)
  const d = a - 2 * b + c
  const off = d === 0 ? 0 : 0.5 * (a - c) / d
  return { hz: (best + Math.max(-0.5, Math.min(0.5, off))) * binHz, power: spec[best], noise }
}

/** Collects samples and calls back with fixed-size blocks (50 % overlap optional). */
export class BlockCollector {
  private buf: Float32Array
  private fill = 0
  private size: number
  private hop: number
  private onBlock: (b: Float32Array) => void
  constructor(size: number, hop: number, onBlock: (b: Float32Array) => void) {
    this.size = size; this.hop = hop; this.onBlock = onBlock
    this.buf = new Float32Array(size)
  }
  push(samples: Float32Array) {
    for (let i = 0; i < samples.length; i++) {
      this.buf[this.fill++] = samples[i]
      if (this.fill === this.size) {
        this.onBlock(this.buf)
        this.buf.copyWithin(0, this.hop)
        this.fill = this.size - this.hop
      }
    }
  }
  reset() { this.fill = 0 }
}

/** One-pole low-pass. */
export class OnePole {
  y = 0
  a: number
  constructor(a: number) { this.a = a }
  static fromCutoff(fc: number, rate: number) { return new OnePole(1 - Math.exp(-2 * Math.PI * fc / rate)) }
  step(x: number) { this.y += this.a * (x - this.y); return this.y }
  reset() { this.y = 0 }
}

/** FM demodulator for audio-FSK image modes: mix to baseband around `centerHz`, low-pass, take the phase step. */
export class FmDemod {
  private w: number
  private phase = 0
  private rate: number
  private centerHz: number
  private lpI: OnePole[]
  private lpQ: OnePole[]
  private pI = 0
  private pQ = 0
  private last: number
  constructor(centerHz: number, rate: number, cutoffHz = 900) {
    this.centerHz = centerHz; this.rate = rate; this.last = centerHz
    this.w = 2 * Math.PI * centerHz / rate
    // Four cascaded poles: the mixing image at ~2×center must be well below the signal or it biases the phase step.
    this.lpI = [0, 1, 2, 3].map(() => OnePole.fromCutoff(cutoffHz * 1.6, rate))
    this.lpQ = [0, 1, 2, 3].map(() => OnePole.fromCutoff(cutoffHz * 1.6, rate))
  }
  /** Instantaneous frequency in Hz (clamped to center ± 1000 Hz). */
  step(x: number): number {
    this.phase += this.w
    if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI
    let I = x * Math.cos(this.phase), Q = -x * Math.sin(this.phase)
    for (let k = 0; k < 4; k++) { I = this.lpI[k].step(I); Q = this.lpQ[k].step(Q) }
    const mag = I * I + Q * Q
    if (mag > 1e-14) {
      const dphi = Math.atan2(Q * this.pI - I * this.pQ, I * this.pI + Q * this.pQ)
      this.last = Math.max(this.centerHz - 1000, Math.min(this.centerHz + 1000, this.centerHz + dphi * this.rate / (2 * Math.PI)))
    }
    this.pI = I; this.pQ = Q
    return this.last
  }
}
