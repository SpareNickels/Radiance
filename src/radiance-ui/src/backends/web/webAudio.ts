// Playback and a sample tap for a web receiver's audio, through the browser's Web Audio API.
//
// Samples are always tapped (so scopes keep running) but only played while
// `enabled`. Playback runs in an AudioWorklet that owns a small jitter buffer:
//   • incoming 12 kHz chunks go into a FIFO, resampled to the device rate on read
//   • the read rate is nudged ±2 % to hold ~250 ms of cushion, so network jitter
//     and the Kiwi/sound-card clock difference never build into gaps or lag
//   • Stop (flush) silences instantly instead of letting queued audio play out

import { audioFx } from './audioFx'

type SampleListener = (samples: Float32Array, sampleRate: number, gapPackets?: number) => void

const TARGET_SEC = 0.25
const STALL_MS = 3_000   // this long without samples means the audio has stopped

const WORKLET_SOURCE = `
const MASK = (1 << 17) - 1;
class WebPlayer extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.ring = new Float32Array(MASK + 1);
    this.w = 0; this.r = 0;
    this.inRate = (options.processorOptions && options.processorOptions.inRate) || 12000;
    this.target = Math.round(this.inRate * ${TARGET_SEC});
    this.primed = false; this.trim = 0; this.underruns = 0; this.blocks = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'samples') {
        if (m.rate && m.rate !== this.inRate) { this.inRate = m.rate; this.target = Math.round(m.rate * ${TARGET_SEC}); }
        const s = m.samples;
        for (let i = 0; i < s.length; i++) this.ring[(this.w++) & MASK] = s[i];
        if (this.w - this.r > MASK - 4096) this.r = this.w - this.target;   // overrun: drop oldest
      } else if (m.type === 'flush') {
        this.r = this.w; this.primed = false; this.trim = 0;
      }
    };
  }
  process(inputs, outputs) {
    const chans = outputs[0];
    const out = chans[0];
    const n = out.length;
    if (!this.primed) {
      if (this.w - this.r >= this.target * 0.8) this.primed = true;
      else { out.fill(0); for (let c = 1; c < chans.length; c++) chans[c].fill(0); this.report(); return true; }
    }
    const fill = this.w - this.r;
    const err = Math.max(-1, Math.min(1, (fill - this.target) / this.target));
    this.trim += (err * 0.02 - this.trim) * 0.02;                           // slow, inaudible drift trim
    const ratio = (this.inRate / sampleRate) * (1 + this.trim);
    for (let i = 0; i < n; i++) {
      const ri = Math.floor(this.r);
      if (ri + 1 >= this.w) { out.fill(0, i); this.primed = false; this.underruns++; break; }
      const f = this.r - ri;
      out[i] = this.ring[ri & MASK] * (1 - f) + this.ring[(ri + 1) & MASK] * f;
      this.r += ratio;
    }
    for (let c = 1; c < chans.length; c++) chans[c].set(out);
    this.report();
    return true;
  }
  report() {
    if (++this.blocks % 64 === 0)
      this.port.postMessage({ type: 'stats', fillSec: (this.w - this.r) / this.inRate, underruns: this.underruns, trim: this.trim });
  }
}
registerProcessor('web-player', WebPlayer);
`

class WebAudio {
  private ctx:  AudioContext | null = null
  private gain: GainNode | null = null
  private node: AudioWorkletNode | null = null
  private loading: Promise<void> | null = null
  private listeners = new Set<SampleListener>()
  private stateListeners = new Set<(playing: boolean) => void>()
  private resetListeners = new Set<() => void>()
  private enabled = false
  private volume = 0.75
  private muted = false
  private ducked = false
  private duckListeners = new Set<(on: boolean) => void>()
  private lastSampleAt = Number.NEGATIVE_INFINITY

  /** Latest buffer health reported by the worklet (for diagnostics). */
  stats = { fillSec: 0, underruns: 0, trim: 0 }

  get playing() { return this.enabled }

  /** Whether samples are reaching the listeners just now, played or not. */
  get arriving() { return performance.now() - this.lastSampleAt < STALL_MS }

  subscribe(fn: SampleListener) {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  /** Called when the stream is discarded (receiver changed or dropped). */
  onReset(fn: () => void) {
    this.resetListeners.add(fn)
    return () => { this.resetListeners.delete(fn) }
  }

  onPlayingChange(fn: (playing: boolean) => void) {
    this.stateListeners.add(fn)
    return () => { this.stateListeners.delete(fn) }
  }

  async setEnabled(on: boolean) {
    if (on === this.enabled) return
    if (on) {
      this.enabled = true                       // reflect the click immediately
      this.stateListeners.forEach(fn => fn(true))
      try {
        await this.ready()
        await this.ctx!.resume()
        this.node!.port.postMessage({ type: 'flush' })
      } catch (e) {
        console.error('[web audio] failed to start', e)
        this.enabled = false
        this.stateListeners.forEach(fn => fn(false))
      }
    } else {
      this.enabled = false
      this.node?.port.postMessage({ type: 'flush' })   // instant silence
      this.stateListeners.forEach(fn => fn(false))
    }
  }

  setVolume(volume: number, muted: boolean) {
    this.volume = volume
    this.muted = muted
    this.applyGain()
  }

  /** Silence what is played without changing the volume or mute setting (the recorder's replay uses it). The audio
   *  keeps flowing to everything that listens in: decoders, the waveform, the recorder's buffer. */
  setDuck(on: boolean) {
    this.ducked = on
    this.applyGain()
    this.duckListeners.forEach(fn => fn(on))
  }

  /** Whether live audio is silenced just now, for players of their own (a local radio's demodulators) to follow. */
  get isDucked() { return this.ducked }

  onDuckChange(fn: (on: boolean) => void) {
    this.duckListeners.add(fn)
    return () => { this.duckListeners.delete(fn) }
  }

  private applyGain() {
    if (this.gain && this.ctx)
      this.gain.gain.setTargetAtTime(this.muted || this.ducked ? 0 : this.volume, this.ctx.currentTime, 0.02)
  }

  /** Audio that is played somewhere else (a local radio's demodulator) offered to the same listeners: decoders, the waveform,
   *  the recorder. Nothing is played from here. */
  tap(samples: Float32Array, rate: number) {
    this.lastSampleAt = performance.now()
    this.listeners.forEach(fn => fn(samples, rate, 0))
  }

  push(samples: Float32Array, rate: number, gapPackets = 0) {
    this.lastSampleAt = performance.now()
    this.listeners.forEach(fn => fn(samples, rate, gapPackets))
    if (!this.enabled || !this.node) return
    // Copy: listeners may keep the original array for later drawing. Only the played audio is cleaned up.
    const out = samples.slice()
    if (audioFx.active) audioFx.process(out, rate)
    this.node.port.postMessage({ type: 'samples', samples: out, rate })
  }

  /** Receiver changed or dropped: discard buffered audio but keep the listening state. */
  reset() {
    this.lastSampleAt = Number.NEGATIVE_INFINITY
    this.resetListeners.forEach(fn => fn())
    audioFx.reset()
    this.node?.port.postMessage({ type: 'flush' })
  }

  private ready(): Promise<void> {
    if (this.loading) return this.loading
    this.loading = (async () => {
      const ctx = new AudioContext()
      const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }))
      try { await ctx.audioWorklet.addModule(url) } finally { URL.revokeObjectURL(url) }
      const node = new AudioWorkletNode(ctx, 'web-player', {
        numberOfInputs: 0, outputChannelCount: [2], processorOptions: { inRate: 12000 },
      })
      node.port.onmessage = e => { if (e.data?.type === 'stats') this.stats = e.data }
      const gain = ctx.createGain()
      gain.gain.value = this.muted || this.ducked ? 0 : this.volume
      node.connect(gain).connect(ctx.destination)
      this.ctx = ctx; this.node = node; this.gain = gain
    })()
    this.loading.catch(() => { this.loading = null })
    return this.loading
  }
}

export const webAudio = new WebAudio()

// Dev-only handle for inspecting buffer health from the browser console.
if (import.meta.env.DEV) (window as unknown as { __webAudio: WebAudio }).__webAudio = webAudio
