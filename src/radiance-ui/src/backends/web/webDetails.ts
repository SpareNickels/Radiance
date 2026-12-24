// Details about the receiver we are connected to: what it says on connect (websocket) plus its
// public /status page (live user count, SNR). The status fetch is best-effort: it needs the
// receiver to allow cross-origin reads and is blocked for plain-http receivers on an https page.

import { DEMO } from '../../lib/demo'
import { create } from 'zustand'
import type { WebDetails } from './webTypes'

export interface WebLiveStatus {
  users?: number; usersMax?: number; snr?: string; swVersion?: string
  gpsGood?: number; fixesMin?: number; offline?: boolean
}

interface Target { host: string; port: number; secure: boolean }

interface DetailsState {
  target:  Target | null
  details: WebDetails
  status:  WebLiveStatus | null
  begin:   (t: Target) => void
  merge:   (d: WebDetails) => void
  clear:   () => void
  refresh: () => Promise<void>
}

function parseStatus(text: string): WebLiveStatus {
  const kv: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const i = line.indexOf('=')
    if (i > 0) kv[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  const num = (k: string) => (kv[k] !== undefined && kv[k] !== '' && !isNaN(+kv[k]) ? +kv[k] : undefined)
  return {
    users: num('users'), usersMax: num('users_max'), snr: kv.snr || undefined,
    swVersion: kv.sw_version || undefined, gpsGood: num('gps_good'), fixesMin: num('fixes_min'),
    offline: kv.offline ? kv.offline === 'yes' : undefined,
  }
}

export const useWebDetails = create<DetailsState>((set, get) => ({
  target: null, details: {}, status: null,
  begin: t => set({ target: t, details: {}, status: null }),
  merge: d => set(s => ({ details: { ...s.details, ...d } })),
  clear: () => set({ target: null, details: {}, status: null }),
  async refresh() {
    const t = get().target
    if (!t || DEMO) return
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 6000)
    try {
      const r = await fetch(`${t.secure ? 'https' : 'http'}://${t.host}:${t.port}/status`, { signal: ctl.signal })
      if (!r.ok) return
      const st = parseStatus(await r.text())
      if (get().target === t) set({ status: st })      // ignore a reply for a receiver we have since left
    } catch { /* blocked or unreachable — keep what we have */ }
    finally { clearTimeout(timer) }
  },
}))
