import { DEMO } from './demo'
import { useSyncExternalStore } from 'react'

// Is a newer Radiance waiting to be installed? The tray app on the computer running Radiance finds out and the server
// reports it at /api/update. This only says so: installing restarts the server and drops every listener, so it is done
// at the computer (tray icon, Update), never from a web page.

export interface AppUpdate { available: boolean; version: string | null; current: string | null }
const NONE: AppUpdate = { available: false, version: null, current: null }

let state = NONE
const subs = new Set<() => void>()
const set = (s: AppUpdate) => {
  if (s.available === state.available && s.version === state.version && s.current === state.current) return
  state = s; subs.forEach(f => f())
}
export const useAppUpdate = () => useSyncExternalStore(cb => { subs.add(cb); return () => { subs.delete(cb) } }, () => state, () => NONE)

async function check() {
  try {
    const r = await fetch('/api/update', { cache: 'no-store' })
    if (r.ok) set(await r.json() as AppUpdate)
  } catch { /* offline, or a server without the endpoint: no badge */ }
}

let started = false
export function initAppUpdate(): void {
  if (started || DEMO) return
  started = true
  void check()
  setInterval(check, 10 * 60_000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void check() })
}
