import { create } from 'zustand'
import { useSettings } from './settingsStore'
import { viewportNow } from '../lib/useIsMobile'
import { normalizeCall } from '../lib/callsign'

// The callsign being looked at. Anything that shows a callsign (decoder output, a typed box) calls
// `showCallsign(call)`; the Callsign module reacts. History lives in the settings store.

interface CallsignState { current: string | null }
export const useCallsign = create<CallsignState>(() => ({ current: null }))

const HISTORY_KEY = 'history'
const MODULE = 'CallsignPanel'
const MAX_HISTORY = 12

export function callsignHistory(): string[] {
  return (useSettings.getState().modules[MODULE]?.[HISTORY_KEY] as string[] | undefined) ?? []
}

/** Show a callsign in the Callsign module (unfolding it if it was minimized). */
export function showCallsign(raw: string) {
  const call = normalizeCall(raw)
  if (!call) return
  useCallsign.setState({ current: call })
  const s = useSettings.getState()
  s.setModule(MODULE, HISTORY_KEY, [call, ...callsignHistory().filter(c => c !== call)].slice(0, MAX_HISTORY))
  const key = `size.${viewportNow()}`
  if (s.modules[MODULE]?.[key] === 'minimized') s.setModule(MODULE, key, 'full')
  else if (s.modules[MODULE]?.[key] === undefined && viewportNow() === 'phone') s.setModule(MODULE, key, 'full')
}
