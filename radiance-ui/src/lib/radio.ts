// The one way to change what the radio is tuned to.
//
// Modules fall into lanes (see MODULE_REGISTRY): controls own the tuning UI; displays can tune by
// clicking; decoders and memories ask the radio to move to a known frequency. They all go through
// `tuneTo`, so passband defaults and demod bookkeeping live in exactly one place.

import { useReceiverStore } from '../store/receiverStore'
import { KIWI_DEMOD_ID } from '../backends/kiwi/kiwiController'
import { PASSBANDS, type PresetMode } from './bands'
import type { DemodMode } from '../types/radio'
import { ensureBandFor } from './bandSwitch'

export interface TuneRequest {
  hz:       number
  /** Omit to keep the current mode. */
  mode?:    DemodMode
  /** Passband edges relative to the dial. Omit to keep the current ones (or use the mode's default if the mode changes). */
  lowHz?:   number
  highHz?:  number
}

/** Retune the active demodulator (the Kiwi's single channel, or the selected hub demod). */
export async function tuneTo(req: TuneRequest): Promise<void> {
  // An OpenWebRX shows one band at a time: a frequency in another band switches to it first.
  if (useReceiverStore.getState().backend === 'kiwi' && !(await ensureBandFor(req.hz))) return
  const s = useReceiverStore.getState()
  const demod = s.state.demods.find(d => d.id === (s.backend === 'kiwi' ? KIWI_DEMOD_ID : s.state.view.activeDemodId))
  const mode = req.mode ?? demod?.mode
  if (!mode) return
  const modeChanged = !!demod && mode !== demod.mode
  const def = PASSBANDS[mode as PresetMode]
  const lo = req.lowHz ?? (modeChanged && def ? def[0] : demod?.filterLowHz ?? def?.[0] ?? -3000)
  const hi = req.highHz ?? (modeChanged && def ? def[1] : demod?.filterHighHz ?? def?.[1] ?? 3000)
  if (demod) await s.updateDemod(demod.id, req.hz, mode, lo, hi)
  else { const id = await s.createDemod(req.hz, mode, lo, hi); if (id) s.setActiveDemod(id) }
}
