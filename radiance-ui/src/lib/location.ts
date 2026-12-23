// Where is the radio? Propagation and day/night depend on it, so we say plainly where it came from
// and let the user correct it. Priority: manual entry > the receiver's own GPS > its Maidenhead grid >
// the position listed in the public directory. If none is known the answer is null and location-based
// features turn themselves off instead of guessing.

import { useEffect, useState } from 'react'
import { useReceiverStore, selectOnWeb } from '../store/receiverStore'
import { useWebDetails } from '../backends/web/webDetails'
import { getCatalog } from './receiverCatalog'
import { useRadioKey } from '../store/memoryStore'
import { useSettings } from '../store/settingsStore'

export type LocationSource = 'radio setup' | 'manual' | 'receiver GPS' | 'receiver grid' | 'directory listing'
export interface RadioLocation { lat: number; lon: number; grid: string; source: LocationSource; place?: string }

/** "(30.018018, -90.124620)" as reported by a Kiwi. */
export function parseGps(s?: string): { lat: number; lon: number } | null {
  const m = s && /(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/.exec(s)
  if (!m) return null
  const lat = +m[1], lon = +m[2]
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  if (Math.abs(lat) < 0.01 && Math.abs(lon) < 0.01) return null   // "no fix" placeholder
  return { lat, lon }
}

/** Center of a 4- or 6-character Maidenhead locator. */
export function gridToLatLon(grid?: string): { lat: number; lon: number } | null {
  const g = grid?.trim()
  if (!g || !/^[A-Ra-r]{2}\d{2}([A-Xa-x]{2})?/.test(g)) return null
  const u = g.toUpperCase()
  let lon = (u.charCodeAt(0) - 65) * 20 - 180 + +u[2] * 2
  let lat = (u.charCodeAt(1) - 65) * 10 - 90 + +u[3]
  if (/^[A-X]{2}$/.test(u.slice(4, 6))) {
    lon += (u.charCodeAt(4) - 65) * (2 / 24) + 1 / 24
    lat += (u.charCodeAt(5) - 65) * (1 / 24) + 1 / 48
  } else { lon += 1; lat += 0.5 }
  return { lat, lon }
}

export function latLonToGrid(lat: number, lon: number): string {
  const L = lon + 180, A = lat + 90
  const f = (v: number, n: number) => Math.floor(v / n)
  return String.fromCharCode(65 + f(L, 20), 65 + f(A, 10)) + f(L % 20, 2) + f(A % 10, 1) +
    String.fromCharCode(97 + f(L % 2, 2 / 24), 97 + f(A % 1, 1 / 24))
}

/** Accepts "EM40wa", "30.02, -90.12" or "30.02 -90.12". */
export function parseLocationInput(text: string): { lat: number; lon: number } | null {
  const g = gridToLatLon(text)
  if (g) return g
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text)
  if (!m) return null
  const lat = +m[1], lon = +m[2]
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null
}

export const MANUAL_LOC_MODULE = 'Location'   // manual positions are stored per radio in the settings store
export const manualLocKey = (radio: string) => `manual.${radio}`

/** The radio's location with its provenance, or null when it cannot be determined. */
export function useRadioLocation(): RadioLocation | null {
  const radio    = useRadioKey()
  const details  = useWebDetails(s => s.details)
  const connected = useReceiverStore(selectOnWeb)
  const manual   = useSettings(s => radio ? s.modules[MANUAL_LOC_MODULE]?.[manualLocKey(radio)] : undefined) as { lat: number; lon: number } | undefined
  const [dir, setDir] = useState<{ key: string; lat: number; lon: number; place?: string } | null>(null)

  // The radio on this computer is where its owner says it is.
  const grid  = useReceiverStore(s => selectOnWeb(s) ? null : s.radio?.profile?.grid ?? null)
  const town  = useReceiverStore(s => selectOnWeb(s) ? null : s.radio?.profile?.place ?? null)

  useEffect(() => {
    if (!radio) return
    let live = true
    void getCatalog().then(c => {
      const r = c?.receivers.find(x => `${x.host}:${x.port}` === radio)
      if (live && r && typeof r.lat === 'number' && typeof r.lon === 'number') setDir({ key: radio, lat: r.lat, lon: r.lon, place: r.place })
    })
    return () => { live = false }
  }, [radio])

  const own = gridToLatLon(grid ?? undefined)
  if (own) return { ...own, grid: grid!, source: 'radio setup', place: town ?? undefined }
  if (!radio) return null
  // A place name, when we know one: what the receiver says about itself, else its directory entry.
  const place = (connected ? details.location : undefined) || (dir && dir.key === radio ? dir.place : undefined) || undefined
  const make = (p: { lat: number; lon: number }, source: LocationSource): RadioLocation =>
    ({ lat: p.lat, lon: p.lon, grid: latLonToGrid(p.lat, p.lon).slice(0, 6), source, place })
  if (manual) return make(manual, 'manual')
  if (connected) {
    const gps = parseGps(details.gps); if (gps) return make(gps, 'receiver GPS')
    const g = gridToLatLon(details.grid); if (g) return make(g, 'receiver grid')
  }
  if (dir && dir.key === radio) return make(dir, 'directory listing')
  return null
}
