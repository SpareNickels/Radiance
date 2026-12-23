import { DEMO } from './demo'
import { useSyncExternalStore } from 'react'

// First run. A browser or Radiance window with nothing saved starts on a quiet "get connected" screen instead of the full rack.
// After the first connection it shows a one-line hint, then stays out of the way. Everything is kept on this device.
//   welcome: the start screen   hint: connected, one line of next steps   done: normal
export type IntroStage = 'welcome' | 'hint' | 'done'

const KEY = 'radiance.intro.v1'
const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }

/** Has this device been used before? Saved layouts, or having seen "What's new", say yes. */
function usedBefore(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? ''
      if (k.startsWith('radiance.tabs.') || k.startsWith('radiance.layout') || k === 'radiance.seenVersion.v1') return true
    }
  } catch { /* ignore */ }
  return false
}

function initial(): IntroStage {
  const saved = read(KEY)
  // The demo is connected from the start: no start screen, just the line of next steps until it is closed.
  if (DEMO) return saved === 'done' ? 'done' : 'hint'
  if (saved === 'done') return 'done'
  if (saved === 'hint') return 'hint'
  if (saved === 'welcome') return 'welcome'     // still on the start screen after a reload
  // Opened from a shared link, or already used: no start screen.
  if (usedBefore() || (typeof location !== 'undefined' && location.hash.length > 1)) { write(KEY, 'done'); return 'done' }
  write(KEY, 'welcome')
  return 'welcome'
}

let stage: IntroStage = initial()
const subs = new Set<() => void>()
const set = (s: IntroStage) => { stage = s; write(KEY, s); subs.forEach(f => f()) }

export const useIntro = (): IntroStage => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => stage, () => 'done')

/** Connected for the first time: show the next steps once. */
export const introConnected = () => { if (stage === 'welcome') set('hint') }
/** Leave the start screen (or close the hint) for good. */
export const introDone = () => { if (stage !== 'done') set('done') }
/** Show the start screen again (from Settings, About). */
export const introReplay = () => set('welcome')
