// A link to what you are listening to: receiver, frequency, mode. It lives in the address bar (the part after #),
// so "copy the URL" works and a reload comes back to the same place. Opening one asks before connecting.

import { useEffect, useState } from 'react'
import { useReceiverStore, selectOnWeb, selectTuned } from '../store/receiverStore'
import { useWebDetails } from '../backends/web/webDetails'
import { WEB_DEMOD_ID } from '../backends/web/webBackend'
import { connectToRadio, type ConnectHint } from './connectRadio'
import type { DemodMode } from '../types/radio'

export interface SharedTune extends ConnectHint { radioKey: string; hz: number; mode: DemodMode }

const MODES: readonly DemodMode[] = ['AM', 'FM', 'NFM', 'WFM', 'USB', 'LSB', 'CW', 'DSBSC'] as DemodMode[]
const HOST_RE = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i

export function buildShareHash(t: SharedTune): string {
  const p = new URLSearchParams({ r: t.radioKey, f: String(Math.round(t.hz)), m: t.mode })
  if (t.radioKey === 'local') return '#' + p.toString()
  if (t.kind === 'openwebrx') p.set('k', 'owrx')
  if (t.secure !== undefined) p.set('s', t.secure ? '1' : '0')
  return '#' + p.toString().replace(/%3A/gi, ':')
}

/** The link to hand to someone. With a public address set it uses that, since the address this page is on may only work here. */
export const buildShareUrl = (t: SharedTune, publicAddress?: string | null) =>
  `${publicAddress ? `${publicAddress}/` : `${location.origin}${location.pathname}`}${buildShareHash(t)}`

/** Reads a link's hash. Anything odd gives null: a link must never be able to do more than name a receiver and a tuning. */
export function parseShareHash(hash: string): SharedTune | null {
  const p = new URLSearchParams(hash.replace(/^#/, ''))
  const r = p.get('r'), f = Number(p.get('f')), m = p.get('m') as DemodMode | null
  if (!r || !m || !MODES.includes(m) || !Number.isFinite(f) || f < 0 || f > 3e9) return null
  if (r === 'local') return { radioKey: 'local', hz: f, mode: m }   // the radio of whichever Radiance the link opens
  const i = r.lastIndexOf(':'), host = i > 0 ? r.slice(0, i) : r, port = i > 0 ? Number(r.slice(i + 1)) : 8073
  if (!HOST_RE.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) return null
  const s = p.get('s')
  return { radioKey: `${host}:${port}`, hz: f, mode: m, kind: p.get('k') === 'owrx' ? 'openwebrx' : 'kiwi', secure: s === null ? undefined : s === '1' }
}

/** What we are listening to right now, as a link target. Null unless on a web receiver. */
export function useCurrentTune(): SharedTune | null {
  const web   = useReceiverStore(s => selectOnWeb(s) && s.connectionStatus === 'Receiving')
  const host  = useReceiverStore(s => s.webHost)
  const port  = useReceiverStore(s => s.webPort)
  const demod = useReceiverStore(s => s.state.demods.find(d => d.id === WEB_DEMOD_ID))
  const secure = useWebDetails(s => s.target?.secure)
  const fixedSlice = useWebDetails(s => s.details.zoomMax === 0)
  const localReceiving = useReceiverStore(s => !selectOnWeb(s) && s.connectionStatus === 'Receiving' && !!s.radio)
  const local = useReceiverStore(selectTuned)
  if (localReceiving && local) return { radioKey: 'local', hz: local.frequencyHz, mode: local.mode }
  if (!web || !host || !demod) return null
  return { radioKey: `${host}:${port ?? 8073}`, hz: demod.frequencyHz, mode: demod.mode, secure, kind: fixedSlice ? 'openwebrx' : 'kiwi' }
}

// A link we were opened with and have not answered yet: the address bar must not be rewritten until then. It is also noted
// for this tab, because signing in with Google leaves the page and comes back without the part after the #.
const PENDING_KEY = 'radiance.openedLink'
function openedWith(): SharedTune | null {
  if (typeof location === 'undefined') return null
  try {
    const now = parseShareHash(location.hash)
    if (now) { sessionStorage.setItem(PENDING_KEY, location.hash); return now }
    return parseShareHash(sessionStorage.getItem(PENDING_KEY) ?? '')
  } catch { return parseShareHash(location.hash) }
}
let pending: SharedTune | null = openedWith()

/** Keeps the address bar pointing at what you are listening to. */
export function useShareHashSync(): void {
  const t = useCurrentTune()
  // Only a web receiver is kept in the address bar: a reload comes back to the radio on this computer by itself.
  const key = t && t.radioKey !== 'local' ? buildShareHash({ ...t, hz: Math.round(t.hz / 10) * 10 }) : ''
  useEffect(() => {
    if (pending) return
    const id = setTimeout(() => {
      const url = `${location.pathname}${location.search}${key}`
      if (url !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(null, '', url)
    }, 400)
    return () => clearTimeout(id)
  }, [key])
}

/** A link we were opened with, until it is accepted or dismissed. */
export function useOpenedLink(): { link: SharedTune | null; accept: () => void; dismiss: () => void } {
  const [link, setLink] = useState<SharedTune | null>(pending)
  const done = () => { pending = null; try { sessionStorage.removeItem(PENDING_KEY) } catch { /* ignore */ }; setLink(null); history.replaceState(null, '', location.pathname + location.search) }
  return {
    link,
    accept: () => { const l = link; done(); if (l) void connectToRadio(l.radioKey, l.hz, l.mode, l) },
    dismiss: done,
  }
}
