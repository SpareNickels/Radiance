// Listening-side audio clean-up for a remote receiver: noise blanker, auto-notch, manual notch and
// noise reduction. It runs on the audio that is played, after the sample tap, so decoders still
// see the untouched signal.
//
//   NB          impulse blanker: a sample far above the running level is replaced by a decaying hold
//   Auto-notch  NLMS adaptive line canceller: tones are predictable from their own past, speech
//               and noise are not, so subtracting the prediction removes steady carriers/heterodynes
//   Notch       fixed biquad notch at a chosen audio pitch
//   NR          the same adaptive filter, keeping the prediction: correlated content (voice, CW)
//               passes, uncorrelated hiss does not
//
// Cost is a few hundred multiply-adds per sample at 12 kHz, well within a main-thread budget.

export interface FxConfig {
  nb: boolean;        nbLevel: number         // 0..1, higher blanks more
  autoNotch: boolean
  notchAudioHz: number | null                 // manual notch pitch in the audio, or none
  nr: boolean;        nrLevel: number         // 0..1, higher removes more
}

export const FX_OFF: FxConfig = { nb: false, nbLevel: 0.5, autoNotch: false, notchAudioHz: null, nr: false, nrLevel: 0.6 }

const MASK = 255                              // history ring: 256 samples, enough for taps + delay

/** Normalized LMS predictor over the past `taps` samples, skipping the most recent `delay`. */
class Nlms {
  private w: Float32Array
  private h = new Float32Array(MASK + 1)
  private n = 0
  private pow = 0
  private taps: number
  private delay: number
  mu: number
  private leak: number
  constructor(taps: number, delay: number, mu: number, leak = 1e-4) {
    this.taps = taps; this.delay = delay; this.mu = mu; this.leak = leak
    this.w = new Float32Array(taps)
  }
  reset() { this.w.fill(0); this.h.fill(0); this.n = 0; this.pow = 0 }
  /** Returns the prediction of x; the residual is x minus it. */
  step(x: number): number {
    const { w, h, taps, delay } = this
    const n = this.n
    this.pow += h[(n - delay) & MASK] ** 2 - h[(n - delay - taps) & MASK] ** 2
    if (this.pow < 0) this.pow = 0
    let y = 0
    for (let k = 0; k < taps; k++) y += w[k] * h[(n - delay - k) & MASK]
    const e = x - y
    const g = this.mu * e / (this.pow + 1e-6)
    const keep = 1 - this.leak
    for (let k = 0; k < taps; k++) w[k] = w[k] * keep + g * h[(n - delay - k) & MASK]
    h[n & MASK] = x
    this.n = n + 1
    return y
  }
}

export class AudioFx {
  private cfg: FxConfig = { ...FX_OFF }
  private rate = 0

  // noise blanker
  private env = 0
  private held = 0
  private blankLeft = 0
  private run = 0                    // impulses seen back to back
  private warm = 0                   // samples left before blanking starts

  // notch (direct form I)
  private b0 = 1; private b1 = 0; private b2 = 1
  private a1 = 0; private a2 = 0
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0
  private notchSet: number | null = null

  private autoNotch = new Nlms(64, 16, 0.02)
  private nr = new Nlms(96, 2, 0.02)

  get active(): boolean {
    const c = this.cfg
    return c.nb || c.autoNotch || c.nr || c.notchAudioHz !== null
  }

  set(next: FxConfig) {
    const was = this.cfg
    this.cfg = next
    if (next.autoNotch && !was.autoNotch) this.autoNotch.reset()
    if (next.nr && !was.nr) this.nr.reset()
    if (next.nb && !was.nb) { this.env = 0; this.blankLeft = 0; this.run = 0; this.warm = 2400 }
    this.nr.mu = 0.004 + next.nrLevel * 0.05
    this.notchSet = null                       // recompute coefficients on the next chunk
  }

  reset() {
    this.autoNotch.reset(); this.nr.reset()
    this.env = 0; this.held = 0; this.blankLeft = 0; this.run = 0; this.warm = 2400
    this.x1 = this.x2 = this.y1 = this.y2 = 0
  }

  private design(hz: number) {
    const w0 = 2 * Math.PI * hz / this.rate
    const alpha = Math.sin(w0) / (2 * 18)       // Q = 18: about 40 Hz wide at 700 Hz
    const a0 = 1 + alpha
    const c = Math.cos(w0)
    this.b0 = 1 / a0; this.b1 = -2 * c / a0; this.b2 = 1 / a0
    this.a1 = -2 * c / a0; this.a2 = (1 - alpha) / a0
    this.notchSet = hz
  }

  /** Cleans the chunk in place. */
  process(buf: Float32Array, rate: number) {
    const c = this.cfg
    if (rate !== this.rate) { this.rate = rate; this.notchSet = null }
    const notch = c.notchAudioHz !== null && c.notchAudioHz > 20 && c.notchAudioHz < rate / 2 - 50 ? c.notchAudioHz : null
    if (notch !== null && this.notchSet !== notch) this.design(notch)

    const mixNr = 0.5 + 0.5 * c.nrLevel
    const thrK = 8 - c.nbLevel * 6               // blank above this many times the running level
    for (let i = 0; i < buf.length; i++) {
      let x = buf[i]

      if (c.nb) {
        const a = Math.abs(x)
        if (this.warm > 0) { this.warm--; this.env += (a - this.env) * 0.01; this.held = x }      // learn the level first
        else if (this.blankLeft > 0) { this.blankLeft--; x = this.held *= 0.9 }
        else if (a > this.env * thrK && this.run < 24) { this.run++; this.blankLeft = 3; x = this.held *= 0.9 }
        else {
          // Not an impulse: a burst this long is the signal getting louder, so follow it.
          this.run = 0
          this.env += (a - this.env) * (a > this.env * thrK ? 0.2 : 0.001)
          this.held = x
        }
      }

      if (c.autoNotch) x -= this.autoNotch.step(x)

      if (notch !== null) {
        const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2
        this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y
        x = y
      }

      if (c.nr) x = x * (1 - mixNr) + this.nr.step(x) * mixNr

      buf[i] = x
    }
  }
}

export const audioFx = new AudioFx()
