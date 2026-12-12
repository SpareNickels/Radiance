// Bridges a KiwiSession into the receiver store so the existing rack modules
// (spectrum/waterfall, VFO, demod) work unchanged against a remote receiver.
//
// Mapping:
//   Kiwi waterfall window  →  "hardware span"  (hwCenterHz / sampleRateHz)
//   Kiwi's single channel  →  one demod with id KIWI_DEMOD_ID
//   Kiwi zoom/pan          →  setHwCenter() / zoomBy()

import type {
  ConnectionStatus, DemodDescriptor, DemodMode, ReceiverState,
  SignalMetrics, WaterfallLine,
} from '../../types/radio'
import { KiwiSession, KIWI_MAX_ZOOM, DEFAULT_AGC, type KiwiAgc, type KiwiConnectOptions, type KiwiInfo } from './KiwiSession'
import { OwrxSession, type OwrxCallbacks } from './OwrxSession'
import { kiwiAudio } from './KiwiAudio'
import { useKiwiDetails } from './kiwiDetails'
import { PASSBANDS, type PresetMode } from '../../lib/bands'

export const KIWI_DEMOD_ID = 'kiwi'

export interface KiwiBridge {
  getState:     () => ReceiverState
  patchState:   (fn: (s: ReceiverState) => ReceiverState) => void
  setStatus:    (s: ConnectionStatus, message?: string) => void
  emitWaterfall:(l: WaterfallLine) => void
  emitMetrics:  (m: SignalMetrics) => void
  onZoom?:      (zoom: number) => void
}

const KIWI_MODES: Record<DemodMode, string> = {
  AM: 'am', FM: 'nbfm', NFM: 'nbfm', WFM: 'nbfm',
  USB: 'usb', LSB: 'lsb', CW: 'cw', DSBSC: 'am',
}

export function createKiwiController(bridge: KiwiBridge) {
  let owrx = false                 // OpenWebRX tells wide and narrow FM apart; a Kiwi has one FM mode
  const modName = (m: DemodMode) => (owrx && m === 'WFM' ? 'wfm' : KIWI_MODES[m])
  let session: KiwiSession | OwrxSession | null = null
  // What we have asked the receiver for (sent throttled) ...
  let reqZoom = 4
  let reqCf = 15000
  // ... and what the rows actually show (read from each row header).
  let pubZoom = 4
  let pubCf = 15000
  let info: KiwiInfo = { maxFreqKHz: 30000, sampleRate: 12000, wfCal: -13, zoomMax: KIWI_MAX_ZOOM }
  let noiseEst = -120
  let lastMetrics = 0
  let agc: KiwiAgc = { ...DEFAULT_AGC }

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
    return bridge.getState().demods.find(d => d.id === KIWI_DEMOD_ID)
  }

  function applyDemod(d: DemodDescriptor) {
    bridge.patchState(s => ({
      ...s,
      demods: [d],
      view: { ...s.view, activeDemodId: KIWI_DEMOD_ID },
    }))
    session?.setTune({
      mod: modName(d.mode), freqKHz: d.frequencyHz / 1000,
      lowCut: Math.round(d.filterLowHz), highCut: Math.round(d.filterHighHz),
    })
  }

  return {
    get active() { return session !== null },
    get zoom() { return reqZoom },
    get zoomMax() { return info.zoomMax },

    connect(opts: KiwiConnectOptions, startHz = 10_000_000, startMode: DemodMode = 'AM', startZoom = 4) {
      this.disconnect()
      info = { maxFreqKHz: 30000, sampleRate: 12000, wfCal: -13, zoomMax: KIWI_MAX_ZOOM }
      owrx = opts.kind === 'openwebrx'
      reqZoom = pubZoom = startZoom
      noiseEst = -120
      bridge.setStatus('Connecting')
      useKiwiDetails.getState().begin({ host: opts.host, port: opts.port, secure: opts.secure })
      if (opts.kind === 'openwebrx') useKiwiDetails.getState().merge({ zoomMax: 0 })

      // The filter that goes with the starting mode (a shared link can start in any of them: wideband FM needs 150 kHz).
      const [startLo, startHi] = PASSBANDS[(startMode === 'FM' ? 'NFM' : startMode === 'DSBSC' ? 'AM' : startMode) as PresetMode] ?? PASSBANDS.AM
      const startD: DemodDescriptor = {
        id: KIWI_DEMOD_ID, frequencyHz: startHz, mode: startMode,
        filterLowHz: startLo, filterHighHz: startHi,
        squelchDb: -120, squelchEnabled: false,
      }

      const callbacks: OwrxCallbacks = {
        onStatus: (st, msg) => {
          if (st === 'open')   bridge.setStatus('Receiving')
          if (st === 'closed') bridge.setStatus('Disconnected')
          if (st === 'error')  { bridge.setStatus('Error', msg); this.teardown() }
        },
        onDetails: d => useKiwiDetails.getState().merge(d),
        onInfo: (i: KiwiInfo) => {
          info = i
          const lo = (i.bandStartKHz ?? 0) * 1000
          useKiwiDetails.getState().merge({ rangeHz: [lo, lo + i.maxFreqKHz * 1000] })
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
            useKiwiDetails.getState().merge({ zoomMax: rowZoom })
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
        onAudio: (samples: Float32Array, rate: number, gap: number) => kiwiAudio.push(samples, rate, gap),
        onBandChange: () => kiwiAudio.reset(),     // drop audio queued from the old band (its rate and content differ)
        onRetune: (hz: number, mod: string, lo: number, hi: number) => {
          const m = (mod === 'wfm' ? 'WFM' : Object.entries(KIWI_MODES).find(([, v]) => v === mod)?.[0] ?? 'AM') as DemodMode
          bridge.patchState(s => ({ ...s, demods: [{ id: KIWI_DEMOD_ID, frequencyHz: hz, mode: m, filterLowHz: lo, filterHighHz: hi, squelchDb: -120, squelchEnabled: false }], view: { ...s.view, activeDemodId: KIWI_DEMOD_ID } }))
        },
        onSmeter: (dbm: number) => {
          // Slow-attack/fast-release floor tracker so SNR is meaningful.
          noiseEst = dbm < noiseEst ? dbm : noiseEst + (dbm - noiseEst) * 0.002
          const now = performance.now()
          if (now - lastMetrics < 250) return
          lastMetrics = now
          bridge.emitMetrics({
            demodId: KIWI_DEMOD_ID, signalDbm: dbm, noiseFloorDbm: noiseEst,
            snrDb: Math.max(0, dbm - noiseEst), squelched: false,
          })
        },
      }
      session = opts.kind === 'openwebrx' ? new OwrxSession(opts, callbacks) : new KiwiSession(opts, callbacks)

      const cf = clampCenter(startHz / 1000, reqZoom)
      reqCf = cf
      bridge.patchState(s => ({ ...s, demods: [startD], view: { ...s.view, activeDemodId: KIWI_DEMOD_ID } }))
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
      useKiwiDetails.getState().clear()
      if (viewTimer) { clearTimeout(viewTimer); viewTimer = null }
      kiwiAudio.reset()
      bridge.patchState(s => ({ ...s, demods: [], view: { ...s.view, activeDemodId: null } }))
    },

    /** Re-center the waterfall window (replaces hardware retune). */
    recenter(hz: number) {
      reqCf = clampCenter(hz / 1000, reqZoom)
      scheduleView()
    },

    /** Jump the window to a zoom level centered on a frequency (band presets). */
    setView(z: number, centerHz: number) {
      reqZoom = Math.max(0, Math.min(zMax(), Math.round(z)))
      reqCf = clampCenter(centerHz / 1000, reqZoom)
      scheduleView()
    },

    /** Remembered across connects, so the saved AGC setting applies to the next receiver too. */
    /** OpenWebRX: switch to another of the receiver's band setups. */
    selectProfile(id: string) { if (session instanceof OwrxSession) session.selectProfile(id) },

    setAgc(p: Partial<KiwiAgc>) { agc = { ...agc, ...p }; session?.setAgc(p) },

    /** Drag-pan: shift the window by deltaHz. Returns how far it actually moved (less than asked at a band edge). */
    panBy(deltaHz: number) {
      const before = reqCf
      reqCf = clampCenter(reqCf + deltaHz / 1000, reqZoom)
      if (reqCf !== before) scheduleView()
      return (reqCf - before) * 1000
    },

    /** Zoom one level, keeping the frequency under the cursor fixed. */
    zoomAt(zoomIn: boolean, pivotHz: number, pivotFrac: number) {
      const z = Math.max(0, Math.min(zMax(), reqZoom + (zoomIn ? 1 : -1)))
      if (z === reqZoom) return
      reqZoom = z
      const span = info.maxFreqKHz / Math.pow(2, z)
      reqCf = clampCenter(pivotHz / 1000 - (pivotFrac - 0.5) * span, z)
      scheduleView()
    },

    zoomBy(delta: number) {
      const z = Math.max(0, Math.min(zMax(), reqZoom + delta))
      if (z === reqZoom) return
      reqZoom = z
      const center = demod()?.frequencyHz ?? bridge.getState().hardware.hwCenterHz
      reqCf = clampCenter(center / 1000, z)
      scheduleView()
    },

    tune(hz: number, mode: DemodMode, lo: number, hi: number) {
      applyDemod({
        id: KIWI_DEMOD_ID, frequencyHz: hz, mode,
        filterLowHz: lo, filterHighHz: hi, squelchDb: -120, squelchEnabled: false,
      })
    },
  }
}

export type KiwiController = ReturnType<typeof createKiwiController>
