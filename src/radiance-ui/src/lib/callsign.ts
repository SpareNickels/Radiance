// Callsign knowledge, in tiers, cheapest first:
//   1. Prefix table (public/data/bigcty.csv, from country-files.com "Big CTY"): country, continent, CQ
//      and ITU zone and a reference position for any callsign worldwide. Offline, instant.
//   2. callook.info: name, license class, grid and expiry for US callsigns. Free, no key.
//   3. (planned) QRZ / HamQTH through the server, using the user's own account.
// Each lookup that leaves the browser sends the callsign to that service; the panel says so.

import { publicUrl } from './demo'

export interface Entity {
  country:   string
  prefix:    string      // primary prefix of the DXCC entity
  dxcc:      number
  continent: string
  cq:        number
  itu:       number
  lat:       number
  lon:       number      // east positive
}

// ── Detecting callsigns in free text ───────────────────────────────────────

/** One callsign: 1–2 letters (or digit+letter) prefix, a digit, 1–4 letters; optional /portable part. */
const CORE = String.raw`(?:[A-Z]{1,2}|[0-9][A-Z]|[A-Z][0-9])[0-9][A-Z]{1,4}`
const CALL = String.raw`(?:[A-Z0-9]{1,4}\/)?${CORE}(?:\/[A-Z0-9]{1,4})?`
export const CALL_RE = new RegExp(String.raw`(?<![A-Z0-9/])(${CALL})(?![A-Z0-9/])`, 'g')
const CALL_EXACT = new RegExp(`^${CALL}$`)

export const looksLikeCallsign = (s: string) => CALL_EXACT.test(s.trim().toUpperCase())
export const normalizeCall = (s: string) => s.trim().toUpperCase().replace(/[^A-Z0-9/]/g, '')

// ── Prefix table ───────────────────────────────────────────────────────────

interface Rule { entity: Entity; cq?: number; itu?: number; continent?: string }
const prefixes = new Map<string, Rule>()
const exact    = new Map<string, Rule>()
let loading: Promise<void> | null = null
let ready = false
const listeners = new Set<() => void>()

const TOKEN = /^(=?)([A-Z0-9/]+)(?:\((\d+)\))?(?:\[(\d+)\])?(?:<[-\d.]+\/[-\d.]+>)?(?:\{([A-Z]{2})\})?(?:~[-\d.]+~)?$/

function parseTable(text: string) {
  for (const line of text.split(/\r?\n/)) {
    const f = line.split(',')
    if (f.length < 10) continue
    const entity: Entity = {
      prefix: f[0].replace('*', ''), country: f[1], dxcc: +f[2], continent: f[3],
      cq: +f[4], itu: +f[5], lat: +f[6], lon: -(+f[7]),     // the file counts longitude west-positive
    }
    for (const tok of f[9].replace(/;\s*$/, '').split(/\s+/)) {
      const m = TOKEN.exec(tok)
      if (!m) continue
      const rule: Rule = { entity, cq: m[3] ? +m[3] : undefined, itu: m[4] ? +m[4] : undefined, continent: m[5] }
      ;(m[1] ? exact : prefixes).set(m[2], rule)
    }
  }
}

/** A callsign known outright, ahead of any prefix (the demo's made-up stations). */
export function addKnownCall(call: string, country: string, lat: number, lon: number) {
  exact.set(call, { entity: { country, prefix: call.slice(0, 2), dxcc: 0, continent: '', cq: 0, itu: 0, lat, lon } })
}

/** Loads the prefix table once; resolves when lookups can run. */
export function loadPrefixTable(): Promise<void> {
  return loading ??= fetch(publicUrl('data/bigcty.csv'))
    .then(r => { if (!r.ok) throw new Error(`prefix table: HTTP ${r.status}`); return r.text() })
    .then(t => { parseTable(t); ready = true; listeners.forEach(l => l()) })
    .catch(() => { loading = null })
}
export const prefixTableReady = () => ready
export const onPrefixTableReady = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }

export interface CallInfo extends Entity { call: string; cqZone: number; ituZone: number }

const NOT_A_LOCATION = new Set(['P', 'M', 'MM', 'AM', 'QRP', 'QRPP', 'A', 'B', 'LH', 'R', 'T', 'N', 'J', 'X'])

/** Which entity a callsign belongs to; null if the table is not loaded or nothing matches. */
export function lookupCall(raw: string): CallInfo | null {
  const call = normalizeCall(raw)
  if (!call || !ready) return null
  const parts = call.split('/').filter(p => p && !NOT_A_LOCATION.has(p) && !/^\d$/.test(p))
  // "DL/W1AW" and "W1AW/DL" both mean operating from Germany: the shorter part is the location prefix.
  const candidates = parts.length > 1 ? [...parts].sort((a, b) => a.length - b.length) : parts
  for (const part of [call, ...candidates]) {
    const ex = exact.get(part)
    if (ex) return info(call, ex)
  }
  for (const part of candidates) {
    for (let n = part.length; n >= 1; n--) {
      const r = prefixes.get(part.slice(0, n))
      if (r) return info(call, r)
    }
  }
  return null
}

const info = (call: string, r: Rule): CallInfo =>
  ({ ...r.entity, continent: r.continent ?? r.entity.continent, call, cqZone: r.cq ?? r.entity.cq, ituZone: r.itu ?? r.entity.itu })

// ── Distance and bearing ───────────────────────────────────────────────────

const rad = (d: number) => d * Math.PI / 180
export function distanceBearing(lat1: number, lon1: number, lat2: number, lon2: number) {
  const p1 = rad(lat1), p2 = rad(lat2), dl = rad(lon2 - lon1)
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  const km = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)))
  const y = Math.sin(dl) * Math.cos(p2)
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)
  return { km, bearing: (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 }
}

// ── US license lookup (callook.info) ───────────────────────────────────────

export interface UsLicense {
  call: string; status: 'VALID' | 'INVALID' | 'UPDATING'
  type?: string; operClass?: string; name?: string; cityState?: string; grid?: string
  grantDate?: string; expiryDate?: string; ulsUrl?: string; trusteeCall?: string; trusteeName?: string
}

// DXCC entities the FCC licenses: contiguous US, Alaska, Hawaii, Puerto Rico, US Virgin Is., Guam, Am. Samoa, N. Mariana, Guantanamo, Midway, Wake, Baker/Howland, Johnston, Palmyra.
const US_DXCC = new Set([291, 6, 110, 202, 285, 103, 9, 166, 105, 174, 297, 20, 123, 134])
export const isUsCall = (info: CallInfo | null) => !!info && US_DXCC.has(info.dxcc)

export async function lookupUs(call: string): Promise<UsLicense | null> {
  const base = normalizeCall(call).split('/').filter(p => /\d/.test(p) && p.length > 2)[0] ?? normalizeCall(call)
  try {
    const res = await fetch(`https://callook.info/${encodeURIComponent(base)}/json`, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return null
    const j = await res.json()
    return {
      call: base, status: j.status, type: j.type, operClass: j.current?.operClass || undefined, name: j.name || undefined,
      cityState: j.address?.line2 || undefined, grid: j.location?.gridsquare || undefined,
      grantDate: j.otherInfo?.grantDate || undefined, expiryDate: j.otherInfo?.expiryDate || undefined, ulsUrl: j.otherInfo?.ulsUrl || undefined,
      trusteeCall: j.trustee?.callsign || undefined, trusteeName: j.trustee?.name || undefined,
    }
  } catch { return null }
}
