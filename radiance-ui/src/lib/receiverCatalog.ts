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
  lat?:    number | null
  lon?:    number | null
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

let catalogPromise: Promise<Catalog | null> | null = null
/** The catalog is fetched once per page; callers that only need a lookup share it. */
export function getCatalog(): Promise<Catalog | null> {
  return catalogPromise ??= fetchCatalog()
}

export async function fetchCatalog(): Promise<Catalog | null> {
  try {
    const res = await fetch('/catalog/kiwisdr.json')
    if (!res.ok) return null
    const c = await res.json() as Catalog
    // The directory lists some hosts more than once; keep the first entry for each host:port.
    const seen = new Set<string>()
    c.receivers = c.receivers.filter(r => !seen.has(refKey(r)) && !!seen.add(refKey(r)))
    return c
  } catch { return null }
}

/** What `npm run catalog:check` learned about one receiver's /status page. */
export interface Health {
  up: boolean
  status?: string      // 'active' | 'private'
  users?: number
  max?: number
  snr?: number         // HF SNR in dB as the receiver measures it
  ms?: number          // time to answer the status request
  sw?: string
  gps?: boolean
  err?: string
}
export interface HealthReport { checked: string; receivers: Record<string, Health> }

export async function fetchHealth(): Promise<HealthReport | null> {
  try {
    const res = await fetch('/catalog/health.json')
    return res.ok ? await res.json() : null
  } catch { return null }
}

export type Availability = 'ok' | 'full' | 'private' | 'down' | 'unknown'

export function availability(h?: Health): Availability {
  if (!h) return 'unknown'
  if (!h.up) return 'down'
  if (h.status === 'private') return 'private'
  if (h.users !== undefined && h.max !== undefined && h.max > 0 && h.users >= h.max) return 'full'
  return 'ok'
}

export type CatalogSort = 'best' | 'free' | 'name'

export function sortCatalog(list: ReceiverRef[], health: Record<string, Health> | undefined, by: CatalogSort): ReceiverRef[] {
  const h = (r: ReceiverRef) => health?.[refKey(r)]
  const free = (r: ReceiverRef) => { const x = h(r); return x?.max !== undefined && x.users !== undefined ? x.max - x.users : -1 }
  const rank = (r: ReceiverRef) => ({ ok: 0, unknown: 1, private: 2, full: 3, down: 4 })[availability(h(r))]
  const cmp: Record<CatalogSort, (a: ReceiverRef, b: ReceiverRef) => number> = {
    best: (a, b) => (h(b)?.snr ?? -1) - (h(a)?.snr ?? -1),
    free: (a, b) => free(b) - free(a),
    name: (a, b) => a.name.localeCompare(b.name),
  }
  return [...list].sort((a, b) => rank(a) - rank(b) || cmp[by](a, b))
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
