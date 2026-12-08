import { useSettings } from '../store/settingsStore'
import { useReceiverStore } from '../store/receiverStore'
import { audioFx, FX_OFF, type FxConfig } from '../backends/kiwi/audioFx'
import type { DemodMode } from '../types/radio'

// Listening options live in the settings store under the "AudioFx" id, so they persist and travel
// with a settings export. This wires them to the receiver (AGC) and the audio chain (the rest).

export const FX_ID = 'AudioFx'

export type AgcMode = 'off' | 'slow' | 'med' | 'fast'
const AGC_PRESETS: Record<Exclude<AgcMode, 'off'>, { hang: boolean; decay: number }> = {
  slow: { hang: true,  decay: 3000 },
  med:  { hang: false, decay: 1000 },
  fast: { hang: false, decay: 200 },
}

/** Where an RF frequency lands in the audio of a demodulator tuned to dialHz. */
export function audioPitch(rfHz: number, dialHz: number, mode: DemodMode): number | null {
  switch (mode) {
    case 'USB': case 'CW': return rfHz - dialHz
    case 'LSB':            return dialHz - rfHz
    case 'AM': case 'DSBSC': return Math.abs(rfHz - dialHz)
    default:               return null          // FM: no meaningful audio pitch for a carrier
  }
}

let lastAgc = ''

function apply() {
  const m = useSettings.getState().modules[FX_ID] ?? {}
  const num = (k: string, d: number) => typeof m[k] === 'number' ? m[k] as number : d
  const bool = (k: string) => m[k] === true

  // Audio chain
  const notchRf = typeof m.notchHz === 'number' ? m.notchHz : null
  const d = useReceiverStore.getState().state.demods.find(x => x.id === 'kiwi')
  const pitch = notchRf !== null && d ? audioPitch(notchRf, d.frequencyHz, d.mode) : null
  const cfg: FxConfig = {
    ...FX_OFF,
    nb: bool('nb'), nbLevel: num('nbLevel', 0.5),
    autoNotch: bool('autoNotch'),
    nr: bool('nr'), nrLevel: num('nrLevel', 0.6),
    notchAudioHz: pitch !== null && pitch > 20 ? pitch : null,
  }
  audioFx.set(cfg)

  // Receiver AGC: only when its own settings change
  const mode = (['off', 'slow', 'med', 'fast'].includes(m.agcMode as string) ? m.agcMode : 'med') as AgcMode
  const thresh = num('agcThresh', -100), gain = num('agcGain', 50)
  const key = `${mode}|${thresh}|${gain}`
  if (key !== lastAgc) {
    lastAgc = key
    const p = mode === 'off' ? { on: false } : { on: true, ...AGC_PRESETS[mode] }
    useReceiverStore.getState().kiwiSetAgc({ ...p, thresh, gain })
  }
}

export function initAudioFxBinding() {
  apply()
  useSettings.subscribe(apply)
  // A retune moves where a fixed RF notch falls in the audio.
  let last = ''
  useReceiverStore.subscribe(s => {
    const d = s.state.demods.find(x => x.id === 'kiwi')
    const key = d ? `${d.frequencyHz}|${d.mode}` : ''
    if (key !== last) { last = key; apply() }
  })
}
