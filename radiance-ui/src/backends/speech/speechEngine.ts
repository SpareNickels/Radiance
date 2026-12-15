// Speech tools for the audio you are listening to. Everything happens in the browser: nothing is sent anywhere.
//
//   audio (12 or 48 kHz) → 16 kHz → voice detector → the voiced audio piles up → every few seconds of speech the
//   language model takes a look → the guesses add up over time and fade, so a change of speaker or station shows.

import { create } from 'zustand'
import { kiwiAudio } from '../kiwi/KiwiAudio'
import { useReceiverStore, selectTuned } from '../../store/receiverStore'
import { VoiceDetector } from './vad'
import { LANGUAGES, LANGUAGE_COUNT } from './languages'

export type ModelState = 'off' | 'loading' | 'ready' | 'error'
/** Writing down or translating what is said is switched off for now (the code stays; set this to true to bring it
 *  back). Language guessing is unaffected. */
export const TEXT_ENABLED = false

export type TextMode = 'off' | 'transcribe' | 'translate'
export interface Guess { code: string; name: string; p: number }
export interface Line { id: number; t: number; text: string; lang: string; task: TextMode; mhz: number }

export interface ModelInfo { id: string; label: string; repo: string; mb: number; encoder: string; needsGpu: boolean; note: string }
/** Download sizes are the encoder plus the (8-bit) decoder, from the Hugging Face file listing, rounded up. */
export const MODELS: ModelInfo[] = [
  { id: 'tiny',  label: 'Tiny',  repo: 'onnx-community/whisper-tiny',  mb: 65,  encoder: 'fp32', needsGpu: false, note: 'Fast. Language guessing is good; transcripts are rough.' },
  { id: 'base',  label: 'Base',  repo: 'onnx-community/whisper-base',  mb: 140, encoder: 'fp32', needsGpu: false, note: 'Noticeably better transcripts.' },
  { id: 'small', label: 'Small', repo: 'onnx-community/whisper-small', mb: 335, encoder: 'fp16', needsGpu: true,  note: 'Best quality; needs a graphics chip with WebGPU.' },
]
export const hasWebGpu = () => typeof navigator !== 'undefined' && 'gpu' in navigator

/** What the browser will tell us about the connection. Not every browser does (Safari and Firefox do not), hence 'unknown'. */
export function connectionKind(): 'cellular' | 'saver' | 'other' | 'unknown' {
  const c = (navigator as unknown as { connection?: { type?: string; saveData?: boolean; effectiveType?: string } }).connection
  if (!c) return 'unknown'
  if (c.type === 'cellular') return 'cellular'
  if (c.saveData) return 'saver'
  if (c.type === undefined && (c.effectiveType === '2g' || c.effectiveType === '3g')) return 'cellular'   // slow and no type given: likely mobile
  return c.type === undefined ? 'unknown' : 'other'
}

/** Which models are already downloaded (transformers.js keeps files in the 'transformers-cache' Cache Storage). */
export async function cachedModels(): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {}
  try {
    if (!(await caches.has('transformers-cache'))) return out
    const keys = (await (await caches.open('transformers-cache')).keys()).map(r => r.url)
    for (const m of MODELS) out[m.id] = keys.some(u => u.includes(`/${m.repo}/`) && u.includes('decoder_model_merged'))
  } catch { /* cache storage unavailable: treat as nothing downloaded */ }
  return out
}

interface SpeechState {
  enabled: boolean
  model: ModelState
  progress: number            // 0..1 while downloading
  device: string
  voice: boolean
  level: number
  speechSec: number           // seconds of speech heard since the last reset
  guesses: Guess[]            // best first
  modelId: string
  cached: Record<string, boolean>
  mode: TextMode
  lines: Line[]
  working: number             // transcription jobs waiting or running
  busy: boolean
  lastMs: number
  error: string
  setEnabled: (on: boolean) => void
  setModelId: (id: string) => void
  setMode: (m: TextMode) => void
  clearLines: () => void
  reset: () => void
}

const RATE = 16000
const MIN_SEC = 4             // speech needed before the first guess
const EVERY_SEC = 3           // then another look after this much new speech
const MAX_SEC = 15            // look at the most recent speech only
const UTT_GAP = 0.6           // seconds of quiet that end an utterance
const UTT_MIN = 1.0           // shortest utterance worth transcribing
const UTT_MAX = 5            // longest piece handed to the model (it works on 30 s windows)
const MAX_LINES = 60
const DECAY = 0.7             // how much of the earlier evidence is kept when new evidence arrives

const saved = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const keep = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }
const initialModel = MODELS.find(m => m.id === saved('speech.model') && (!m.needsGpu || hasWebGpu()))?.id ?? 'tiny'
const initialMode = (TEXT_ENABLED && ['off', 'transcribe', 'translate'].includes(saved('speech.mode') ?? '') ? saved('speech.mode') : 'off') as TextMode

export const useSpeechStore = create<SpeechState>((set, get) => ({
  enabled: false, model: 'off', progress: 0, device: '', voice: false, level: 0, speechSec: 0, guesses: [], busy: false, lastMs: 0, error: '',
  modelId: initialModel, cached: {}, mode: initialMode, lines: [], working: 0,
  setEnabled: on => { set({ enabled: on }); if (on) engine.start(); else engine.stop() },
  setModelId: id => {
    keep('speech.model', id); set({ modelId: id })
    if (get().enabled) engine.loadModel()            // switching while on: fetch (or reuse) the new one right away
  },
  setMode: m => { if (!TEXT_ENABLED) return; keep('speech.mode', m); set({ mode: m }); engine.dropUtterance() },
  clearLines: () => set({ lines: [] }),
  reset: () => { engine.clear(); set({ guesses: [], speechSec: 0 }) },
}))
void cachedModels().then(cached => useSpeechStore.setState({ cached }))

class SpeechEngine {
  private unsub: (() => void) | null = null
  private unsubReset: (() => void) | null = null
  private unsubTune: (() => void) | null = null
  private worker: Worker | null = null
  private vad = new VoiceDetector()
  private voiced: Float32Array[] = []
  private voicedSamples = 0
  private sinceLook = 0
  private score = new Float32Array(LANGUAGE_COUNT)
  private evidence = 0
  private reqId = 0
  // resampler state
  private pos = 0
  private tail = 0
  private lastUi = 0
  // utterances for transcribing
  private utt: Float32Array[] = []
  private uttSamples = 0
  private uttVoiced = false
  private fed = 0
  private lastVoicedAt = 0
  private lineId = 0
  private jobs = new Map<number, { mhz: number; lang: string; task: TextMode }>()
  private lastText = ''

  start() {
    this.unsub ??= kiwiAudio.subscribe((s, rate) => this.feed(s, rate))
    this.unsubReset ??= kiwiAudio.onReset(() => this.clear())
    // A new frequency or mode is a different signal: forget what the last one sounded like.
    let last = ''
    this.unsubTune ??= useReceiverStore.subscribe(s => {
      const d = selectTuned(s)
      const k = d ? `${Math.round(d.frequencyHz / 500)}|${d.mode}` : ''
      if (k !== last) { last = k; this.clear() }
    })
    if (useSpeechStore.getState().model === 'off' || useSpeechStore.getState().model === 'error') this.loadModel()
    void cachedModels().then(cached => useSpeechStore.setState({ cached }))
  }

  stop() {
    this.unsub?.(); this.unsub = null
    this.unsubReset?.(); this.unsubReset = null
    this.unsubTune?.(); this.unsubTune = null
    useSpeechStore.setState({ voice: false, level: 0 })
  }

  dropUtterance() { this.utt = []; this.uttSamples = 0; this.uttVoiced = false }

  clear() {
    this.dropUtterance()
    this.vad.reset(); this.voiced = []; this.voicedSamples = 0; this.sinceLook = 0; this.score.fill(0); this.evidence = 0; this.pos = 0; this.tail = 0
    useSpeechStore.setState({ guesses: [], speechSec: 0 })
  }

  loadModel() {
    const info = MODELS.find(m => m.id === useSpeechStore.getState().modelId) ?? MODELS[0]
    useSpeechStore.setState({ model: 'loading', progress: 0, error: '', busy: false, working: 0, device: '' })
    this.jobs.clear()
    this.worker?.terminate()
    const w = new Worker(new URL('./speechWorker.ts', import.meta.url), { type: 'module' })
    this.worker = w
    w.onmessage = e => {
      const m = e.data
      if (m.type === 'progress') useSpeechStore.setState({ progress: m.total ? m.loaded / m.total : 0 })
      else if (m.type === 'ready') {
        useSpeechStore.setState({ model: 'ready', progress: 1, device: m.device })
        void cachedModels().then(cached => useSpeechStore.setState({ cached }))
      }
      else if (m.type === 'result') this.onResult(m.logp as Float32Array, m.ms as number)
      else if (m.type === 'text') this.onText(m.id as number, String(m.text))
      else if (m.type === 'error') {
        const ready = useSpeechStore.getState().model === 'ready'
        this.jobs.delete(m.id as number)
        useSpeechStore.setState({ model: ready ? 'ready' : 'error', busy: false, working: this.jobs.size, error: String(m.message) })
      }
    }
    w.postMessage({ type: 'load', repo: info.repo, encoder: info.encoder, webgpu: hasWebGpu() })
  }

  /** Samples at the receiver's rate in, 16 kHz out (linear interpolation: plenty for speech). */
  private resample(x: Float32Array, rate: number): Float32Array {
    const step = rate / RATE
    if (step >= 1.5) {                           // coming down (wide FM at 48 kHz): average first so high sounds do not fold back
      const w = Math.round(step)
      const y = new Float32Array(x.length)
      let acc = 0
      for (let i = 0; i < x.length; i++) { acc += x[i]; if (i >= w) acc -= x[i - w]; y[i] = acc / Math.min(i + 1, w) }
      x = y
    }
    const out: number[] = []
    let pos = this.pos                           // where the next output falls, counted from the start of this chunk (-1..0 = between chunks)
    while (pos < x.length - 1) {
      let v: number
      if (pos < 0) v = this.tail + (x[0] - this.tail) * (pos + 1)
      else { const i = Math.floor(pos); v = x[i] + (x[i + 1] - x[i]) * (pos - i) }
      out.push(v)
      pos += step
    }
    this.pos = pos - x.length
    this.tail = x[x.length - 1] ?? this.tail
    return Float32Array.from(out)
  }

  private feed(samples: Float32Array, rate: number) {
    const st = useSpeechStore.getState()
    if (!st.enabled) return
    const x = this.resample(samples, rate)
    this.fed += x.length
    this.vad.push(x, frame => {
      this.utt.push(frame); this.uttSamples += frame.length; this.lastVoicedAt = this.fed
      this.voiced.push(frame); this.voicedSamples += frame.length; this.sinceLook += frame.length
      const max = MAX_SEC * RATE
      while (this.voicedSamples > max && this.voiced.length) this.voicedSamples -= this.voiced.shift()!.length
    })
    if (this.vad.state.voice) this.uttVoiced = true
    if (this.uttSamples > 0 && (this.fed - this.lastVoicedAt >= UTT_GAP * RATE || this.uttSamples >= UTT_MAX * RATE)) this.endUtterance()
    const now = performance.now()
    if (now - this.lastUi > 150) {
      this.lastUi = now
      const v = this.vad.state
      if (v.voice !== st.voice || Math.abs(v.level - st.level) > 0.05) useSpeechStore.setState({ voice: v.voice, level: v.level })
    }
    // Look when there is enough speech, the model is ready and idle, and the last second really sounded like voice.
    const s = useSpeechStore.getState()
    const sec = this.voicedSamples / RATE
    if (s.model === 'ready' && !s.busy && this.vad.state.voice && sec >= MIN_SEC && this.sinceLook / RATE >= (this.evidence ? EVERY_SEC : MIN_SEC)) this.look()
  }

  /** A pause: hand what was said to the model, unless it was too short or never really sounded like speech. */
  private endUtterance() {
    const st = useSpeechStore.getState()
    // The model is behind: keep collecting and send one longer piece next time, rather than dropping what was said.
    if (st.mode !== 'off' && this.jobs.size >= 2 && this.uttSamples < UTT_MAX * 2 * RATE) return
    const audio = new Float32Array(this.uttSamples)
    let o = 0
    for (const f of this.utt) { audio.set(f, o); o += f.length }
    const ok = this.uttVoiced && this.uttSamples >= UTT_MIN * RATE
    this.dropUtterance()
    if (!ok || st.mode === 'off' || st.model !== 'ready') return
    const top = st.guesses[0]
    const lang = top && top.p >= 0.5 ? top.code : null      // unsure: let the model decide for itself
    const d = selectTuned(useReceiverStore.getState())
    const id = ++this.reqId
    this.jobs.set(id, { mhz: d ? d.frequencyHz / 1e6 : 0, lang: lang ?? '', task: st.mode })
    useSpeechStore.setState({ working: this.jobs.size })
    this.worker?.postMessage({ type: 'transcribe', id, audio, language: lang, task: st.mode }, [audio.buffer])
  }

  private onText(id: number, raw: string) {
    const job = this.jobs.get(id)
    this.jobs.delete(id)
    const text = raw.replace(/\s+/g, ' ').trim()
    useSpeechStore.setState({ working: this.jobs.size })
    if (!job || !keepText(text, this.lastText)) return
    this.lastText = text
    const line: Line = { id: ++this.lineId, t: Date.now(), text, lang: job.lang, task: job.task, mhz: job.mhz }
    useSpeechStore.setState(s => ({ lines: [...s.lines, line].slice(-MAX_LINES) }))
  }

  private look() {
    const audio = new Float32Array(this.voicedSamples)
    let o = 0
    for (const f of this.voiced) { audio.set(f, o); o += f.length }
    this.sinceLook = 0
    useSpeechStore.setState({ busy: true })
    this.worker?.postMessage({ type: 'detect', id: ++this.reqId, audio }, [audio.buffer])
  }

  private onResult(logp: Float32Array, ms: number) {
    // Earlier evidence fades a little and the new look is added, then the whole thing is turned back into percentages.
    for (let i = 0; i < LANGUAGE_COUNT; i++) this.score[i] = this.score[i] * DECAY + logp[i]
    this.evidence++
    let mx = -Infinity
    for (const v of this.score) if (v > mx) mx = v
    let z = 0
    const p = Array.from(this.score, v => { const e = Math.exp(v - mx); z += e; return e })
    const guesses = p.map((e, i) => ({ code: LANGUAGES[i].code, name: LANGUAGES[i].name, p: e / z }))
      .sort((a, b) => b.p - a.p).slice(0, 4)
    useSpeechStore.setState({ guesses, busy: false, lastMs: ms, speechSec: this.voicedSamples / RATE })
  }
}

/** Whisper invents text on noise: stock phrases, endless repeats, bare punctuation. Throw those away. */
const STOCK = /^(thank you\.?|thanks for watching\.?|thanks for watching!?|you|bye\.?|\.+|\[.*\]|\(.*\)|♪.*)$/i
function keepText(t: string, prev: string): boolean {
  if (t.length < 4 || STOCK.test(t) || t === prev) return false
  const words = t.toLowerCase().split(' ')
  if (words.length >= 6 && new Set(words).size <= words.length / 4) return false   // "la la la la la ..."
  return true
}

const engine = new SpeechEngine()
