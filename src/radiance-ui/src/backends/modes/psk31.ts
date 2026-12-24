// BPSK31 decoder: 31.25 baud differential BPSK, varicode text.
//
//  1. Find the carrier (strongest narrow peak, 300–2800 Hz) and mix to baseband.
//  2. Integrate-and-dump to 16 slots per symbol. A raised-cosine BPSK signal dips to zero at
//     every phase reversal, so the slot with the lowest average magnitude is the symbol edge.
//  3. Sample mid-symbol. A phase change is a 0, no change is a 1. A Costas-style loop tracks drift.
//  4. "00" ends a varicode character.

import { BlockCollector, findPeak, powerSpectrum } from './dsp.ts'
import { VARICODE_DECODE } from './varicode.ts'

const SLOTS = 16
const DELAY = 8192

export interface PskInfo { carrierHz: number; locked: boolean; quality: number }

export class Psk31Decoder {
  baud = 31.25
  /** Force the carrier instead of auto-detecting (Hz). 0 = auto. */
  fixedHz = 0

  private rate = 12000
  private collector: BlockCollector | null = null
  private delay = new Float32Array(DELAY)
  private dpos = 0

  private carrierHz = 0
  private phase = 0
  private w = 0                       // rad/sample (nominal)
  private fineW = 0                   // loop correction, rad/sample
  private slotLen = 24
  private slotN = 0
  private accI = 0
  private accQ = 0
  private slot = 0                    // 0..SLOTS-1 within the current symbol window
  private mags = new Float32Array(SLOTS).fill(1)
  private zs: [number, number][] = [] // recent slot values (I,Q)
  private prev: [number, number] = [0, 0]
  private bits = ''
  private quality = 0
  private onText: (s: string) => void
  private onInfo: (i: PskInfo) => void

  constructor(onText: (s: string) => void, onInfo: (i: PskInfo) => void = () => {}) {
    this.onText = onText
    this.onInfo = onInfo
  }

  reset() {
    this.carrierHz = 0; this.phase = 0; this.fineW = 0; this.bits = ''; this.prev = [0, 0]
    this.mags.fill(1); this.zs = []; this.collector?.reset()
  }

  private setRate(rate: number) {
    this.rate = rate
    this.slotLen = Math.max(1, Math.round(rate / this.baud / SLOTS))
    this.collector = new BlockCollector(4096, 2048, b => this.retune(b))
  }

  private retune(block: Float32Array) {
    if (this.fixedHz > 0) { this.setCarrier(this.fixedHz); return }
    // Idle PSK31 (continuous reversals) has no carrier line, only sidebands. Squaring removes the
    // BPSK modulation and leaves a clean line at twice the carrier.
    const sq = new Float32Array(block.length)
    for (let i = 0; i < sq.length; i++) sq[i] = block[i] * block[i]
    const pk = findPeak(powerSpectrum(sq), this.rate, 600, 5600)
    pk.hz /= 2
    const strong = pk.power > pk.noise * 40
    if (strong && (this.carrierHz === 0 || Math.abs(pk.hz - this.carrierHz) > 20)) this.setCarrier(pk.hz)
    this.onInfo({ carrierHz: Math.round(this.carrierHz), locked: strong && this.carrierHz > 0, quality: this.quality })
  }

  private setCarrier(hz: number) {
    this.carrierHz = hz
    this.w = 2 * Math.PI * hz / this.rate
    this.fineW = 0
  }

  push(samples: Float32Array, rate: number) {
    if (rate !== this.rate || !this.collector) this.setRate(rate)
    this.collector!.push(samples)
    for (let i = 0; i < samples.length; i++) {
      const x = this.delay[this.dpos]
      this.delay[this.dpos] = samples[i]
      this.dpos = (this.dpos + 1) % DELAY
      if (this.carrierHz === 0) continue
      this.phase += this.w + this.fineW
      if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI
      this.accI += x * Math.cos(this.phase)
      this.accQ -= x * Math.sin(this.phase)
      if (++this.slotN >= this.slotLen) { this.slotN = 0; this.onSlot(this.accI, this.accQ); this.accI = 0; this.accQ = 0 }
    }
  }

  private onSlot(i: number, q: number) {
    const m = Math.hypot(i, q)
    this.zs.push([i, q])
    if (this.zs.length > 3) this.zs.shift()
    this.mags[this.slot] += (m - this.mags[this.slot]) * 0.02

    // The symbol edge is the quietest slot; the decision is taken at the center of the symbol,
    // i.e. SLOTS/2 slots after it.  `this.slot` counts slots since an arbitrary origin.
    let edge = 0
    for (let k = 1; k < SLOTS; k++) if (this.mags[k] < this.mags[edge]) edge = k
    const center = (edge + SLOTS / 2 + 1) % SLOTS     // +1: the 3-slot window ends one slot after its center
    if (this.slot === center && this.zs.length === 3) this.onSymbol()
    this.slot = (this.slot + 1) % SLOTS
  }

  private onSymbol() {
    // Average the three slots around the center (a cheap matched filter).
    let zi = 0, zq = 0
    for (const [a, b] of this.zs) { zi += a; zq += b }
    const [pi, pq] = this.prev
    const dot = zi * pi + zq * pq                      // Re(z · conj(prev))
    const mag = Math.hypot(zi, zq)
    this.prev = [zi, zq]
    if (mag < 1e-9) return
    // Costas error: angle of z relative to the nearest of 0/π.
    const sign = zi >= 0 ? 1 : -1
    const err = (zq * sign) / mag
    this.phase += 0.08 * err
    this.fineW = Math.max(-0.02, Math.min(0.02, this.fineW + 0.0008 * err * (2 * Math.PI) / (this.rate / this.baud) * 8))
    this.quality += (Math.min(1, Math.abs(dot) / (mag * Math.hypot(pi, pq) + 1e-12)) - this.quality) * 0.05

    this.bits += dot > 0 ? '1' : '0'
    if (this.bits.endsWith('00')) {
      const code = this.bits.slice(0, -2)
      this.bits = ''
      if (code) this.onText(VARICODE_DECODE.get(code) ?? '')
    } else if (this.bits.length > 14) {
      this.bits = ''                                   // lost sync: no valid code is this long
    }
  }
}
