// The web backend: a public receiver (a KiwiSDR or an OpenWebRX) reached from the browser.
//
// It bridges a session into the receiver store so the rack modules (spectrum/waterfall, tuner, demod) work the same against a
// remote receiver as against a radio on this computer.
//
// Mapping:
//   the receiver's waterfall window  becomes the "hardware span"  (hwCenterHz / sampleRateHz)
//   the receiver's single channel    becomes one demod with id WEB_DEMOD_ID
//   the receiver's zoom and pan      become recenter(), zoomAt(), panBy() and the web-only zoomStep() and setView()

import type {
  ConnectionStatus, DemodDescriptor, DemodMode,
  SignalMetrics, WaterfallLine,
} from '../../types/radio'
import { isInSpan } from '../../types/radio'
import { isCropped, type BackendHost, type Crop, type RadioBackend } from '../radioBackend'
import { KiwiSession, KIWI_MAX_ZOOM } from './KiwiSession'
import { DEFAULT_AGC, type WebAgc, type WebConnectOptions, type WebInfo } from './webTypes'
import { OwrxSession, type OwrxCallbacks } from './OwrxSession'
import { webAudio } from './webAudio'
import { useWebDetails } from './webDetails'
import { PASSBANDS, type PresetMode } from '../../lib/bands'
import { DEMO } from '../../lib/demo'
import { DemoSession } from '../demo/DemoSession'

/** A web receiver has exactly one channel; this is its demodulator id. */
export const WEB_DEMOD_ID = 'web'

export interface WebBridge extends BackendHost {
  setStatus:    (s: ConnectionStatus, message?: string) => void
  emitWaterfall:(l: WaterfallLine) => void
  emitMetrics:  (m: SignalMetrics) => void
  onZoom?:      (zoom: number) => void
}

/** The deepest zoom the connected receiver offers (an OpenWebRX offers none). */
const remoteZoomMax = () => useWebDetails.getState().details.zoomMax ?? KIWI_MAX_ZOOM

const KIWI_MODES: Record<DemodMode, string> = {
  AM: 'am', FM: 'nbfm', NFM: 'nbfm', WFM: 'nbfm',
  USB: 'usb', LSB: 'lsb', CW: 'cw', DSBSC: 'am',
}

export function createWebBackend(bridge: WebBridge) {
  let owrx = false                 // OpenWebRX tells wide and narrow FM apart; a Kiwi has one FM mode
  const modName = (m: DemodMode) => (owrx && m === 'WFM' ? 'wfm' : KIWI_MODES[m])
  let session: KiwiSession | OwrxSession | DemoSession | null = null
  // What we have asked the receiver for (sent throttled) ...
  let reqZoom = 4
  let reqCf = 15000
  // ... and what the rows actually show (read from each row header).
  let pubZoom = 4
  let pubCf = 15000
  let info: WebInfo = { maxFreqKHz: 30000, sampleRate: 12000, wfCal: -13, zoomMax: KIWI_MAX_ZOOM }
  let noiseEst = -120
  let lastMetrics = 0
  let agc: WebAgc = { ...DEFAULT_AGC }

  const zMax = () => info.zoomMax
  function clampCenter(cfKHz: number, z: number) {
    const span = info.maxFreqKHz / Math.pow(2, z)
    const start = info.bandStartKHz ?? 0
    return Math.max(start + span / 2, Math.min(start + info.maxFreqKHz - span / 2, cfKHz))
  }

  // View commands can arrive far faster than a receiver should be asked to
  // retune (wheel notches, drag-pan). Send at most ~12/s, always the latest.
  let viewTimer: ReturnType<typeof setTimeout> | null = null
  let lastViewSend = 0
  function scheduleView() {
    if (viewTimer) return
    const wait = Math.max(0, 80 - (performance.now() - lastViewSend))
    viewTimer = setTimeout(() => {
      viewTimer = null
      lastViewSend = performance.now()
      session?.setView(reqZoom, reqCf)
    }, wait)
  }

  /** Publish the waterfall window the rows describe as the "hardware span". */
  function publishSpan(cfKHz: number, zoom = pubZoom) {
    pubZoom = zoom
    pubCf = cfKHz
    bridge.onZoom?.(zoom)
    const spanHz = (info.maxFreqKHz / Math.pow(2, zoom)) * 1000
    const cfHz = cfKHz * 1000
    bridge.patchState(s => ({
      ...s,
      hardware: {
        ...s.hardware,
        hwCenterHz: cfHz, sampleRateHz: spanHz,
        spanLowHz: cfHz - spanHz / 2, spanHighHz: cfHz + spanHz / 2,
      },
      view: { ...s.view, viewCenterHz: cfHz, zoomStart: 0, zoomEnd: 1 },
    }))
  }

  function demod(): DemodDescriptor | undefined {
    return bridge.getState().demods.find(d => d.id === WEB_DEMOD_ID)
  }

  function applyDemod(d: DemodDescriptor) {
    bridge.patchState(s => ({
      ...s,
      demods: [d],
      view: { ...s.view, activeDemodId: WEB_DEMOD_ID },
    }))
    session?.setTune({
      mod: modName(d.mode), freqKHz: d.frequencyHz / 1000,
      lowCut: Math.round(d.filterLowHz), highCut: Math.round(d.filterHighHz),
    })
  }

  /** Whether a wheel notch or +/- press should go to the receiver (true) or crop what it already sent (false). */
  function serverZoomable(zoomIn: boolean, crop: Crop) {
    return !((zoomIn && pubZoom >= remoteZoomMax()) || (!zoomIn && isCropped(crop)))
  }

  const api = {
    kind: 'web' as const,
    get active() { return session !== null },
    get zoom() { return reqZoom },
    get zoomMax() { return info.zoomMax },

    connect(opts: WebConnectOptions, startHz = 10_000_000, startMode: DemodMode = 'AM', startZoom = 4) {
      this.disconnect()
      info = { maxFreqKHz: 30000, sampleRate: 12000, wfCal: -13, zoomMax: KIWI_MAX_ZOOM }
      owrx = opts.kind === 'openwebrx'
      reqZoom = pubZoom = startZoom
      noiseEst = -120
      bridge.setStatus('Connecting')
      useWebDetails.getState().begin({ host: opts.host, port: opts.port, secure: opts.secure })
      if (opts.kind === 'openwebrx') useWebDetails.getState().merge({ zoomMax: 0 })

      // The filter that goes with the starting mode (a shared link can start in any of them: wideband FM needs 150 kHz).
      const [startLo, startHi] = PASSBANDS[(startMode === 'FM' ? 'NFM' : startMode === 'DSBSC' ? 'AM' : startMode) as PresetMode] ?? PASSBANDS.AM
      const startD: DemodDescriptor = {
        id: WEB_DEMOD_ID, frequencyHz: startHz, mode: startMode,
        filterLowHz: startLo, filterHighHz: startHi,
        squelchDb: -120, squelchEnabled: false,
      }

      const callbacks: OwrxCallbacks = {
        onStatus: (st, msg) => {
          if (st === 'open')   bridge.setStatus('Receiving')
          if (st === 'closed') bridge.setStatus('Disconnected')
          if (st === 'error')  { bridge.setStatus('Error', msg); this.teardown() }
        },
        onDetails: d => useWebDetails.getState().merge(d),
        onInfo: (i: WebInfo) => {
          info = i
          const lo = (i.bandStartKHz ?? 0) * 1000
          useWebDetails.getState().merge({ rangeHz: [lo, lo + i.maxFreqKHz * 1000] })
          if (i.zoomMax === 0) reqZoom = pubZoom = 0       // no server-side zoom: the whole band is the view
          const cf = clampCenter(startHz / 1000, reqZoom)
          reqCf = cf
          publishSpan(cf, reqZoom)
        },
        onWaterfall: (row, seq, startKHz, rowZoom) => {
          // Rows say exactly which window they cover. If it differs from what the
          // axis currently shows (we zoomed/panned, or the receiver clamped the
          // window at a band edge), relabel the axis and drop rows that no longer line up.
          // A receiver may cap its zoom below the deepest level we know of (a Kiwi's limit is its own to set). If, well
          // after asking for more, its rows still show a shallower zoom, that is its limit: stop asking, so the
          // display can magnify what it sends instead of waiting for a level the receiver will never serve.
          if (rowZoom >= 1 && rowZoom < reqZoom && !viewTimer && performance.now() - lastViewSend > 3000) {
            info = { ...info, zoomMax: rowZoom }
            useWebDetails.getState().merge({ zoomMax: rowZoom })
            reqZoom = rowZoom
          }
          const span = info.maxFreqKHz / Math.pow(2, rowZoom)
          const cf = startKHz + span / 2
          const changed = rowZoom !== pubZoom || Math.abs(cf - pubCf) > span / 1024
          if (changed) publishSpan(cf, rowZoom)
          bridge.emitWaterfall({
            dbmBins: row as unknown as number[], seq, reset: changed,
            loHz: startKHz * 1000, hiHz: (startKHz + span) * 1000,
          })
        },
        onAudio: (samples: Float32Array, rate: number, gap: number) => webAudio.push(samples, rate, gap),
        onBandChange: () => webAudio.reset(),     // drop audio queued from the old band (its rate and content differ)
        onRetune: (hz: number, mod: string, lo: number, hi: number) => {
          const m = (mod === 'wfm' ? 'WFM' : Object.entries(KIWI_MODES).find(([, v]) => v === mod)?.[0] ?? 'AM') as DemodMode
          bridge.patchState(s => ({ ...s, demods: [{ id: WEB_DEMOD_ID, frequencyHz: hz, mode: m, filterLowHz: lo, filterHighHz: hi, squelchDb: -120, squelchEnabled: false }], view: { ...s.view, activeDemodId: WEB_DEMOD_ID } }))
        },
        onSmeter: (dbm: number) => {
          // Slow-attack/fast-release floor tracker so SNR is meaningful.
          noiseEst = dbm < noiseEst ? dbm : noiseEst + (dbm - noiseEst) * 0.002
          const now = performance.now()
          if (now - lastMetrics < 250) return
          lastMetrics = now
          bridge.emitMetrics({
            demodId: WEB_DEMOD_ID, signalDbm: dbm, noiseFloorDbm: noiseEst,
            snrDb: Math.max(0, dbm - noiseEst), squelched: false,
          })
        },
      }
      // In demo mode there is only ever the pretend receiver, whatever was asked for.
      session = DEMO ? new DemoSession(callbacks) : opts.kind === 'openwebrx' ? new OwrxSession(opts, callbacks) : new KiwiSession(opts, callbacks)

      const cf = clampCenter(startHz / 1000, reqZoom)
      reqCf = cf
      bridge.patchState(s => ({ ...s, demods: [startD], view: { ...s.view, activeDemodId: WEB_DEMOD_ID } }))
      publishSpan(cf, reqZoom)
      session.connect(
        { mod: modName(startMode), freqKHz: startHz / 1000, lowCut: startD.filterLowHz, highCut: startD.filterHighHz },
        reqZoom, cf, agc,
      )
    },

    disconnect() {
      session?.disconnect()
      this.teardown()
    },

    teardown() {
      session = null
      useWebDetails.getState().clear()
      if (viewTimer) { clearTimeout(viewTimer); viewTimer = null }
      webAudio.reset()
      bridge.patchState(s => ({ ...s, demods: [], view: { ...s.view, activeDemodId: null } }))
    },

    /** Re-center the waterfall window (the web receiver's version of retuning the hardware). */
    async recenter(hz: number) {
      reqCf = clampCenter(hz / 1000, reqZoom)
      scheduleView()
    },

    /** Jump the window to a zoom level centered on a frequency (band presets). */
    setView(z: number, centerHz: number) {
      reqZoom = Math.max(0, Math.min(zMax(), Math.round(z)))
      reqCf = clampCenter(centerHz / 1000, reqZoom)
      scheduleView()
    },

    /** OpenWebRX: switch to another of the receiver's band setups. */
    selectProfile(id: string) { if (session instanceof OwrxSession) session.selectProfile(id) },

    /** Remembered across connects, so the saved AGC setting applies to the next receiver too. */
    setAgc(p: Partial<WebAgc>) { agc = { ...agc, ...p }; session?.setAgc(p) },

    // ── RadioBackend ─────────────────────────────────────────────────────────

    tuned: (s: { demods: DemodDescriptor[] }) => s.demods.find(d => d.id === WEB_DEMOD_ID),

    /** The channel is always there, so "create" and "update" are the same thing: retune it. */
    async tune(_id: string | null, hz: number, mode: DemodMode, lo: number, hi: number) {
      if (!isInSpan(bridge.getState().hardware, hz)) await this.recenter(hz)
      applyDemod({
        id: WEB_DEMOD_ID, frequencyHz: hz, mode,
        filterLowHz: lo, filterHighHz: hi, squelchDb: -120, squelchEnabled: false,
      })
      return WEB_DEMOD_ID
    },

    select() {},

    /** The channel cannot be removed, only disconnected. */
    async removeDemod() {},
    async removeAllDemods() {},

    /** The audio arrives already demodulated and there is no signal level to gate on yet, so squelch does nothing here. */
    async setSquelch() {},

    zoomAt(zoomIn: boolean, pivotHz: number, pivotFrac: number, crop: Crop) {
      if (!serverZoomable(zoomIn, crop)) return false
      const z = Math.max(0, Math.min(zMax(), reqZoom + (zoomIn ? 1 : -1)))
      if (z === reqZoom) return true
      reqZoom = z
      const span = info.maxFreqKHz / Math.pow(2, z)
      reqCf = clampCenter(pivotHz / 1000 - (pivotFrac - 0.5) * span, z)
      scheduleView()
      return true
    },

    panBy(deltaHz: number, crop: Crop) {
      if (remoteZoomMax() === 0) return false   // no server-side window: slide the crop on screen
      if (isCropped(crop)) return false         // panning inside a crop on screen
      const before = reqCf
      reqCf = clampCenter(reqCf + deltaHz / 1000, reqZoom)
      if (reqCf !== before) scheduleView()
      return (reqCf - before) * 1000            // less than asked at a band edge
    },

    // ── Web only ─────────────────────────────────────────────────────────────

    /** The + and - buttons. False means the receiver is at its deepest zoom (or the picture is cropped), so crop on screen instead. */
    zoomStep(dir: 1 | -1, crop: Crop) {
      if (!serverZoomable(dir > 0, crop)) return false
      const z = Math.max(0, Math.min(zMax(), reqZoom + dir))
      if (z === reqZoom) return true
      reqZoom = z
      const center = demod()?.frequencyHz ?? bridge.getState().hardware.hwCenterHz
      reqCf = clampCenter(center / 1000, z)
      scheduleView()
      return true
    },
  }

  return api satisfies RadioBackend
}

export type WebBackend = ReturnType<typeof createWebBackend>
