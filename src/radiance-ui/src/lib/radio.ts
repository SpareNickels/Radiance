// The one way to change what the radio is tuned to.
//
// Modules fall into lanes (see MODULE_REGISTRY): controls own the tuning UI; displays can tune by
// clicking; decoders and memories ask the radio to move to a known frequency. They all go through
// `tuneTo`, so passband defaults and demod bookkeeping live in exactly one place.

import { useReceiverStore, selectBackend, selectTuned } from '../store/receiverStore'
import { canChangeDemod, isDeviceDemod } from './demodOwner'
import { PASSBANDS, type PresetMode } from './bands'
import type { DemodMode } from '../types/radio'
import { ensureBandFor } from './bandSwitch'
import { useTuneHistory } from '../store/tuneHistory'

export interface TuneRequest {
  hz:       number
  /** Omit to keep the current mode. */
  mode?:    DemodMode
  /** Passband edges relative to the dial. Omit to keep the current ones (or use the mode's default if the mode changes). */
  lowHz?:   number
  highHz?:  number
}

/** Retune the active demodulator (a web receiver's single channel, or the selected channel of a radio on this computer). */
export async function tuneTo(req: TuneRequest): Promise<void> {
  try { await doTune(req) }
  catch (e) {
    // A radio can refuse (a frequency it cannot reach, a mode it cannot do): say so rather than seeming to ignore the click.
    const msg = e instanceof Error ? e.message.replace(/^.*HubException:\s*/, '') : 'Could not tune'
    useTuneHistory.setState({ toast: { text: msg, at: Date.now() } })
  }
}

async function doTune(req: TuneRequest): Promise<void> {
  // An OpenWebRX shows one band at a time: a frequency in another band switches to it first (anything else passes straight through).
  if (!(await ensureBandFor(req.hz))) return
  const s = useReceiverStore.getState()
  // A selected channel that is someone else's is only listened to: tuning from here goes to this device's own.
  const shown = selectTuned(s)
  const demod = !shown || canChangeDemod(shown) ? shown : s.state.demods.find(isDeviceDemod)
  const mode = req.mode ?? demod?.mode
  if (!mode) return
  const modeChanged = !!demod && mode !== demod.mode
  const def = PASSBANDS[mode as PresetMode]
  const lo = req.lowHz ?? (modeChanged && def ? def[0] : demod?.filterLowHz ?? def?.[0] ?? -3000)
  const hi = req.highHz ?? (modeChanged && def ? def[1] : demod?.filterHighHz ?? def?.[1] ?? 3000)
  if (demod) { await s.updateDemod(demod.id, req.hz, mode, lo, hi); selectBackend(s).select(demod.id) }
  else { const id = await s.createDemod(req.hz, mode, lo, hi); if (id) s.setActiveDemod(id) }
}
