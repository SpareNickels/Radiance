// Browser client for an OpenWebRX / OpenWebRX+ receiver.
//
// Protocol, as observed from a live receiver and the project's documentation:
//   - One WebSocket at ws(s)://host:port/ws/.
//   - Client sends the text "SERVER DE CLIENT client=... type=receiver"; the server answers
//     "CLIENT DE SERVER server=openwebrx version=...".
//   - Client then sends JSON: {type:"connectionproperties", params:{output_rate, hd_output_rate}} and
//     {type:"dspcontrol", action:"start", params:{offset_freq, mod, low_cut, high_cut, squelch_level}}.
//   - Server sends JSON ({type:"config"|"receiver_details"|"smeter"|...}) and binary frames whose first
//     byte says what follows: 1 = waterfall row, 2 = audio, 3 = secondary waterfall, 4 = HD audio.
//   - Audio is 16-bit mono at output_rate, usually IMA-ADPCM compressed with a "SYNC" marker every
//     1001 bytes that carries the decoder's state. Waterfall rows are int16/100 dB, also ADPCM, with 10
//     warm-up samples at the front, or raw float32 when compression is off.
//
// The receiver runs the demodulator itself and shows its whole band at once: there is no server-side
// zoom, and "tuning" means moving the audio offset inside the band it is currently set to.
//
// Presents the same surface as KiwiSession so the controller can drive either.

import type { KiwiCallbacks, KiwiConnectOptions, KiwiInfo, KiwiTune, KiwiAgc } from './KiwiSession'

const FFT_PAD = 10
const AUDIO_RATE = 12000
const HD_AUDIO_RATE = 48000      // wideband FM comes as a separate, higher-rate audio stream

const INDEX_TABLE = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8]
const STEP_TABLE = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118,
  130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060,
  1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484,
  7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
]

/** IMA ADPCM, two samples per byte (low nibble first), in the form OpenWebRX's encoder produces. */
export class ImaAdpcm {
  private stepIndex = 0
  private predictor = 0
  private step = 0           // the encoder starts from zero, so the decoder must too
  // Audio framing: "SYNC" + int16 stepIndex + int16 predictor, then 1001 bytes of nibbles, repeating.
  private phase: 0 | 1 | 2 = 0
  private matched = 0
  private hdr = new Uint8Array(4)
  private hdrN = 0
  private left = 0

  reset() { this.stepIndex = 0; this.predictor = 0; this.step = 0; this.phase = 0; this.matched = 0; this.hdrN = 0; this.left = 0 }

  private nibble(n: number): number {
    this.stepIndex = Math.min(88, Math.max(0, this.stepIndex + INDEX_TABLE[n]))
    let diff = this.step >> 3
    if (n & 1) diff += this.step >> 2
    if (n & 2) diff += this.step >> 1
    if (n & 4) diff += this.step
    if (n & 8) diff = -diff
    this.predictor = Math.min(32767, Math.max(-32768, this.predictor + diff))
    this.step = STEP_TABLE[this.stepIndex]
    return this.predictor
  }

  /** Plain stream (waterfall rows). */
  decode(data: Uint8Array): Int16Array {
    const out = new Int16Array(data.length * 2)
    for (let i = 0; i < data.length; i++) { out[2 * i] = this.nibble(data[i] & 15); out[2 * i + 1] = this.nibble(data[i] >> 4) }
    return out
  }

  /** Stream with SYNC markers (audio). Keeps its place between calls. */
  decodeSynced(data: Uint8Array): Int16Array {
    const out = new Int16Array(data.length * 2)
    let o = 0
    for (let i = 0; i < data.length; i++) {
      const b = data[i]
      if (this.phase === 0) {
        if (b === 'SYNC'.charCodeAt(this.matched)) this.matched++
        else this.matched = b === 83 ? 1 : 0
        if (this.matched === 4) { this.phase = 1; this.hdrN = 0 }
      } else if (this.phase === 1) {
        this.hdr[this.hdrN++] = b
        if (this.hdrN === 4) {
          const v = new DataView(this.hdr.buffer)
          this.stepIndex = v.getInt16(0, true); this.predictor = v.getInt16(2, true)
          this.left = 1001; this.phase = 2
        }
      } else {
        out[o++] = this.nibble(b & 15); out[o++] = this.nibble(b >> 4)
        if (--this.left === 0) { this.phase = 0; this.matched = 0 }
      }
    }
    return out.subarray(0, o)
  }
}

interface OwrxConfig {
  samp_rate?: number; center_freq?: number; fft_size?: number
  audio_compression?: string; fft_compression?: string
  start_mod?: string; start_offset_freq?: number
  sdr_id?: string; profile_id?: string
}

const MODS: Record<string, string> = { am: 'am', usb: 'usb', lsb: 'lsb', cw: 'cw', nbfm: 'nfm', wfm: 'wfm' }

export type OwrxCallbacks = KiwiCallbacks & {
  /** The receiver's own band does not contain the requested frequency: tuned here instead. */
  onRetune?: (hz: number, mod: string, lowCut: number, highCut: number) => void
  /** The receiver switched to another band setup. */
  onBandChange?: () => void
}

export class OwrxSession {
  private ws: WebSocket | null = null
  private closed = false
  private ready = false              // handshake answered
  private cfg: OwrxConfig = {}
  private audioCodec = new ImaAdpcm()
  private fftCodec = new ImaAdpcm()
  private tune: KiwiTune = { mod: 'am', freqKHz: 0, lowCut: -4900, highCut: 4900 }
  private seq = 0
  private gotWf = false
  private watchdog: ReturnType<typeof setInterval> | null = null
  private startedAt = 0
  private lastData = 0
  private pinUntil = 0
  private cfHz = NaN
  private sampHz = NaN

  private opts: KiwiConnectOptions
  private cb: OwrxCallbacks

  constructor(opts: KiwiConnectOptions, cb: OwrxCallbacks) { this.opts = opts; this.cb = cb }

  get currentInfo(): KiwiInfo | null { return Number.isFinite(this.sampHz) ? this.info() : null }

  private info(): KiwiInfo {
    return { maxFreqKHz: this.sampHz / 1000, bandStartKHz: (this.cfHz - this.sampHz / 2) / 1000, sampleRate: AUDIO_RATE, wfCal: 0, zoomMax: 0 }
  }

  connect(initialTune: KiwiTune, _zoom?: number, _cfKHz?: number, _agc?: KiwiAgc) {
    this.tune = initialTune
    this.closed = false
    this.startedAt = Date.now()
    this.cb.onStatus('connecting')
    this.watchdog = setInterval(() => this.checkProgress(), 1000)
    const url = this.opts.relay
      ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/relay/owrx/${this.opts.host}:${this.opts.port}`
      : `${this.opts.secure ? 'wss' : 'ws'}://${this.opts.host}:${this.opts.port}/ws/`
    try {
      const ws = new WebSocket(url)
      ws.binaryType = 'arraybuffer'
      ws.onopen = () => ws.send('SERVER DE CLIENT client=radiance type=receiver')
      ws.onmessage = e => this.onMessage(e)
      ws.onerror = () => this.fail(`Could not reach ${this.opts.host}:${this.opts.port}. It may be offline, or it may not allow connections from this page.`)
      ws.onclose = e => {
        if (this.closed) return
        this.fail(e.code === 1006 ? `${this.opts.host}:${this.opts.port} closed the connection straight away.` : 'The receiver closed the connection.')
      }
      this.ws = ws
    } catch (e) { this.fail(e instanceof Error ? e.message : String(e)) }
  }

  disconnect() {
    this.closed = true
    this.switchTimers.forEach(clearTimeout)
    this.stopWatchdog()
    this.ws?.close()
    this.ws = null
    this.cb.onStatus('closed')
  }

  private fail(msg: string) {
    if (this.closed) return
    this.closed = true
    this.stopWatchdog()
    this.ws?.close()
    this.cb.onStatus('error', msg)
  }

  private stopWatchdog() { if (this.watchdog) clearInterval(this.watchdog); this.watchdog = null }

  private checkProgress() {
    if (this.closed) return
    const now = Date.now()
    if (now - this.startedAt > 12000 && !this.ready) this.fail(`${this.opts.host}:${this.opts.port} accepted the connection but never replied.`)
    else if (this.ready && now - this.startedAt > 15000 && !this.gotWf) this.fail('The receiver connected but sent no waterfall data.')
    else if (this.lastData && now - this.lastData > 10000) this.fail('The receiver stopped sending data.')
  }

  private send(obj: unknown) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj)) }

  // ── Control ───────────────────────────────────────────────────────────────

  setTune(t: KiwiTune) {
    this.tune = t
    if (this.ready) this.sendTune()
  }

  /** No server-side zoom or pan here: the whole band is always on screen. */
  setView(_zoom: number, _cfKHz: number) { /* nothing to do */ }
  setAgc(_p: Partial<KiwiAgc>) { /* the receiver's AGC is not exposed */ }

  /** Switch to another band setup the owner offers (the id looks like "sdr|profile"). The new band arrives as a config message. */
  selectProfile(id: string) {
    this.pinUntil = Date.now() + 6000          // the receiver can report the old setup for a moment: trust the choice just made
    this.cb.onDetails?.({ profileId: id })
    const ask = () => this.send({ type: 'selectprofile', params: { profile: id } })
    ask()
    // Receivers sometimes let a request slip by. Ask once more if nothing moved, then show what is really selected.
    this.switchTimers.forEach(clearTimeout)
    this.switchTimers = [
      setTimeout(() => { if (!this.closed) ask() }, 4000),
      setTimeout(() => { this.pinUntil = 0; this.reportProfile() }, 9000),
    ]
  }

  private switchTimers: ReturnType<typeof setTimeout>[] = []
  private reportProfile() {
    if (Date.now() < this.pinUntil) return
    if (this.cfg.sdr_id && this.cfg.profile_id) this.cb.onDetails?.({ profileId: `${this.cfg.sdr_id}|${this.cfg.profile_id}` })
  }

  private sendTune(start = false) {
    if (!Number.isFinite(this.cfHz)) return
    const offset = Math.round(this.tune.freqKHz * 1000 - this.cfHz)
    if (Math.abs(offset) > this.sampHz / 2) return        // outside the band this receiver is set to
    this.send({
      type: 'dspcontrol', ...(start ? { action: 'start' } : {}),
      params: { offset_freq: offset, mod: MODS[this.tune.mod] ?? this.tune.mod, low_cut: this.tune.lowCut, high_cut: this.tune.highCut, squelch_level: -150 },
    })
  }

  // ── Incoming ──────────────────────────────────────────────────────────────

  private onMessage(e: MessageEvent) {
    this.lastData = Date.now()
    if (typeof e.data === 'string') {
      if (e.data.startsWith('CLIENT DE SERVER')) {
        this.ready = true
        this.send({ type: 'connectionproperties', params: { output_rate: AUDIO_RATE, hd_output_rate: HD_AUDIO_RATE } })
        // Start right away so audio does not wait for the config; the offset is corrected once the band is known.
        this.send({ type: 'dspcontrol', action: 'start' })
        return
      }
      let j: { type?: string; value?: unknown }
      try { j = JSON.parse(e.data) } catch { return }
      if (j.type === 'config') this.onConfig(j.value as OwrxConfig)
      else if (j.type === 'smeter') { const v = Number(j.value); if (v > 0) this.cb.onSmeter(10 * Math.log10(v)) }
      else if (j.type === 'profiles') this.cb.onDetails?.({ profiles: (j.value as { id: string; name: string }[]).map(p => ({ id: String(p.id), name: String(p.name) })) })
      else if (j.type === 'receiver_details') this.onDetails(j.value as Record<string, unknown>)
      else if (j.type === 'sdr_error' || j.type === 'demodulator_error') this.fail(`${this.opts.host}:${this.opts.port} reports a problem: ${String(j.value)}`)
      else if (j.type === 'backoff') this.fail('The receiver is asking clients to wait. Try again in a little while.')
      return
    }
    const bytes = new Uint8Array(e.data as ArrayBuffer)
    if (bytes.length < 2) return
    const body = bytes.subarray(1)
    if (bytes[0] === 1) this.onFft(body)
    else if (bytes[0] === 2) this.onAudioFrame(body, AUDIO_RATE)
    else if (bytes[0] === 4) this.onAudioFrame(body, HD_AUDIO_RATE)
  }

  private onConfig(c: OwrxConfig) {
    const first = !Number.isFinite(this.cfHz)
    this.cfg = { ...this.cfg, ...c }
    const cf = this.cfg.center_freq, sr = this.cfg.samp_rate
    if (typeof cf !== 'number' || typeof sr !== 'number') return
    const moved = cf !== this.cfHz || sr !== this.sampHz
    if (moved) { this.switchTimers.forEach(clearTimeout); this.switchTimers = []; this.pinUntil = 0 }   // the band we asked for arrived
    this.reportProfile()
    this.cfHz = cf; this.sampHz = sr
    if (!moved) return
    this.fftCodec.reset()
    this.audioCodec.reset()          // the old stream's framing must not leak into the new one
    this.cb.onInfo(this.info())
    if (!first) this.cb.onBandChange?.()
    // A frequency outside this receiver's band (the Kiwi default, or after switching profile): use what it starts on.
    const want = this.tune.freqKHz * 1000
    if (!(Math.abs(want - cf) <= sr / 2)) {
      const mod = Object.entries(MODS).find(([, v]) => v === this.cfg.start_mod)?.[0] ?? 'am'
      // Some owners misconfigure the start frequency (a MHz figure typed as Hz): fall back to the middle of the band.
      const off = this.cfg.start_offset_freq ?? 0
      const hz = Math.abs(off) <= sr / 2 ? cf + off : cf
      this.tune = { mod, freqKHz: hz / 1000, lowCut: mod === 'wfm' ? -75000 : mod === 'lsb' ? -2700 : mod === 'cw' ? -400 : mod === 'usb' ? 300 : -4900, highCut: mod === 'wfm' ? 75000 : mod === 'lsb' ? -300 : mod === 'cw' ? 400 : mod === 'usb' ? 2700 : 4900 }
      this.cb.onRetune?.(hz, mod, this.tune.lowCut, this.tune.highCut)
    }
    // A different SDR gets a fresh demodulator on the server that only produces audio once started; starting again on
    // the same one is harmless.
    this.sendTune(true)
  }

  private onDetails(d: Record<string, unknown>) {
    const s = (k: string) => (typeof d[k] === 'string' && d[k] ? String(d[k]).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : undefined)
    const gps = d.receiver_gps as { lat?: number; lon?: number } | undefined
    this.cb.onDetails?.({
      name: s('receiver_name'), location: s('receiver_location'), device: s('photo_title'),
      owner: s('receiver_admin'), version: typeof d.openwebrx_version === 'string' ? d.openwebrx_version : undefined,
      gps: gps?.lat !== undefined ? `${gps.lat.toFixed(4)}, ${gps.lon?.toFixed(4)}` : undefined,
      zoomMax: 0,
    })
  }

  private onFft(body: Uint8Array) {
    if (!Number.isFinite(this.cfHz)) return
    let row: Float32Array
    if (this.cfg.fft_compression === 'adpcm') {
      this.fftCodec.reset()
      const i16 = this.fftCodec.decode(body)
      row = new Float32Array(i16.length - FFT_PAD)
      for (let i = 0; i < row.length; i++) row[i] = i16[i + FFT_PAD] / 100
    } else {
      row = new Float32Array(body.slice().buffer)
    }
    if (!this.gotWf) { this.gotWf = true; this.cb.onStatus('open') }
    this.cb.onWaterfall(row, this.seq++, (this.cfHz - this.sampHz / 2) / 1000, 0)
  }

  private onAudioFrame(body: Uint8Array, rate: number) {
    const i16 = this.cfg.audio_compression === 'adpcm' ? this.audioCodec.decodeSynced(body) : new Int16Array(body.slice().buffer)
    if (i16.length === 0) return
    const out = new Float32Array(i16.length)
    for (let i = 0; i < i16.length; i++) out[i] = i16[i] / 32768
    this.cb.onAudio(out, rate, 0)
  }
}
