// Recorder: a rolling buffer of the audio you are hearing, clips saved from it (kept in this browser), and replay.
//
// It listens to the same audio stream the decoders use, so it keeps buffering whatever module is on screen.
// Replaying a clip silences the live audio's speaker output (kiwiAudio.setDuck) but nothing else: decoders, the
// waterfall and the buffer carry on, so you can come back to live without missing a thing.

import { create } from 'zustand'
import { kiwiAudio } from '../kiwi/KiwiAudio'
import { useReceiverStore, selectTuned } from '../../store/receiverStore'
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
  /** UTC time (ms) the audio began. `createdAt` is when it was saved. */
  startedAt?: number
  /** Receiver filter width (Hz) and the receiver's address, when known. */
  bandwidthHz?: number
  host?: string
  /** Where the tuning was during the clip, if it changed: seconds into the clip, and what it moved to. */
  retunes?: { at: number; freqHz: number; mode: string }[]
}

/** What the radio was doing at one moment. */
interface Tuning { clock: number; freqHz: number; mode: string; radio: string; host: string; bandwidthHz: number }

export const BUFFER_CHOICES = [30, 60, 120, 300] as const
const MAX_RECORD_SEC = 30 * 60
const ENV_STEP = 0.25
const ENV_MAX = 300 / ENV_STEP + 8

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

/** A WAV file. `info` becomes a LIST/INFO chunk (title, comment, date) that audio tools show. */
export function wavBlob(pcm: Int16Array, rate: number, info?: { title?: string; comment?: string; date?: string }): Blob {
  const enc = new TextEncoder()
  const fields = info ? ([['INAM', info.title], ['ICMT', info.comment], ['ICRD', info.date]] as const).filter(f => f[1]).map(([id, t]) => {
    const b = enc.encode(t as string), len = b.length + 1                          // null terminated
    return { id, b, len, size: 8 + len + (len & 1) }
  }) : []
  const listSize = fields.length ? 12 + fields.reduce((a, f) => a + f.size, 0) : 0
  const buf = new ArrayBuffer(44 + pcm.length * 2 + listSize), v = new DataView(buf), u8 = new Uint8Array(buf)
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2 + listSize, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  str(36, 'data'); v.setUint32(40, pcm.length * 2, true)
  new Int16Array(buf, 44, pcm.length).set(pcm)
  if (fields.length) {
    let o = 44 + pcm.length * 2
    str(o, 'LIST'); v.setUint32(o + 4, listSize - 8, true); str(o + 8, 'INFO'); o += 12
    for (const f of fields) { str(o, f.id); v.setUint32(o + 4, f.len, true); u8.set(f.b, o + 8); o += f.size }
  }
  return new Blob([buf], { type: 'audio/wav' })
}

/** yyyyMMddHHmmss (UTC, 24 hour) _ radio or server _ tuning: the name of a clip and of its WAV file. */
export function clipStem(m: Pick<ClipMeta, 'startedAt' | 'createdAt' | 'radio' | 'host' | 'freqHz' | 'mode'>): string {
  const t = new Date(m.startedAt ?? m.createdAt)
  const stamp = Number.isNaN(t.getTime()) ? '00000000000000' : t.toISOString().replace(/\.\d+Z$/, '').replace(/[-:T]/g, '')   // a damaged entry must not break the list
  const radio = (m.radio || m.host || 'unknown').trim().replace(/[^A-Za-z0-9.]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown'
  const tuning = m.freqHz ? `${(m.freqHz / 1e6).toFixed(4)}MHz${m.mode ? '-' + m.mode : ''}` : 'untuned'
  return `${stamp}_${radio}_${tuning}`
}

/** A line of text saying where a clip came from. */
export function clipDescription(m: ClipMeta): string {
  const when = new Date(m.startedAt ?? m.createdAt)
  const parts = [
    m.freqHz ? `${(m.freqHz / 1e6).toFixed(4)} MHz ${m.mode}` : '',
    m.bandwidthHz ? `filter ${Math.round(m.bandwidthHz)} Hz` : '',
    m.radio ? `received on ${m.radio}${m.host && m.host !== m.radio ? ` (${m.host})` : ''}` : '',
    `${when.toISOString().replace('T', ' ').slice(0, 19)} UTC`,
    `${m.seconds.toFixed(0)} s`,
  ].filter(Boolean)
  if (m.retunes?.length) parts.push('retuned: ' + m.retunes.map(r => `+${r.at}s ${(r.freqHz / 1e6).toFixed(4)} MHz ${r.mode}`).join(', '))
  return parts.join(' · ')
}

// ── State ────────────────────────────────────────────────────────────────────────────────────────────────

/** `from` is where a replay of the live buffer began, in recorder clock seconds, so the panel can show how far behind live it is. */
interface Playing { id: string; pos: number; dur: number; paused: boolean; from?: number }

interface RecorderState {
  bufferSec: number
  bufferedSec: number
  /** Seconds of audio received since the recorder started: the "now" the buffer timeline is measured against. */
  clock: number
  /** Peak level of each quarter second in the buffer, oldest first, ending at `clock`. */
  env: number[]
  speed: number
  level: number
  recording: boolean
  recSec: number
  clips: ClipMeta[]
  playing: Playing | null
  error: string | null
  setBufferSec: (n: number) => void
}

export const useRecorder = create<RecorderState>(set => ({
  bufferSec: 300, bufferedSec: 0, clock: 0, env: [], speed: 1, level: 0, recording: false, recSec: 0, clips: [], playing: null, error: null,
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
  private clock = 0
  private env: number[] = []
  private binPk = 0
  private binSec = 0
  private from: number | undefined
  private tunings: Tuning[] = []
  private tuneAt = -1
  private recFrom = 0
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
    if (!this.loaded) { this.loaded = true; void dbList().then(async all => { const clips = all.filter(c => c.seconds > 0); for (const c of all) if (!(c.seconds > 0)) await dbDelete(c.id).catch(() => {}); patch({ clips }) }).catch(e => patch({ error: String(e?.message ?? e) })) }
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
    this.clock += samples.length / rate
    this.noteTuning()
    if (pk > this.binPk) this.binPk = pk
    this.binSec += samples.length / rate
    if (this.binSec >= ENV_STEP) {
      this.env.push(this.binPk); this.binPk = 0; this.binSec -= ENV_STEP
      if (this.env.length > ENV_MAX) this.env.shift()
    }
    this.chunks.push(out); this.total += out.length
    this.trim()
    if (this.rec) {
      this.rec.push(out); this.recTotal += out.length
      if (this.recTotal / rate >= MAX_RECORD_SEC) this.stopRecording()
    }
  }

  /** Remember what the radio is tuned to, whenever it changes, so a clip says where it came from even if you moved since. */
  private noteTuning() {
    const slot = Math.floor(this.clock * 2)
    if (slot === this.tuneAt) return
    this.tuneAt = slot
    const cur = this.current(), last = this.tunings[this.tunings.length - 1]
    if (!last || last.freqHz !== cur.freqHz || last.mode !== cur.mode || last.radio !== cur.radio || last.bandwidthHz !== cur.bandwidthHz)
      this.tunings.push({ clock: this.clock, ...cur })
    const keepFrom = this.clock - useRecorder.getState().bufferSec - 5
    while (this.tunings.length > 1 && this.tunings[1].clock < keepFrom) this.tunings.shift()
  }

  /** The tuning at the start of the span, and any changes during it. */
  private tuningFor(from: number, to: number): { start: Tuning; retunes: NonNullable<ClipMeta['retunes']> } {
    const before = this.tunings.filter(t => t.clock <= from)
    const start = before[before.length - 1] ?? this.tunings[0] ?? { clock: from, ...this.current() }
    const retunes = this.tunings.filter(t => t !== start && t.clock > from && t.clock < to).map(t => ({ at: Math.round((t.clock - from) * 10) / 10, freqHz: t.freqHz, mode: t.mode }))
    return { start, retunes }
  }

  trim() {
    const keep = useRecorder.getState().bufferSec * this.rate
    while (this.chunks.length > 1 && this.total - this.chunks[0].length >= keep) this.total -= this.chunks.shift()!.length
  }

  private clearBuffer() { this.chunks = []; this.total = 0; this.tunings = []; this.tuneAt = -1; this.env = []; this.binPk = 0; this.binSec = 0; patch({ bufferedSec: 0, env: [] }) }

  private tick() {
    const lvl = this.peak; this.peak = 0
    patch({
      bufferedSec: this.rate ? this.total / this.rate : 0,
      clock: this.clock,
      env: this.env.slice(-Math.ceil(useRecorder.getState().bufferSec / ENV_STEP)),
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
    const d = selectTuned(st)
    const det = useKiwiDetails.getState().details
    return {
      freqHz: d?.frequencyHz ?? 0, mode: d?.mode ?? '', radio: st.backend === 'kiwi' ? (det.name as string | undefined) || st.kiwiHost || '' : st.radio?.capabilities.model || 'Radio on this computer', host: st.kiwiHost || '',
      bandwidthHz: d ? Math.abs(d.filterHighHz - d.filterLowHz) : 0,
    }
  }

  // ── Saving ──
  async saveLast(sec: number): Promise<void> {
    const pcm = this.snapshot(sec)
    if (!this.rate || pcm.length < this.rate / 2) { patch({ error: 'Nothing recorded yet. Start listening first.' }); return }
    await this.store(pcm, this.clock - pcm.length / this.rate)
  }

  startRecording() {
    if (!this.running || !this.rate) { patch({ error: 'Start listening first.' }); return }
    this.rec = []; this.recTotal = 0; this.recFrom = this.clock
    patch({ recording: true, recSec: 0, error: null })
  }

  stopRecording() {
    const rec = this.rec; this.rec = null
    patch({ recording: false, recSec: 0 })
    if (!rec || this.recTotal < this.rate / 2) return
    const pcm = new Int16Array(this.recTotal); let at = 0
    for (const c of rec) { pcm.set(c, at); at += c.length }
    void this.store(pcm, this.recFrom)
  }

  /** `fromClock` is where in the recorder's time the audio began: the clip is labeled with the tuning from then. */
  private async store(pcm: Int16Array, fromClock: number) {
    const now = new Date(), secs = pcm.length / this.rate
    const { start, retunes } = this.tuningFor(fromClock, fromClock + secs)
    const startedAt = now.getTime() - (this.clock - fromClock) * 1000
    const meta: ClipMeta = {
      id: `${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`,
      name: '',
      createdAt: now.getTime(), rate: this.rate, seconds: secs,
      freqHz: start.freqHz, mode: start.mode, radio: start.radio, bytes: pcm.length * 2,
      startedAt, bandwidthHz: start.bandwidthHz || undefined, host: start.host || undefined, retunes: retunes.length ? retunes : undefined,
    }
    meta.name = clipStem(meta)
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
    const when = new Date(meta.startedAt ?? meta.createdAt)
    const info = {
      // Plain ASCII: the INFO tags of a WAV have no agreed text encoding, and players show other characters as junk.
      title: clipStem(meta),
      date: when.toISOString().slice(0, 10),
      comment: clipDescription(meta).replace(/ \u00b7 /g, ' | '),
    }
    const url = URL.createObjectURL(wavBlob(pcm, meta.rate, info)), a = document.createElement('a')
    a.href = url; a.download = `${clipStem(meta)}.wav`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }

  // ── Playback ──
  /** Replay the last `sec` seconds of what you were hearing. */
  async instantReplay(sec: number) {
    const pcm = this.snapshot(sec)
    if (!this.rate || pcm.length < this.rate / 2) { patch({ error: 'Nothing to replay yet.' }); return }
    await this.begin(TEMP_ID, pcm, this.rate, 0, this.clock - pcm.length / this.rate)
  }

  /** Keep what is being replayed (a piece of the buffer) as a clip. */
  async saveSnippet() {
    if (this.pcm && this.from !== undefined && useRecorder.getState().playing?.id === TEMP_ID) await this.store(this.pcm, this.from)
  }

  async play(id: string, from = 0) {
    const cur = useRecorder.getState().playing
    if (cur?.id === id && cur.paused) return this.resume()
    const pcm = await dbPcm(id), meta = useRecorder.getState().clips.find(c => c.id === id)
    if (!pcm || !meta) { patch({ error: 'That clip is no longer stored.' }); return }
    await this.begin(id, pcm, meta.rate, from)
  }

  private async begin(id: string, pcm: Int16Array, rate: number, offset: number, from?: number) {
    this.killSource()
    this.pcm = pcm; this.pcmRate = rate; this.offset = offset; this.from = from
    this.ctx ??= new AudioContext()
    await this.ctx.resume()
    kiwiAudio.setDuck(true)
    this.startSource(id)
  }

  private startSource(id: string) {
    const ctx = this.ctx!, pcm = this.pcm!
    const buf = ctx.createBuffer(1, pcm.length, this.pcmRate), ch = buf.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768
    const speed = useRecorder.getState().speed
    const g = ctx.createGain(); const st = useReceiverStore.getState().state
    g.gain.value = st.muted ? 0.8 : Math.max(0.05, st.volume)
    const src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = speed; src.connect(g).connect(ctx.destination)
    this.src = src; this.gain = g
    this.startedAt = ctx.currentTime
    const dur = pcm.length / this.pcmRate
    src.onended = () => { if (this.src === src) this.stopPlayback() }
    src.start(0, this.offset)
    patch({ playing: { id, pos: this.offset, dur, paused: false, from: this.from } })
    if (this.pollId) clearInterval(this.pollId)
    this.pollId = setInterval(() => {
      const p = useRecorder.getState().playing
      if (p && !p.paused) patch({ playing: { ...p, pos: Math.min(p.dur, this.offset + (ctx.currentTime - this.startedAt) * speed) } })
    }, 100)
  }

  private killSource() {
    if (this.src) { this.src.onended = null; try { this.src.stop() } catch { /* already stopped */ } this.src.disconnect(); this.src = null }
    this.gain?.disconnect(); this.gain = null
  }

  pause() {
    const p = useRecorder.getState().playing
    if (!p || p.paused || !this.ctx) return
    this.offset = Math.min(p.dur, this.offset + (this.ctx.currentTime - this.startedAt) * useRecorder.getState().speed)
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
    if (p) this.seekTo(frac * p.dur)
  }

  /** Jump to `sec` seconds into what is playing. */
  seekTo(sec: number) {
    const p = useRecorder.getState().playing
    if (!p) return
    this.offset = Math.max(0, Math.min(p.dur - 0.05, sec))
    if (p.paused) patch({ playing: { ...p, pos: this.offset } })
    else { this.killSource(); this.startSource(p.id) }
  }

  skip(delta: number) {
    const p = useRecorder.getState().playing
    if (p) this.seekTo(p.pos + delta)
  }

  setSpeed(n: number) {
    const p = useRecorder.getState().playing
    if (p && !p.paused) this.pause()          // settle the position at the old speed
    patch({ speed: n })
    if (p && !p.paused) this.resume()
  }

  /** Back to live. */
  stopPlayback() {
    this.killSource()
    if (this.pollId) clearInterval(this.pollId)
    this.pollId = null; this.pcm = null; this.from = undefined
    kiwiAudio.setDuck(false)
    patch({ playing: null })
  }
}

export const engine = new Engine()
export const TEMP_CLIP_ID = TEMP_ID
