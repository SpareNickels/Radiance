// Recorder: a rolling buffer of the audio you are hearing, clips saved from it (kept in this browser), and replay.
//
// It listens to the same audio stream the decoders use, so it keeps buffering whatever module is on screen.
// Replaying a clip silences the live audio's speaker output (kiwiAudio.setDuck) but nothing else: decoders, the
// waterfall and the buffer carry on, so you can come back to live without missing a thing.

import { create } from 'zustand'
import { kiwiAudio } from '../kiwi/KiwiAudio'
import { useReceiverStore } from '../../store/receiverStore'
import { KIWI_DEMOD_ID } from '../kiwi/kiwiController'
import { useKiwiDetails } from '../kiwi/kiwiDetails'

export interface ClipMeta {
  id: string
  name: string
  createdAt: number
  rate: number
  seconds: number
  freqHz: number
  mode: string
  radio: string
  bytes: number
}

export const BUFFER_CHOICES = [30, 60, 120, 300] as const
const MAX_RECORD_SEC = 30 * 60

// ── Clip storage (IndexedDB): the list is small and loads fast; the audio is fetched when needed ─────────────

const DB = 'radiance-recorder'
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'id' }); r.result.createObjectStore('pcm') }
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}
const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error) })
const req = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })

async function dbList(): Promise<ClipMeta[]> {
  const db = await open()
  try { return ((await req(db.transaction('meta').objectStore('meta').getAll())) as ClipMeta[]).sort((a, b) => b.createdAt - a.createdAt) }
  finally { db.close() }
}
async function dbPut(meta: ClipMeta, pcm: Int16Array) {
  const db = await open()
  try {
    const tx = db.transaction(['meta', 'pcm'], 'readwrite')
    tx.objectStore('meta').put(meta)
    tx.objectStore('pcm').put(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength), meta.id)
    await done(tx)
  } finally { db.close() }
}
async function dbPcm(id: string): Promise<Int16Array | null> {
  const db = await open()
  try { const b = (await req(db.transaction('pcm').objectStore('pcm').get(id))) as ArrayBuffer | undefined; return b ? new Int16Array(b) : null }
  finally { db.close() }
}
async function dbDelete(id: string) {
  const db = await open()
  try { const tx = db.transaction(['meta', 'pcm'], 'readwrite'); tx.objectStore('meta').delete(id); tx.objectStore('pcm').delete(id); await done(tx) }
  finally { db.close() }
}

// ── WAV ──────────────────────────────────────────────────────────────────────────────────────────────────

export function wavBlob(pcm: Int16Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(buf)
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  str(36, 'data'); v.setUint32(40, pcm.length * 2, true)
  new Int16Array(buf, 44).set(pcm)
  return new Blob([buf], { type: 'audio/wav' })
}

// ── State ────────────────────────────────────────────────────────────────────────────────────────────────

interface Playing { id: string; pos: number; dur: number; paused: boolean }

interface RecorderState {
  bufferSec: number
  bufferedSec: number
  level: number
  recording: boolean
  recSec: number
  clips: ClipMeta[]
  playing: Playing | null
  error: string | null
  setBufferSec: (n: number) => void
}

export const useRecorder = create<RecorderState>(set => ({
  bufferSec: 60, bufferedSec: 0, level: 0, recording: false, recSec: 0, clips: [], playing: null, error: null,
  setBufferSec: n => { set({ bufferSec: n }); engine.trim() },
}))
const patch = (p: Partial<RecorderState>) => useRecorder.setState(p)

// ── Engine ───────────────────────────────────────────────────────────────────────────────────────────────

const TEMP_ID = 'replay'   // an instant replay of the buffer: played, never stored

class Engine {
  private chunks: Int16Array[] = []
  private total = 0
  private rate = 0
  private rec: Int16Array[] | null = null
  private recTotal = 0
  private peak = 0
  private unsubs: (() => void)[] = []
  private timer: ReturnType<typeof setInterval> | null = null
  private loaded = false

  // playback
  private ctx: AudioContext | null = null
  private src: AudioBufferSourceNode | null = null
  private gain: GainNode | null = null
  private pcm: Int16Array | null = null
  private pcmRate = 0
  private startedAt = 0      // ctx time when the current source began
  private offset = 0         // seconds into the clip at that moment
  private pollId: ReturnType<typeof setInterval> | null = null

  get running() { return this.unsubs.length > 0 }

  start() {
    if (this.running) return
    this.unsubs.push(kiwiAudio.subscribe((s, rate) => this.feed(s, rate)))
    this.unsubs.push(kiwiAudio.onReset(() => this.clearBuffer()))
    this.timer = setInterval(() => this.tick(), 250)
    if (!this.loaded) { this.loaded = true; void dbList().then(clips => patch({ clips })).catch(e => patch({ error: String(e?.message ?? e) })) }
  }

  stop() {
    this.unsubs.forEach(u => u())
    this.unsubs = []
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.clearBuffer()
    this.rec = null
    patch({ recording: false, recSec: 0 })
  }

  private feed(samples: Float32Array, rate: number) {
    if (rate !== this.rate) { this.clearBuffer(); this.rate = rate }
    const out = new Int16Array(samples.length)
    let pk = 0
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i]
      out[i] = x < -1 ? -32768 : x > 1 ? 32767 : Math.round(x * 32767)
      const a = x < 0 ? -x : x
      if (a > pk) pk = a
    }
    if (pk > this.peak) this.peak = pk
    this.chunks.push(out); this.total += out.length
    this.trim()
    if (this.rec) {
      this.rec.push(out); this.recTotal += out.length
      if (this.recTotal / rate >= MAX_RECORD_SEC) this.stopRecording()
    }
  }

  trim() {
    const keep = useRecorder.getState().bufferSec * this.rate
    while (this.chunks.length > 1 && this.total - this.chunks[0].length >= keep) this.total -= this.chunks.shift()!.length
  }

  private clearBuffer() { this.chunks = []; this.total = 0; patch({ bufferedSec: 0 }) }

  private tick() {
    const lvl = this.peak; this.peak = 0
    patch({
      bufferedSec: this.rate ? this.total / this.rate : 0,
      level: Math.min(1, lvl * 1.6),
      ...(this.rec ? { recSec: this.recTotal / this.rate } : {}),
    })
  }

  /** The last `sec` seconds of the buffer (all of it if shorter). */
  private snapshot(sec: number): Int16Array {
    const want = Math.min(this.total, Math.round(sec * this.rate)), out = new Int16Array(want)
    let at = want
    for (let i = this.chunks.length - 1; i >= 0 && at > 0; i--) {
      const c = this.chunks[i], take = Math.min(c.length, at)
      out.set(c.subarray(c.length - take), at - take)
      at -= take
    }
    return out
  }

  private current() {
    const st = useReceiverStore.getState()
    const d = st.state.demods.find(x => x.id === KIWI_DEMOD_ID)
    const det = useKiwiDetails.getState().details
    return { freqHz: d?.frequencyHz ?? 0, mode: d?.mode ?? '', radio: (det.name as string | undefined) || st.kiwiHost || '' }
  }

  // ── Saving ──
  async saveLast(sec: number): Promise<void> {
    const pcm = this.snapshot(sec)
    if (pcm.length < this.rate / 2) { patch({ error: 'Nothing recorded yet. Start listening first.' }); return }
    await this.store(pcm)
  }

  startRecording() {
    if (!this.running || !this.rate) { patch({ error: 'Start listening first.' }); return }
    this.rec = []; this.recTotal = 0
    patch({ recording: true, recSec: 0, error: null })
  }

  stopRecording() {
    const rec = this.rec; this.rec = null
    patch({ recording: false, recSec: 0 })
    if (!rec || this.recTotal < this.rate / 2) return
    const pcm = new Int16Array(this.recTotal); let at = 0
    for (const c of rec) { pcm.set(c, at); at += c.length }
    void this.store(pcm)
  }

  private async store(pcm: Int16Array) {
    const cur = this.current(), now = new Date()
    const label = cur.freqHz ? `${(cur.freqHz / 1e6).toFixed(4)} MHz ${cur.mode}` : 'Clip'
    const meta: ClipMeta = {
      id: `${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${label} · ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      createdAt: now.getTime(), rate: this.rate, seconds: pcm.length / this.rate,
      freqHz: cur.freqHz, mode: cur.mode, radio: cur.radio, bytes: pcm.length * 2,
    }
    try { await dbPut(meta, pcm); patch({ clips: [meta, ...useRecorder.getState().clips], error: null }) }
    catch (e) { patch({ error: `Could not save: ${(e as Error)?.message ?? e}` }) }
  }

  async remove(id: string) {
    if (useRecorder.getState().playing?.id === id) this.stopPlayback()
    try { await dbDelete(id) } catch { /* ignore */ }
    patch({ clips: useRecorder.getState().clips.filter(c => c.id !== id) })
  }

  async exportWav(id: string) {
    const meta = useRecorder.getState().clips.find(c => c.id === id), pcm = await dbPcm(id)
    if (!meta || !pcm) return
    const url = URL.createObjectURL(wavBlob(pcm, meta.rate)), a = document.createElement('a')
    a.href = url; a.download = `${meta.name.replace(/[^\w.-]+/g, '_')}.wav`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }

  // ── Playback ──
  /** Replay the last `sec` seconds of what you were hearing. */
  async instantReplay(sec: number) {
    const pcm = this.snapshot(sec)
    if (pcm.length < this.rate / 2) { patch({ error: 'Nothing to replay yet.' }); return }
    await this.begin(TEMP_ID, pcm, this.rate, 0)
  }

  async play(id: string, from = 0) {
    const cur = useRecorder.getState().playing
    if (cur?.id === id && cur.paused) return this.resume()
    const pcm = await dbPcm(id), meta = useRecorder.getState().clips.find(c => c.id === id)
    if (!pcm || !meta) { patch({ error: 'That clip is no longer stored.' }); return }
    await this.begin(id, pcm, meta.rate, from)
  }

  private async begin(id: string, pcm: Int16Array, rate: number, from: number) {
    this.killSource()
    this.pcm = pcm; this.pcmRate = rate; this.offset = from
    this.ctx ??= new AudioContext()
    await this.ctx.resume()
    kiwiAudio.setDuck(true)
    this.startSource(id)
  }

  private startSource(id: string) {
    const ctx = this.ctx!, pcm = this.pcm!
    const buf = ctx.createBuffer(1, pcm.length, this.pcmRate), ch = buf.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768
    const g = ctx.createGain(); const st = useReceiverStore.getState().state
    g.gain.value = st.muted ? 0.8 : Math.max(0.05, st.volume)
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(g).connect(ctx.destination)
    this.src = src; this.gain = g
    this.startedAt = ctx.currentTime
    const dur = pcm.length / this.pcmRate
    src.onended = () => { if (this.src === src) this.stopPlayback() }
    src.start(0, this.offset)
    patch({ playing: { id, pos: this.offset, dur, paused: false } })
    if (this.pollId) clearInterval(this.pollId)
    this.pollId = setInterval(() => {
      const p = useRecorder.getState().playing
      if (p && !p.paused) patch({ playing: { ...p, pos: Math.min(p.dur, this.offset + (ctx.currentTime - this.startedAt)) } })
    }, 100)
  }

  private killSource() {
    if (this.src) { this.src.onended = null; try { this.src.stop() } catch { /* already stopped */ } this.src.disconnect(); this.src = null }
    this.gain?.disconnect(); this.gain = null
  }

  pause() {
    const p = useRecorder.getState().playing
    if (!p || p.paused || !this.ctx) return
    this.offset = Math.min(p.dur, this.offset + (this.ctx.currentTime - this.startedAt))
    this.killSource()
    patch({ playing: { ...p, pos: this.offset, paused: true } })
  }

  resume() {
    const p = useRecorder.getState().playing
    if (!p || !p.paused) return
    this.startSource(p.id)
  }

  seek(frac: number) {
    const p = useRecorder.getState().playing
    if (!p) return
    this.offset = Math.max(0, Math.min(p.dur - 0.05, frac * p.dur))
    if (p.paused) patch({ playing: { ...p, pos: this.offset } })
    else { this.killSource(); this.startSource(p.id) }
  }

  /** Back to live. */
  stopPlayback() {
    this.killSource()
    if (this.pollId) clearInterval(this.pollId)
    this.pollId = null; this.pcm = null
    kiwiAudio.setDuck(false)
    patch({ playing: null })
  }
}

export const engine = new Engine()
export const TEMP_CLIP_ID = TEMP_ID
