// A pretend web receiver. It answers to the same calls as a KiwiSDR session, so the waterfall, tuner, meter and decoders
// work on it unchanged, but everything is made up here from stations.ts and nothing goes over the network.

import type { WebCallbacks, WebTune } from '../web/webTypes'
import { STATIONS, type Station, type Tone } from './stations'

const RATE = 12000
const BAND_KHZ = 30000
const BINS = 1024
const MAX_ZOOM = 14
const FLOOR_DBM = -112
const nowSec = () => Date.now() / 1000

/** How loud a station is next to the others, from its strength. */
const level = (s: Station) => Math.pow(10, (s.dbm + 72) / 40)

export class DemoSession {
  private cb: WebCallbacks
  private tune: WebTune = { mod: 'usb', freqKHz: 14074, lowCut: 300, highCut: 2700 }
  private zoom = 8
  private cfKHz = 14074
  private timers: ReturnType<typeof setInterval>[] = []
  private made = 0                                 // audio samples produced so far
  private startedAt = 0
  private seq = 0
  private phases = new Map<string, number>()
  private noise = { low: 0, high: 0 }

  constructor(cb: WebCallbacks) { this.cb = cb }

  connect(tune: WebTune, zoom: number, cfKHz: number) {
    this.tune = tune; this.zoom = zoom; this.cfKHz = cfKHz
    this.startedAt = nowSec()
    this.cb.onInfo({ maxFreqKHz: BAND_KHZ, sampleRate: RATE, wfCal: 0, zoomMax: MAX_ZOOM })
    this.cb.onDetails?.({ name: 'Demo radio', location: 'Simulated', antenna: 'Imaginary', audioRateHz: RATE })
    this.cb.onStatus('open')
    this.timers = [setInterval(() => this.audio(), 50), setInterval(() => this.picture(), 100), setInterval(() => this.meter(), 200)]
  }

  disconnect() {
    this.timers.forEach(clearInterval)
    this.timers = []
    this.cb.onStatus('closed')
  }

  setTune(t: WebTune) { this.tune = t }
  setView(zoom: number, cfKHz: number) { this.zoom = Math.max(0, Math.min(MAX_ZOOM, Math.round(zoom))); this.cfKHz = cfKHz }
  setAgc() {}

  private get am() { return this.tune.mod === 'am' || this.tune.mod === 'nbfm' }

  /** What the ear would get from this station at time `t`: tones as audio frequencies, after the filter. */
  private heard(s: Station, t: number): Tone[] {
    const dial = this.tune.freqKHz * 1000, { lowCut, highCut } = this.tune
    const inside = (hz: number) => hz - dial >= lowCut && hz - dial <= highCut
    if (s.carrierHz !== undefined) {
      // AM listening follows the programme; on a sideband, the carrier itself is heard as a whistle.
      if (!inside(s.carrierHz)) return []
      if (this.am) return s.tones(t)
      return [{ hz: Math.abs(s.carrierHz - dial), amp: 0.35 }, ...s.tones(t).map(x => ({ hz: Math.abs(s.carrierHz! + x.hz - dial), amp: x.amp * 0.5 }))]
    }
    return s.tones(t).filter(x => inside(x.hz)).map(x => ({ hz: Math.abs(x.hz - dial), amp: x.amp }))
  }

  private audio() {
    // Keep to the clock, as a real receiver would; after a sleeping tab, carry on from now rather than catch up.
    const due = Math.floor((nowSec() - this.startedAt) * RATE)
    if (due - this.made > RATE * 2) this.made = due - RATE / 10
    const n = due - this.made
    if (n <= 0) return
    const out = new Float32Array(n)
    const width = Math.max(100, this.tune.highCut - this.tune.lowCut)
    // Static: white noise through two one-pole filters, about as wide as the receiver's filter.
    const top = 1 - Math.exp(-2 * Math.PI * Math.min(5000, width) / RATE), bottom = 1 - Math.exp(-2 * Math.PI * 150 / RATE)
    const block = 24                                  // the tones are asked for every 2 ms
    for (let start = 0; start < n; start += block) {
      const t = this.startedAt + (this.made + start) / RATE
      const sounding = STATIONS.flatMap((s, i) => this.heard(s, t).map((x, k) => ({ key: s.zoom ? `${i}@${x.hz}` : `${i}.${k}`, hz: x.hz, amp: x.amp * level(s) })))
        .filter(x => x.hz > 0 && x.hz < RATE / 2)
      for (let j = start; j < Math.min(n, start + block); j++) {
        this.noise.low += top * (Math.random() - 0.5 - this.noise.low)
        this.noise.high += bottom * (this.noise.low - this.noise.high)
        out[j] = (this.noise.low - this.noise.high) * 0.12
      }
      for (const x of sounding) {
        let p = this.phases.get(x.key) ?? Math.random() * 2 * Math.PI     // so many tones do not peak together
        const step = 2 * Math.PI * x.hz / RATE
        for (let j = start; j < Math.min(n, start + block); j++) { p += step; out[j] += x.amp * 0.5 * Math.sin(p) }
        this.phases.set(x.key, p % (2 * Math.PI))
      }
    }
    this.made = due
    this.cb.onAudio(out, RATE, 0)
  }

  private picture() {
    const spanKHz = BAND_KHZ / Math.pow(2, this.zoom)
    const startKHz = this.cfKHz - spanKHz / 2
    const binHz = spanKHz * 1000 / BINS
    const row = new Float32Array(BINS)
    for (let i = 0; i < BINS; i++) row[i] = FLOOR_DBM + Math.random() * 7 + (Math.random() < 0.002 ? 10 : 0)
    const mark = (hz: number, dbm: number) => {
      const at = (hz - startKHz * 1000) / binHz
      for (let i = Math.floor(at) - 2; i <= at + 2; i++) {
        if (i < 0 || i >= BINS) continue
        const v = dbm - Math.abs(i - at) * 9 + Math.random() * 3
        if (v > row[i]) row[i] = v
      }
    }
    const t = nowSec()
    for (const s of STATIONS) {
      const tones = s.tones(t)
      if (s.carrierHz === undefined) { for (const x of tones) mark(x.hz, s.dbm); continue }
      mark(s.carrierHz, s.dbm)
      for (const x of tones) { mark(s.carrierHz + x.hz, s.dbm - 18); mark(s.carrierHz - x.hz, s.dbm - 18) }
    }
    this.cb.onWaterfall(row, this.seq++, startKHz, this.zoom)
  }

  private meter() {
    const t = nowSec()
    const heard = STATIONS.filter(s => this.heard(s, t).length > 0).map(s => s.dbm)
    this.cb.onSmeter((heard.length ? Math.max(...heard) : FLOOR_DBM + 4) + Math.random() * 2)
  }
}
