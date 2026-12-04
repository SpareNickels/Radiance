// Receiver sources shown in the Remote Receiver panel:
//   • favorites — hand-edited public/receivers.config.json, plus ones starred in the UI
//   • catalog    — public/catalog/kiwisdr.json, a snapshot made by `npm run catalog`

export interface ReceiverRef {
  name:    string
  host:    string
  port:    number
  secure:  boolean
  place?:  string
  notes?:  string
  version?: string | null
}

const FAVS_KEY = 'radiance.kiwi.favs'

export const refKey = (r: Pick<ReceiverRef, 'host' | 'port'>) => `${r.host}:${r.port}`

export function loadSavedFavorites(): ReceiverRef[] {
  try { return JSON.parse(localStorage.getItem(FAVS_KEY) ?? '[]') } catch { return [] }
}

export function saveFavorites(list: ReceiverRef[]) {
  try { localStorage.setItem(FAVS_KEY, JSON.stringify(list)) } catch { /* ignore */ }
}

export async function fetchConfigFavorites(): Promise<ReceiverRef[]> {
  try {
    const res = await fetch('/receivers.config.json', { cache: 'no-cache' })
    if (!res.ok) return []
    const data = await res.json()
    return (data.favorites ?? []).map((f: ReceiverRef) => ({ ...f, port: f.port || 8073, secure: !!f.secure }))
  } catch { return [] }
}

/** True when this server offers the ws→wss relay (Radiance.Server /relay). */
export async function fetchRelayEnabled(): Promise<boolean> {
  try {
    const res = await fetch('/relay/info')
    return res.ok && (await res.json()).enabled === true
  } catch { return false }
}

export interface Catalog { fetched: string; receivers: ReceiverRef[] }

export async function fetchCatalog(): Promise<Catalog | null> {
  try {
    const res = await fetch('/catalog/kiwisdr.json')
    if (!res.ok) return null
    return await res.json()
  } catch { return null }
}

/** Case-insensitive AND match of every word against name, place and host. */
export function searchCatalog(list: ReceiverRef[], query: string, onlySecure: boolean): ReceiverRef[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return list.filter(r => {
    if (onlySecure && !r.secure) return false
    if (words.length === 0) return true
    const hay = `${r.name} ${r.place ?? ''} ${r.host}`.toLowerCase()
    return words.every(w => hay.includes(w))
  })
}
