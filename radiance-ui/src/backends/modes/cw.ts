// CW (Morse) decoder.
//
//  1. Find the keyed tone: FFT peak in 300–1200 Hz, re-checked twice a second.
//  2. Mix it to baseband, low-pass, take the envelope.
//  3. Adaptive threshold between the noise floor and the recent peak.
//  4. Classify key-down times as dit/dah and gaps as intra-character / character / word,
//     with the dit length (⇒ WPM) tracked as it goes.

import { BlockCollector, OnePole, findPeak, powerSpectrum } from './dsp.ts'

const MORSE: Record<string, string> = {
  '.-': 'A', '-...': 'B', '-.-.': 'C', '-..': 'D', '.': 'E', '..-.': 'F', '--.': 'G', '....': 'H', '..': 'I',
  '.---': 'J', '-.-': 'K', '.-..': 'L', '--': 'M', '-.': 'N', '---': 'O', '.--.': 'P', '--.-': 'Q', '.-.': 'R',
  '...': 'S', '-': 'T', '..-': 'U', '...-': 'V', '.--': 'W', '-..-': 'X', '-.--': 'Y', '--..': 'Z',
  '-----': '0', '.----': '1', '..---': '2', '...--': '3', '....-': '4', '.....': '5', '-....': '6', '--...': '7',
  '---..': '8', '----.': '9', '.-.-.-': '.', '--..--': ',', '..--..': '?', '.----.': "'", '-.-.--': '!', '-..-.': '/',
  '-.--.': '(', '-.--.-': ')', '.-...': '&', '---...': ':', '-.-.-.': ';', '-...-': '=', '.-.-.': '+', '-....-': '-',
  '..--.-': '_', '.-..-.': '"', '...-..-': '$', '.--.-.': '@', '...-.-': '<SK>', '-.-.-': '<KA>', '.-.-': '\n',
}

const DELAY = 6144

export interface CwInfo { toneHz: number; wpm: number; level: number; locked: boolean }

export class CwDecoder {
  private rate = 12000
  private toneHz = 0
  private phase = 0
  private lpI = new OnePole(0.01)
  private lpQ = new OnePole(0.01)
  private envLp = new OnePole(0.01)
  private collector: BlockCollector | null = null
  private delay = new Float32Array(DELAY)
  private dpos = 0
  private warm = 0
  private nEl = 0

  // Envelope tracking
  private noise = 0
  private peak = 0
  private keyDown = false
  private runSamples = 0
  private ditMs = 60
  private symbol = ''
  private sinceLast = 0
  private emittedSpace = true

  // Decimated decision clock
  private decim = 12
  private decimCount = 0

  private onText: (s: string) => void
  private onInfo: (i: CwInfo) => void

  constructor(onText: (s: string) => void, onInfo: (i: CwInfo) => void = () => {}) {
    this.onText = onText
    this.onInfo = onInfo
  }

  reset() {
    this.toneHz = 0; this.phase = 0; this.noise = 0; this.peak = 0
    this.keyDown = false; this.runSamples = 0; this.symbol = ''; this.sinceLast = 0
    this.emittedSpace = true; this.warm = 0; this.nEl = 0; this.collector?.reset()
  }

  private setRate(rate: number) {
    this.rate = rate
    this.decim = Math.max(1, Math.round(rate / 1000))        // decisions at ~1 kHz
    this.lpI = OnePole.fromCutoff(70, rate)
    this.lpQ = OnePole.fromCutoff(70, rate)
    this.envLp = OnePole.fromCutoff(90, rate)
    this.collector = new BlockCollector(4096, 2048, b => this.retune(b))
  }

  private retune(block: Float32Array) {
    const pk = findPeak(powerSpectrum(block), this.rate, 300, 1200)
    const strong = pk.power > pk.noise * 30
    if (strong && (this.toneHz === 0 || Math.abs(pk.hz - this.toneHz) > 25)) this.toneHz = pk.hz
    this.onInfo({
      toneHz: Math.round(this.toneHz), wpm: Math.round(1200 / this.ditMs),
      level: this.peak > 0 ? Math.min(1, this.peak) : 0, locked: this.toneHz > 0 && strong,
    })
  }

  push(samples: Float32Array, rate: number) {
    if (rate !== this.rate || !this.collector) this.setRate(rate)
    this.collector!.push(samples)

    // The envelope path runs DELAY samples behind the tone finder, so the tone is already known
    // when the first dit arrives (otherwise the start of a transmission is lost).
    for (let i = 0; i < samples.length; i++) {
      const slot = this.dpos
      const s = this.delay[slot]
      this.delay[slot] = samples[i]
      this.dpos = (slot + 1) % DELAY
      if (this.toneHz === 0) continue
      const w = 2 * Math.PI * this.toneHz / this.rate
      const iq = this.lpI.step(s * Math.cos(this.phase))
      const qq = this.lpQ.step(s * -Math.sin(this.phase))
      this.phase += w
      if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI
      const env = this.envLp.step(Math.hypot(iq, qq))
      if (++this.decimCount >= this.decim) { this.decimCount = 0; this.decide(env) }
    }
  }

  /** Called once per millisecond with the envelope. */
  private decide(env: number) {
    // Noise floor follows the minimum slowly; peak follows the maximum and decays.
    this.noise = this.noise === 0 ? env : env < this.noise ? this.noise + (env - this.noise) * 0.05 : this.noise + (env - this.noise) * 0.0004
    this.peak = env > this.peak ? this.peak + (env - this.peak) * 0.2 : this.peak + (env - this.peak) * 0.0006
    if (this.warm < 150) { this.warm++; this.noise = env; this.peak = env; return }   // let the filters settle
    const span = this.peak - this.noise
    const usable = span > this.noise * 3 && span > 1e-5
    const hi = this.noise + span * 0.5, lo = this.noise + span * 0.3     // hysteresis
    const down = usable && (this.keyDown ? env > lo : env > hi)

    this.runSamples++                                                   // 1 sample == 1 ms here
    if (down !== this.keyDown) {
      const ms = this.runSamples
      if (this.keyDown) this.onTone(ms)
      else this.onGap(ms)
      this.keyDown = down
      this.runSamples = 0
      this.sinceLast = 0
      return
    }
    if (!this.keyDown) {
      this.sinceLast++
      // Gap long enough with the key up: flush the character, then a word space.
      if (this.symbol && this.sinceLast > this.ditMs * 2.4) this.flushChar()
      if (!this.emittedSpace && this.sinceLast > this.ditMs * 6) { this.onText(' '); this.emittedSpace = true }
    }
  }

  private onTone(ms: number) {
    if (ms < 12) return                                                 // glitch
    const dah = ms > this.ditMs * 2
    this.symbol += dah ? '-' : '.'
    // Track the dit length from whichever element we just saw.
    const estimate = dah ? ms / 3 : ms
    if (estimate > 24 && estimate < 240) this.nEl++
      this.ditMs += (estimate - this.ditMs) * Math.max(0.2, 1 / (this.nEl + 0.5))
    if (this.symbol.length > 8) this.flushChar()
  }

  private onGap(ms: number) {
    if (ms > this.ditMs * 2 && this.symbol) this.flushChar()
  }

  private flushChar() {
    const ch = MORSE[this.symbol]
    this.symbol = ''
    this.emittedSpace = false
    this.onText(ch ?? '·')
  }
}
