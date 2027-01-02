// FT8 / FT4 slot scheduler + decode results store.
//
// Taps the received audio (12 kHz mono), keeps ~45 s of it, and at the end of every UTC slot
// (FT8: 15 s, at :00 :15 :30 :45; FT4: 7.5 s) cuts that slot out and sends it to the worker.
//
// Timing: audio arrives in network bursts, so arrival time is a poor clock. We keep a
// running minimum of (arrival time − stream position) which converges on the true
// stream↔wall-clock offset (the least-delayed packet), then place slot edges with that.
// Dropped packets (Kiwi sequence gaps) are replaced with silence so alignment holds.

import { create } from 'zustand'
import { webAudio } from '../web/webAudio'
import type { RawDecode, WorkerRequest, WorkerResult } from './ft8.worker'
import { PROTOCOLS, RATE as OUT_RATE, type Ft8Mode } from './snr'

const KEEP_SEC = 48
const STALL_MS = 3_000   // this long without audio means the stream has stopped
const slotMsOf = (m: Ft8Mode) => PROTOCOLS[m].slotSec * 1000

export interface Ft8Decode {
  id:          string
  mode:        Ft8Mode
  slotStartMs: number      // UTC ms of the slot start
  dialHz:      number      // receiver dial frequency during the slot
  freqHz:      number      // dial + audio tone offset (USB)
  snr:         number | null
  dt:          number
  df:          number
  text:        string
  cq:          boolean
  from?:       string
  to?:         string
  grid?:       string
  gappy:       boolean
}

export type Ft8Phase = 'off' | 'waiting' | 'listening' | 'decoding'

interface Ft8State {
  enabled:    boolean
  mode:       Ft8Mode
  phase:      Ft8Phase
  decodes:    Ft8Decode[]
  lastSlotMs: number
  lastCount:  number
  lastMs:     number           // how long the last decode took
  note:       string           // why the last slot was skipped, if it was
  error:      string | null
  setEnabled: (on: boolean) => void
  /** FT8 or FT4. Takes effect from the next slot. */
  setMode:    (m: Ft8Mode) => void
  clear:      () => void
}

const CALL = /^(?:[A-Z0-9]{1,3}\/)?[A-Z0-9]{1,3}[0-9][A-Z0-9]{0,4}[A-Z](?:\/[A-Z0-9]{1,4})?$/
const GRID = /^[A-R]{2}[0-9]{2}(?:[A-X]{2})?$/

function parseMessage(text: string) {
  const t = text.trim().toUpperCase().split(/\s+/)
  const cq = t[0] === 'CQ'
  let from: string | undefined, to: string | undefined
  if (cq) {
    // CQ [DX|NA|000…] CALL GRID
    from = t.slice(1).find(x => CALL.test(x) && !/^(DX|NA|SA|EU|AS|AF|OC|POTA|SOTA)$/.test(x))
  } else {
    if (t[0] && CALL.test(t[0].replace(/[<>]/g, ''))) to = t[0]
    if (t[1] && CALL.test(t[1].replace(/[<>]/g, ''))) from = t[1]
  }
  const grid = t.find(x => GRID.test(x) && x !== 'RR73')
  return { cq, from: from?.replace(/[<>]/g, ''), to: to?.replace(/[<>]/g, ''), grid }
}

export const useFt8Store = create<Ft8State>((set, get) => ({
  enabled: false,
  mode: 'ft8',
  phase: 'off',
  decodes: [],
  lastSlotMs: 0,
  lastCount: 0,
  lastMs: 0,
  note: '',
  error: null,
  setEnabled(on) { set({ enabled: on, phase: on ? 'waiting' : 'off', error: null }); engine.setActive(on) },
  setMode(m) {
    if (get().mode === m) return
    set({ mode: m, note: '' })
    engine.setMode(m)
  },
  clear() { set({ decodes: [], lastCount: 0 }) },
}))

class Ft8Engine {
  private unsub: (() => void) | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private worker: Worker | null = null

  // Stream bookkeeping (in incoming-rate samples)
  private ring = new Float32Array(0)
  private inRate = 12_000
  private total = 0                  // samples written so far (absolute index of the next sample)
  private anchorMs = Number.POSITIVE_INFINITY   // wall time of absolute sample 0
  private lastAudioMs = 0
  private gapSamples = new Map<number, number>()  // slot index → samples replaced by silence

  private processed = -1
  private dirtySlot = -1             // slots up to this index had a retune and are skipped
  private pending = new Map<number, { mode: Ft8Mode; slotStartMs: number; dialHz: number; gappy: boolean }>()
  private nextId = 1
  private dialHz = 0
  private mode: Ft8Mode = 'ft8'
  private get slotMs() { return slotMsOf(this.mode) }

  /** Switch between FT8 and FT4: slots differ in length, so the slot bookkeeping starts over. */
  setMode(m: Ft8Mode) {
    this.mode = m
    this.processed = Math.floor(Date.now() / this.slotMs)
    this.dirtySlot = -1
    this.gapSamples.clear()
  }

  setDial(hz: number) { this.dialHz = hz }

  /** The receiver was retuned: audio in the current slot straddles two frequencies, so skip it. */
  noteRetune() {
    if (this.anchorMs === Number.POSITIVE_INFINITY) return
    this.dirtySlot = Math.max(this.dirtySlot, Math.floor(Date.now() / this.slotMs))
  }

  setActive(on: boolean) {
    if (on) {
      if (this.unsub) return
      this.unsub = webAudio.subscribe((s, rate, gap) => this.push(s, rate, gap ?? 0))
      this.timer = setInterval(() => this.tick(), 250)
      this.getWorker()          // load the WASM now so the first slot isn't delayed by a cold start
    } else {
      this.unsub?.(); this.unsub = null
      if (this.timer) clearInterval(this.timer); this.timer = null
      this.worker?.terminate(); this.worker = null
      this.pending.clear()
      this.resetStream()
    }
  }

  /** New receiver or reconnect: the old stream position means nothing any more. */
  resetStream() {
    this.ring = new Float32Array(0)
    this.total = 0
    this.anchorMs = Number.POSITIVE_INFINITY
    this.gapSamples.clear()
    this.processed = Math.floor(Date.now() / this.slotMs)
  }

  private push(samples: Float32Array, rate: number, gap: number) {
    if (Math.abs(rate - this.inRate) > 0.5 || this.ring.length === 0) {
      this.inRate = rate
      this.ring = new Float32Array(Math.ceil(KEEP_SEC * rate))
      this.total = 0
      this.anchorMs = Number.POSITIVE_INFINITY
    }
    if (gap > 0) {
      const fill = Math.min(gap * samples.length, Math.round(rate * 5))
      for (let i = 0; i < fill; i++) this.ring[(this.total + i) % this.ring.length] = 0
      const slot = Math.floor(Date.now() / this.slotMs)
      this.gapSamples.set(slot, (this.gapSamples.get(slot) ?? 0) + fill)
      this.total += fill
    }
    for (let i = 0; i < samples.length; i++) this.ring[(this.total + i) % this.ring.length] = samples[i]
    this.total += samples.length
    this.lastAudioMs = Date.now()

    const candidate = Date.now() - (this.total / rate) * 1000
    // Min-filter with a slow upward relaxation so a clock difference can't wedge it.
    this.anchorMs = Math.min(this.anchorMs + (samples.length / rate) * 0.5, candidate)
  }

  private tick() {
    const st = useFt8Store.getState()
    if (!st.enabled) return
    // Audio stopped (Listen turned off, say). Its timing no longer holds when it comes back, so start over.
    if (this.anchorMs !== Number.POSITIVE_INFINITY && Date.now() - this.lastAudioMs > STALL_MS) this.resetStream()
    if (this.anchorMs === Number.POSITIVE_INFINITY) { this.setPhase('waiting'); return }

    const slotMs = this.slotMs, slotSec = slotMs / 1000
    const nowSlot = Math.floor(Date.now() / slotMs)
    // Newest slot that is completely inside the buffer.
    for (let slot = nowSlot - 1; slot > this.processed && slot >= nowSlot - 2; slot--) {
      const startIdx = ((slot * slotMs - this.anchorMs) / 1000) * this.inRate
      const endIdx = startIdx + slotSec * this.inRate
      if (this.total < endIdx) continue                       // audio for this slot hasn't all arrived
      this.processed = slot
      if (startIdx < 0 && -startIdx > 0.27 * slotSec * this.inRate) { this.skip('joined mid-slot'); break }
      if (startIdx < this.total - this.ring.length) { this.skip('slot fell out of the buffer'); break }
      if (slot <= this.dirtySlot) { this.skip('retuned during slot'); break }
      this.submit(slot, startIdx)
      break
    }

    if (!this.pending.size) this.setPhase('listening')
  }

  private skip(why: string) { useFt8Store.setState({ note: `Skipped slot: ${why}`, phase: 'listening' }) }

  private setPhase(p: Ft8Phase) { if (useFt8Store.getState().phase !== p) useFt8Store.setState({ phase: p }) }

  private submit(slot: number, startIdx: number) {
    // Cut the slot out of the ring, resampling to exactly 12 kHz if the Kiwi rate differs.
    const mode = this.mode
    const slotSamples = Math.round(PROTOCOLS[mode].slotSec * OUT_RATE)
    const out = new Float32Array(slotSamples)
    const step = this.inRate / OUT_RATE
    let rms = 0
    for (let k = 0; k < slotSamples; k++) {
      const pos = startIdx + k * step
      if (pos < 0 || pos + 1 >= this.total) continue
      const i0 = Math.floor(pos), f = pos - i0
      const a = this.ring[i0 % this.ring.length], b = this.ring[(i0 + 1) % this.ring.length]
      const v = a + (b - a) * f
      out[k] = v
      rms += v * v
    }
    rms = Math.sqrt(rms / slotSamples)
    if (rms < 1e-5) { this.skip('no audio'); return }

    const id = this.nextId++
    const gappy = (this.gapSamples.get(slot) ?? 0) > 0.3 * this.inRate
    this.pending.set(id, { mode, slotStartMs: slot * this.slotMs, dialHz: this.dialHz, gappy })
    this.gapSamples.delete(slot)
    for (const k of this.gapSamples.keys()) if (k < slot - 4) this.gapSamples.delete(k)

    useFt8Store.setState({ phase: 'decoding', note: '' })
    this.getWorker().postMessage({ id, mode, samples: out } satisfies WorkerRequest, [out.buffer])
  }

  private getWorker(): Worker {
    if (this.worker) return this.worker
    const w = new Worker(new URL('./ft8.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<WorkerResult>) => this.onResult(e.data)
    w.onerror = ev => {
      useFt8Store.setState({ error: `Decoder failed to load: ${ev.message || 'worker error'}`, phase: 'listening' })
    }
    this.worker = w
    return w
  }

  private onResult(r: WorkerResult) {
    const meta = this.pending.get(r.id)
    this.pending.delete(r.id)
    if (!meta) return
    const rows: RawDecode[] = r.decodes
    const fresh: Ft8Decode[] = rows
      .map((d, i) => ({
        id: `${meta.slotStartMs}-${r.id}-${i}`,
        mode: meta.mode,
        slotStartMs: meta.slotStartMs,
        dialHz: meta.dialHz,
        freqHz: meta.dialHz + d.df,
        snr: d.snr === null ? null : Math.round(d.snr),
        dt: d.dt,
        df: d.df,
        text: d.text,
        gappy: meta.gappy,
        ...parseMessage(d.text),
      }))
      .sort((a, b) => (b.snr ?? -99) - (a.snr ?? -99))
    useFt8Store.setState(s => ({
      decodes: [...fresh, ...s.decodes].slice(0, 300),
      lastSlotMs: meta.slotStartMs,
      lastCount: fresh.length,
      lastMs: r.ms,
      phase: 'listening',
      error: r.error ?? null,
      note: meta.gappy ? 'Audio had dropouts in that slot' : '',
    }))
  }
}

const engine = new Ft8Engine()
export const ft8Engine = engine

// A new stream (connect/disconnect/receiver switch) invalidates the buffered audio.
webAudio.onReset(() => engine.resetStream())

// Dev-only handle for testing from the browser console.
if (import.meta.env.DEV) (window as unknown as { __ft8: unknown }).__ft8 = { useFt8Store, ft8Engine }
