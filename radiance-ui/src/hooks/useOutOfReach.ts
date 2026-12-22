import { useControls } from '../lib/controls'
import { useReceiverStore, selectOnWeb } from '../store/receiverStore'
import { isInSpan } from '../types/radio'

/** For dimming a preset or memory before it is pressed: it lies outside what the radio covers and this device may not move
 *  it. Pressing it still works as a way to ask: nothing tunes, and the nudge says why. */
export function useOutOfReach(): (hz: number) => boolean {
  const state = useControls(s => s.state)
  const hw    = useReceiverStore(s => s.state.hardware)
  const local = useReceiverStore(s => !selectOnWeb(s) && !!s.radio)
  const stuck = !!state && !state.you && (state.held || !state.canTake)
  return hz => local && stuck && !isInSpan(hw, hz)
}

export const OUT_OF_REACH = 'Outside what the radio is covering'
