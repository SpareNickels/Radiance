// What every web receiver session (a KiwiSDR or an OpenWebRX) has in common: how it is started, what it reports back, and what
// it can be asked to do. The protocol-specific parts are in KiwiSession.ts and OwrxSession.ts.

export type WebStatus = 'connecting' | 'open' | 'closed' | 'error'

export interface WebCallbacks {
  onStatus:    (status: WebStatus, message?: string) => void
  /** startKHz / zoom come from the row header, so the window is always exact. */
  onWaterfall: (row: Float32Array, seq: number, startKHz: number, zoom: number) => void
  /** gapPackets > 0 means that many audio packets were lost just before this one. */
  onAudio:     (samples: Float32Array, sampleRate: number, gapPackets: number) => void
  onSmeter:    (dbm: number) => void
  onInfo:      (info: WebInfo) => void
  /** Receiver self-description; called as pieces arrive (merge them). */
  onDetails?:  (d: WebDetails) => void
}

export interface WebInfo {
  maxFreqKHz: number     // receiver bandwidth in kHz (30000 for a standard Kiwi)
  sampleRate: number     // audio sample rate advertised by the receiver (≈12000)
  wfCal:      number
  zoomMax:    number
  /** Where the receiver's band starts (kHz). 0 for a Kiwi; an OpenWebRX receiver is set to some slice of spectrum. */
  bandStartKHz?: number
}

export interface WebTune {
  mod:     string   // kiwi mode name: am, usb, lsb, cw, nbfm, ...
  freqKHz: number
  lowCut:  number   // Hz relative to carrier
  highCut: number
}

/** What the receiver says about itself (from its config and connect messages). All optional. */
export interface WebDetails {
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

export interface WebConnectOptions {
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
export interface WebAgc { on: boolean; hang: boolean; thresh: number; slope: number; decay: number; gain: number }
export const DEFAULT_AGC: WebAgc = { on: true, hang: false, thresh: -100, slope: 6, decay: 1000, gain: 50 }
