// Receiver sources shown in the Remote Receiver panel:
//   • favorites — hand-edited public/receivers.config.json, plus ones starred in the UI
//   • catalog    — public/catalog/kiwisdr.json, a snapshot made by `npm run catalog`

import { DEMO } from './demo'
import { distanceBearing } from './callsign'

export type ReceiverKind = 'kiwi' | 'openwebrx'
export const kindOf = (r: Pick<ReceiverRef, 'kind'>): ReceiverKind => r.kind ?? 'kiwi'
export const KIND_LABEL: Record<ReceiverKind, string> = { kiwi: 'KiwiSDR', openwebrx: 'OpenWebRX' }

export interface ReceiverRef {
  name:    string
  host:    string
  port:    number
  secure:  boolean
  /** KiwiSDR unless it says otherwise. */
  kind?:   ReceiverKind
  place?:  string
  notes?:  string
  version?: string | null
  lat?:    number | null
  lon?:    number | null
  /** Worked out by the server from the coordinates. */
  continent?: string | null
  country?:   string | null
  cc?:        string | null
  region?:    string | null
}

const SHORT_COUNTRY: Record<string, string> = {
  'United States of America': 'United States', 'Russia': 'Russia', 'Czechia': 'Czechia',
}
export const countryOf = (r: Pick<ReceiverRef, 'country'>) => r.country ? SHORT_COUNTRY[r.country] ?? r.country : ''

/** "Oregon, United States", or whatever we know. Empty when the receiver has no coordinates. */
export function locationOf(r: ReceiverRef): string {
  const c = countryOf(r)
  if (r.region && c && r.region !== c) return `${r.region}, ${c}`
  return c || r.region || ''
}

/** Where the browser keeps the favorite and recently used receivers. */
export const FAVS_KEY = 'radiance.web.favs'
export const RECENT_KEY = 'radiance.web.recent'

export const refKey = (r: Pick<ReceiverRef, 'host' | 'port'>) => `${r.host}:${r.port}`

export function loadSavedFavorites(): ReceiverRef[] {
  try { return JSON.parse(localStorage.getItem(FAVS_KEY) ?? '[]') } catch { return [] }
}

export function saveFavorites(list: ReceiverRef[]) {
  try { localStorage.setItem(FAVS_KEY, JSON.stringify(list)) } catch { /* ignore */ }
}

export async function fetchConfigFavorites(): Promise<ReceiverRef[]> {
  if (DEMO) return []
  try {
    const res = await fetch('/receivers.config.json', { cache: 'no-cache' })
    if (!res.ok) return []
    const data = await res.json()
    return (data.favorites ?? []).map((f: ReceiverRef) => ({ ...f, port: f.port || 8073, secure: !!f.secure }))
  } catch { return [] }
}

/** True when this server offers the ws→wss relay (Radiance.Server /relay). */
export async function fetchRelayEnabled(): Promise<boolean> {
  if (DEMO) return false
  try {
    const res = await fetch('/relay/info')
    return res.ok && (await res.json()).enabled === true
  } catch { return false }
}

export interface Catalog { fetched: string; receivers: ReceiverRef[] }

let catalogPromise: Promise<Catalog | null> | null = null
/** The catalog is fetched once per page; callers that only need a lookup share it. */
export function getCatalog(): Promise<Catalog | null> {
  if (DEMO) return Promise.resolve(null)   // the demo lists no receivers
  return catalogPromise ??= fetchCatalog()
}

export async function fetchCatalog(): Promise<Catalog | null> {
  if (DEMO) return null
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
  profiles?: { name: string; lo: number; hi: number }[]   // OpenWebRX: each band setup by the name its websocket uses
  bands?: [number, number][]   // Hz ranges it can be tuned to: a Kiwi's one range, or an OpenWebRX's band setups
}
export interface HealthReport { checked: string; receivers: Record<string, Health> }

export async function fetchHealth(): Promise<HealthReport | null> {
  if (DEMO) return null
  try {
    const res = await fetch('/catalog/health.json')
    return res.ok ? await res.json() : null
  } catch { return null }
}

let healthPromise: Promise<HealthReport | null> | null = null
/** Fetched once per page; for lookups that do not need it fresh (a receiver's band ranges). */
export function getHealth(): Promise<HealthReport | null> { return healthPromise ??= fetchHealth() }

export type Availability = 'ok' | 'full' | 'private' | 'down' | 'unknown'

export function availability(h?: Health): Availability {
  if (!h) return 'unknown'
  if (!h.up) return 'down'
  if (h.status === 'private') return 'private'
  if (h.users !== undefined && h.max !== undefined && h.max > 0 && h.users >= h.max) return 'full'
  return 'ok'
}

export type CatalogSort = 'suggested' | 'best' | 'free' | 'near' | 'name' | 'place'

// Everyone sorting by signal would see the same few receivers first and crowd them. "Suggested" shuffles the good ones, in a way that
// differs per visit but stays put while the list refreshes.
const SEED = Math.floor(Math.random() * 2 ** 32)
function jitter(key: string): number {
  let h = SEED ^ 0x9e3779b9
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x85ebca6b) >>> 0
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32
}

/** Where the person browsing is, for sorting by distance. Null until they allow it. */
export interface Origin { lat: number; lon: number }

export const distanceFrom = (o: Origin | null, r: ReceiverRef): number | null =>
  o && typeof r.lat === 'number' && typeof r.lon === 'number' ? distanceBearing(o.lat, o.lon, r.lat, r.lon).km : null

export function freeSlots(h?: Health): number | null {
  return h?.max !== undefined && h.users !== undefined ? h.max - h.users : null
}

export function sortCatalog(list: ReceiverRef[], health: Record<string, Health> | undefined, by: CatalogSort, origin: Origin | null = null): ReceiverRef[] {
  const h = (r: ReceiverRef) => health?.[refKey(r)]
  const free = (r: ReceiverRef) => freeSlots(h(r)) ?? -1
  const rank = (r: ReceiverRef) => ({ ok: 0, unknown: 1, private: 2, full: 3, down: 4 })[availability(h(r))]
  const cmp: Record<CatalogSort, (a: ReceiverRef, b: ReceiverRef) => number> = {
    suggested: (a, b) => (h(b)?.snr ?? -1) - (h(a)?.snr ?? -1),
    best: (a, b) => (h(b)?.snr ?? -1) - (h(a)?.snr ?? -1),
    free: (a, b) => free(b) - free(a) || jitter(refKey(a)) - jitter(refKey(b)),
    near: (a, b) => (distanceFrom(origin, a) ?? Infinity) - (distanceFrom(origin, b) ?? Infinity),
    name: (a, b) => a.name.localeCompare(b.name),
    place: (a, b) => countryOf(a).localeCompare(countryOf(b)) || (a.region ?? '').localeCompare(b.region ?? '') || a.name.localeCompare(b.name),
  }
  const ordered = [...list].sort((a, b) => rank(a) - rank(b) || cmp[by](a, b))
  if (by !== 'suggested') return ordered
  // The better half of the receivers that are up (at least a dozen) go first, in shuffled order; the rest follow by signal.
  const up = ordered.filter(r => rank(r) === 0)
  const pool = new Set(up.slice(0, Math.max(12, Math.ceil(up.length / 2))).map(refKey))
  const front = ordered.filter(r => pool.has(refKey(r))).sort((a, b) => jitter(refKey(a)) - jitter(refKey(b)))
  return [...front, ...ordered.filter(r => !pool.has(refKey(r)))]
}

/** Case-insensitive AND match of every word against name, place and host. */
export function searchCatalog(list: ReceiverRef[], query: string): ReceiverRef[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return list
  return list.filter(r => {
    const hay = `${r.name} ${r.place ?? ''} ${r.host} ${r.region ?? ''} ${r.country ?? ''} ${r.continent ?? ''}`.toLowerCase()
    return words.every(w => hay.includes(w))
  })
}

/** "135.6–138.4 MHz", or "117–131 MHz · 6 bands"; nothing for an ordinary 0–30 MHz Kiwi. */
export function rangeLabel(h?: Health): string | null {
  const b = h?.bands
  if (!b?.length) return null
  const lo = Math.min(...b.map(x => x[0])), hi = Math.max(...b.map(x => x[1]))
  if (b.length === 1 && lo <= 100_000 && hi >= 29_000_000 && hi <= 33_000_000) return null
  const mhz = (v: number) => String(+(v / 1e6).toFixed(v < 10e6 ? 2 : 1))
  return `${mhz(lo)}–${mhz(hi)} MHz${b.length > 1 ? ` · ${b.length} bands` : ''}`
}
