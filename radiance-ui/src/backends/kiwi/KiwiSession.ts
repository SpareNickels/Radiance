// Direct browser client for a KiwiSDR receiver.
//
// Protocol notes (from jks-prv/kiwiclient, kiwi/client.py):
//   - Two WebSockets per listener: /kiwi/<ts>/SND (audio) and /kiwi/<ts>/W/F (waterfall).
//     The /kiwi/ prefix matters: many receivers accept the bare /<ts>/SND form and then never answer.
//     Both use the same <ts> so the receiver counts them as one user.
//   - Client → server: text "SET key=value ..." commands.
//   - Server → client: binary frames tagged "MSG" | "SND" | "W/F" (first 3 bytes).
//   - SND: tag(3) flags(1) seq(u32 LE) smeter(u16 BE) samples...
//         samples = big-endian int16 when compression is off.
//         dBm = 0.1 * smeter - 127
//   - W/F: tag(3) skip(1) x_bin(u32 LE) flags_zoom(u32 LE) seq(u32 LE) bins(1024 × u8)
//         dBm = byte - 255 + wfCal
//   - MSG: tag(3) skip(1) "name=value name=value ..."
//
// Everything here is verified against the python client only; behavior on a
// live receiver should be checked (see TODO markers).

export type KiwiStatus = 'connecting' | 'open' | 'closed' | 'error'

export interface KiwiCallbacks {
  onStatus:    (status: KiwiStatus, message?: string) => void
  /** startKHz / zoom come from the row header, so the window is always exact. */
  onWaterfall: (row: Float32Array, seq: number, startKHz: number, zoom: number) => void
  /** gapPackets > 0 means that many audio packets were lost just before this one. */
  onAudio:     (samples: Float32Array, sampleRate: number, gapPackets: number) => void
  onSmeter:    (dbm: number) => void
  onInfo:      (info: KiwiInfo) => void
  /** Receiver self-description; called as pieces arrive (merge them). */
  onDetails?:  (d: KiwiDetails) => void
}

export interface KiwiInfo {
  maxFreqKHz: number     // receiver bandwidth in kHz (30000 for a standard Kiwi)
  sampleRate: number     // audio sample rate advertised by the receiver (≈12000)
  wfCal:      number
  zoomMax:    number
  /** Where the receiver's band starts (kHz). 0 for a Kiwi; an OpenWebRX receiver is set to some slice of spectrum. */
  bandStartKHz?: number
}

export interface KiwiTune {
  mod:     string   // kiwi mode name: am, usb, lsb, cw, nbfm, ...
  freqKHz: number
  lowCut:  number   // Hz relative to carrier
  highCut: number
}

/** What the receiver says about itself (from its config and connect messages). All optional. */
export interface KiwiDetails {
  name?: string; device?: string; location?: string; grid?: string; aslM?: string
  antenna?: string; gps?: string; owner?: string; adminEmail?: string
  audioRateHz?: number
  /** 0 = the receiver has no zoom of its own (OpenWebRX): the page crops instead. Unset = a Kiwi. */
  zoomMax?: number
  /** The frequencies this receiver can be tuned to right now (Hz): a Kiwi's whole range, or the slice an OpenWebRX is set to. */
  rangeHz?: [number, number]
  /** OpenWebRX only: the band setups (profiles) the owner offers, and which one is active. */
  profiles?: { id: string; name: string }[]
  profileId?: string
  version?: string; rxChans?: number; noPwdChans?: number; myChan?: number; inactivityMins?: number; ipLimitMins?: number
}

export interface KiwiConnectOptions {
  host:      string
  port:      number
  secure:    boolean
  /** What kind of receiver this is. Defaults to a KiwiSDR. */
  kind?:     'kiwi' | 'openwebrx'
  /** Go through this server's /relay/kiwi endpoint (for plain ws:// receivers on an HTTPS page). */
  relay?:    boolean
  password?: string
  ident?:    string
}

/** The receiver's AGC. decay is in ms; thresh in dB; gain applies when AGC is off. */
export interface KiwiAgc { on: boolean; hang: boolean; thresh: number; slope: number; decay: number; gain: number }
export const DEFAULT_AGC: KiwiAgc = { on: true, hang: false, thresh: -100, slope: 6, decay: 1000, gain: 50 }

const WF_BINS = 1024
export const KIWI_MAX_ZOOM = 14

const decoder = new TextDecoder()

export class KiwiSession {
  private snd: WebSocket | null = null
  private wf:  WebSocket | null = null
  private keepalive: ReturnType<typeof setInterval> | null = null
  private closed = false

  private info: KiwiInfo = { maxFreqKHz: 30000, sampleRate: 12000, wfCal: -13, zoomMax: KIWI_MAX_ZOOM }
  private audioRateSent = false
  private sndReady = false
  private lastSndSeq: number | null = null
  private wfReady  = false

  // Last requested state, replayed once the receiver says it is ready.
  private tune: KiwiTune = { mod: 'am', freqKHz: 10000, lowCut: -4900, highCut: 4900 }
  private zoom = 0
  private cfKHz = 15000
  private agc: KiwiAgc = { ...DEFAULT_AGC }

  private opts: KiwiConnectOptions
  private cb: KiwiCallbacks

  // How far the conversation with the receiver has got, so a stall can say where it stopped.
  private socketsOpen = { snd: false, wf: false }
  private gotMsg = false
  private gotAudio = false
  private gotWf = false
  private lastData = 0
  private watchdog: ReturnType<typeof setInterval> | null = null
  private startedAt = 0

  constructor(opts: KiwiConnectOptions, cb: KiwiCallbacks) {
    this.opts = opts
    this.cb = cb
  }

  get currentInfo(): KiwiInfo { return this.info }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  connect(initialTune: KiwiTune, zoom: number, cfKHz: number, agc?: KiwiAgc) {
    if (agc) this.agc = { ...agc }
    this.tune = initialTune
    this.zoom = zoom
    this.cfKHz = cfKHz
    this.closed = false
    this.socketsOpen = { snd: false, wf: false }
    this.gotMsg = this.gotAudio = this.gotWf = false
    this.lastData = 0
    this.startedAt = Date.now()
    this.cb.onStatus('connecting')
    this.watchdog = setInterval(() => this.checkProgress(), 1000)

    const ts = Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000)
    const base = this.opts.relay
      ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/relay/kiwi/${this.opts.host}:${this.opts.port}/${ts}`
      : `${this.opts.secure ? 'wss' : 'ws'}://${this.opts.host}:${this.opts.port}/kiwi/${ts}`

    // EXPERIMENT: see visitStatic(). Direct connections visit the receiver's web files first; the relay does it server-side.
    void (this.opts.relay ? Promise.resolve() : this.visitStatic()).then(() => {
      if (this.closed) return
      try {
        this.snd = this.open(`${base}/SND`, 'snd')
        this.wf  = this.open(`${base}/W/F`, 'wf')
      } catch (e) {
        this.fail(e instanceof Error ? e.message : String(e))
        return
      }

      this.keepalive = setInterval(() => {
        this.send(this.snd, 'SET keepalive')
        this.send(this.wf,  'SET keepalive')
      }, 1000)

      // The receiver judges us ~10 s after connecting and clears its download count each time, so visit again just before.
      if (!this.opts.relay) setTimeout(() => { if (!this.closed) void this.visitStatic() }, 7000)
    })
  }

  /**
   * EXPERIMENT. Many KiwiSDRs count how many of their own web files a listener's IP has downloaded; ~10 s after
   * connecting, a client with fewer than 3 is treated as an outside app and kicked (`too_busy=0`) when the
   * receiver allows 0 outside apps. Fetch a few small, meaningful pages first (status, version, config, home), as a normal browser tab would.
   * no-cors: we can't read the replies, we only need the receiver to serve them.
   * Switch off from the console with: localStorage.setItem('radiance.noVisit', '1')
   */
  private async visitStatic() {
    if (localStorage.getItem('radiance.noVisit') === '1') return
    const origin = `${this.opts.secure ? 'https' : 'http'}://${this.opts.host}:${this.opts.port}`
    const paths = ['/status', '/VER', '/snr', '/']   // status = name/location/antenna/users; VER = firmware; snr = noise-level report
    const t0 = Date.now()
    const results = await Promise.allSettled(paths.map(p =>
      fetch(origin + p, { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(4000) })))
    console.info(`[kiwi] visited ${results.filter(r => r.status === 'fulfilled').length}/${paths.length} web files in ${Date.now() - t0} ms`)
  }

  disconnect() {
    this.closed = true
    if (this.keepalive) clearInterval(this.keepalive)
    this.keepalive = null
    this.stopWatchdog()
    this.snd?.close()
    this.wf?.close()
    this.snd = this.wf = null
    this.cb.onStatus('closed')
  }

  // ── Live control ──────────────────────────────────────────────────────────

  setTune(t: KiwiTune) {
    this.tune = t
    if (this.sndReady) this.sendTune()
  }

  /** Move/zoom the waterfall window. cfKHz is the window center. */
  setView(zoom: number, cfKHz: number) {
    this.zoom = Math.max(0, Math.min(KIWI_MAX_ZOOM, Math.round(zoom)))
    this.cfKHz = cfKHz
    if (this.wfReady) this.sendZoom()
  }

  /** Receiver-side AGC. Remembered, so a reconnect (or the first connect) starts with the same settings. */
  setAgc(p: Partial<KiwiAgc>) {
    this.agc = { ...this.agc, ...p }
    const a = this.agc
    this.send(this.snd, `SET agc=${a.on ? 1 : 0} hang=${a.hang ? 1 : 0} thresh=${Math.round(a.thresh)} slope=${a.slope} decay=${a.decay} manGain=${Math.round(a.gain)}`)
  }

  spanKHz(zoom = this.zoom) { return this.info.maxFreqKHz / Math.pow(2, zoom) }

  // ── Sockets ───────────────────────────────────────────────────────────────

  private open(url: string, kind: 'snd' | 'wf'): WebSocket {
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'

    ws.onopen = () => {
      // kiwiclient sends "SET auth t=kiwi p=<password>" first, empty password allowed.
      this.send(ws, `SET auth t=kiwi p=${this.opts.password ?? ''}`)
      this.socketsOpen[kind] = true
      console.info(`[kiwi] ${kind} socket open after ${Date.now() - this.startedAt} ms`)
    }
    ws.onmessage = ev => {
      if (typeof ev.data === 'string') { console.info(`[kiwi] ${kind} text frame:`, ev.data.slice(0, 200)); return }
      this.onFrame(new Uint8Array(ev.data as ArrayBuffer), kind)
    }
    ws.onerror = () => this.fail(`WebSocket error (${kind}) — ${this.opts.relay ? 'relay refused (host not in the catalog/allowlist?) or receiver unreachable' : 'receiver unreachable, busy, or blocked as mixed content'}`)
    ws.onclose = ev => {
      if (this.closed) return
      this.fail(this.gotAudio || this.gotWf
        ? `The receiver closed the connection (${kind})`
        : `The receiver closed the connection before sending any audio or waterfall (${kind}, code ${ev.code}${ev.reason ? `: ${ev.reason}` : ''}). It may be restricted, full or restarting.`)
    }
    return ws
  }

  private send(ws: WebSocket | null, text: string) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(text)
  }

  /** Called every second: turns silence into an error that says what was missing. */
  private checkProgress() {
    if (this.closed) return
    const wait = (Date.now() - this.startedAt) / 1000
    const where = `${this.opts.host}:${this.opts.port}`
    const open = this.socketsOpen.snd || this.socketsOpen.wf
    if (!open) {
      if (wait > 15) this.fail(`No answer from ${where} after 15 seconds. The receiver may be offline, or its port may not be open to the internet.`)
    } else if (!this.gotMsg) {
      if (wait > 12) this.fail(`${where} accepted the connection but never replied. It may be overloaded or not a KiwiSDR.`)
    } else if (!this.gotAudio && !this.gotWf) {
      if (wait > 20) this.fail(`Connected to ${where}, but it sent no audio or waterfall data. It may be overloaded, restricted or very slow.`)
    } else if (Date.now() - this.lastData > 20_000) {
      this.fail(`${where} stopped sending data.`)
    }
  }

  private stopWatchdog() {
    if (this.watchdog) clearInterval(this.watchdog)
    this.watchdog = null
  }

  /** Real audio or waterfall has arrived: only now is the receiver actually working. */
  private noteData(kind: 'audio' | 'wf') {
    this.lastData = Date.now()
    const first = !this.gotAudio && !this.gotWf
    if (kind === 'audio') this.gotAudio = true; else this.gotWf = true
    if (first) {
      console.info(`[kiwi] first ${kind} data after ${this.lastData - this.startedAt} ms`)
      this.cb.onStatus('open')
    }
  }

  private fail(message: string) {
    if (this.closed) return
    this.closed = true
    this.stopWatchdog()
    console.warn('[kiwi] failed:', message)
    if (this.keepalive) clearInterval(this.keepalive)
    this.snd?.close()
    this.wf?.close()
    this.cb.onStatus('error', message)
  }

  // ── Frames ────────────────────────────────────────────────────────────────

  private onFrame(u8: Uint8Array, kind: 'snd' | 'wf') {
    if (u8.length < 4) return
    const tag = String.fromCharCode(u8[0], u8[1], u8[2])
    if (tag === 'MSG') this.onMsg(u8, kind)
    else if (tag === 'SND') this.onSnd(u8)
    else if (tag === 'W/F') this.onWf(u8)
  }

  private onMsg(u8: Uint8Array, kind: 'snd' | 'wf') {
    const text = decoder.decode(u8.subarray(4))
    this.gotMsg = true
    console.debug(`[kiwi] ${kind} MSG`, text.length > 300 ? text.slice(0, 300) + '…' : text)
    const kv: Record<string, string> = {}
    for (const part of text.split(' ')) {
      if (!part) continue
      const i = part.indexOf('=')
      kv[i < 0 ? part : part.slice(0, i)] = i < 0 ? '' : part.slice(i + 1)
    }

    if ('too_busy' in kv) {
      // A genuinely full receiver reports its listener count (e.g. too_busy=8). too_busy=0 comes from the
      // receiver's "outside apps" limit: ~10 s after connecting it decides we are not its own web page
      // and, with 0 slots allowed for apps, kicks us. See rx/support_stats.cpp in the KiwiSDR source.
      return this.fail(kv.too_busy === '0'
        ? `${this.opts.host}:${this.opts.port} turned this connection away. It only accepts listeners from its own web page, not outside apps.`
        : 'Receiver is full (all channels busy)')
    }
    if ('down' in kv)     return this.fail('Receiver is down')
    // badp=0 means authentication succeeded; non-zero codes are failures.
    if (kv.badp !== undefined && kv.badp !== '0')
      return this.fail(kv.badp === '1'
        ? (this.opts.password
            ? 'Password incorrect'
            // Kiwis that reserve some channels for password holders answer an anonymous listener with
            // badp=1 once the open channels are taken, so this usually means "full", not "locked".
            : 'Receiver refused an anonymous listener: it needs a password, or its password-free channels are all in use (try again shortly)')
        : `Authentication refused (badp=${kv.badp})`)

    this.readDetails(kv)

    if (kv.bandwidth)   this.info.maxFreqKHz = parseFloat(kv.bandwidth) / 1000
    if (kv.wf_cal)      this.info.wfCal = parseInt(kv.wf_cal, 10)
    if (kv.sample_rate) this.info.sampleRate = parseFloat(kv.sample_rate)

    if (kv.audio_rate && kind === 'snd' && !this.audioRateSent) {
      this.audioRateSent = true
      this.send(this.snd, `SET AR OK in=${kv.audio_rate} out=44100`)
    }

    if (kv.sample_rate && kind === 'snd') {
      this.send(this.snd, 'SET squelch=0 max=0')
      this.send(this.snd, 'SET genattn=0')
      this.send(this.snd, 'SET gen=0 mix=-1')
      this.send(this.snd, `SET ident_user=${encodeURIComponent(this.opts.ident ?? 'Radiance')}`)
      this.send(this.snd, 'SET compression=0')           // raw big-endian int16
      this.setAgc({})
      this.sendTune()
      this.send(this.snd, 'SET keepalive')
      this.sndReady = true
      this.cb.onInfo({ ...this.info })
    }

    if ('wf_setup' in kv) {
      this.sendZoom()
      this.send(this.wf, 'SET maxdb=-10 mindb=-110')
      this.send(this.wf, 'SET wf_speed=4')               // 1..4, 4 = fastest (~23 rows/s)
      this.send(this.wf, 'SET wf_comp=0')                // raw u8 bins
      this.send(this.wf, `SET ident_user=${encodeURIComponent(this.opts.ident ?? 'Radiance')}`)
      this.send(this.wf, 'SET keepalive')
      this.wfReady = true
      this.cb.onInfo({ ...this.info })
    }
  }

  private readDetails(kv: Record<string, string>) {
    if (!this.cb.onDetails) return
    const d: KiwiDetails = {}
    if (kv.version_maj) d.version = `v${kv.version_maj}.${kv.version_min ?? '0'}`
    if (kv.sample_rate) d.audioRateHz = Math.round(parseFloat(kv.sample_rate))
    if (kv.rx_chans)    d.rxChans = parseInt(kv.rx_chans, 10)
    if (kv.chan_no_pwd) d.noPwdChans = parseInt(kv.chan_no_pwd, 10)
    if (kv.rx_chan)     d.myChan = parseInt(kv.rx_chan, 10)
    if (kv.load_cfg) {
      try {
        const j = JSON.parse(decodeURIComponent(kv.load_cfg)) as Record<string, unknown>
        const str = (k: string) => {
          const v = j[k]
          if (typeof v !== 'string' || !v.trim()) return undefined
          try { return decodeURIComponent(v).trim() } catch { return v.trim() }
        }
        d.name = str('rx_name'); d.device = str('rx_device'); d.location = str('rx_location')
        d.grid = str('rx_grid'); d.antenna = str('rx_antenna'); d.gps = str('rx_gps')
        d.owner = str('owner_info'); d.adminEmail = str('admin_email')
        if (j.rx_asl !== undefined && j.rx_asl !== '') d.aslM = String(j.rx_asl)
        if (typeof j.inactivity_timeout_mins === 'number' && j.inactivity_timeout_mins > 0) d.inactivityMins = j.inactivity_timeout_mins
        // Per-IP listening allowance over 24 hours; the receiver leaves it out or sets 0 when there is none.
        if (typeof j.ip_limit_mins === 'number' && j.ip_limit_mins > 0) d.ipLimitMins = j.ip_limit_mins
      } catch { /* config not JSON — ignore */ }
    }
    for (const k of Object.keys(d) as (keyof KiwiDetails)[]) if (d[k] === undefined) delete d[k]
    if (Object.keys(d).length) this.cb.onDetails(d)
  }

  private sendTune() {
    const t = this.tune
    this.send(this.snd, `SET mod=${t.mod} low_cut=${t.lowCut} high_cut=${t.highCut} freq=${t.freqKHz.toFixed(3)}`)
  }

  private sendZoom() {
    this.send(this.wf, `SET zoom=${this.zoom} cf=${this.cfKHz.toFixed(3)}`)
  }

  private onSnd(u8: Uint8Array) {
    // tag(3) flags(1) seq(4) smeter(2) data
    if (u8.length < 10) return
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
    const flags = u8[3]
    const smeter = dv.getUint16(8, false)
    const seq = dv.getUint32(4, true)
    let gap = 0
    if (this.lastSndSeq !== null) {
      const missed = (seq - this.lastSndSeq - 1) >>> 0
      if (missed > 0 && missed < 1000) gap = missed
    }
    this.lastSndSeq = seq
    this.noteData('audio')
    this.cb.onSmeter(0.1 * smeter - 127)

    if (flags & 0x08) return          // stereo/IQ modes not supported yet
    if (flags & 0x10) return          // ADPCM — we request compression=0, so ignore stray frames

    const n = (u8.length - 10) >> 1
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) out[i] = dv.getInt16(10 + i * 2, false) / 32768
    this.cb.onAudio(out, this.info.sampleRate, gap)
  }

  private onWf(u8: Uint8Array) {
    // tag(3) skip(1) x_bin(4) flags_zoom(4) seq(4) bins...
    if (u8.length < 16 + 8) return
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
    const xBin = dv.getUint32(4, true)
    const zoom = dv.getUint32(8, true) & 0xffff
    const seq = dv.getUint32(12, true)
    // x_bin is the index of the first bin on a 2^14 × 1024 grid spanning the whole band.
    const startKHz = xBin / (WF_BINS * (1 << KIWI_MAX_ZOOM)) * this.info.maxFreqKHz
    this.noteData('wf')
    const n = Math.min(WF_BINS, u8.length - 16)
    const row = new Float32Array(n)
    const cal = this.info.wfCal
    for (let i = 0; i < n; i++) row[i] = u8[16 + i] - 255 + cal
    this.cb.onWaterfall(row, seq, startKHz, zoom)
  }
}
