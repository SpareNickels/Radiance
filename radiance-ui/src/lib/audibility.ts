// A rough guide to whether a shortwave station could reach a receiver right now, from the path between them and the
// time of day. It is not a propagation prediction: it answers "is the band even open on this path?" so that a schedule
// does not list stations that cannot be heard. Two limits make that call:
//   - the highest usable frequency (MUF): above it the signal goes out through the ionosphere instead of coming back.
//     Taken from the MUF map (prop.kc2g.com via the server) when it has loaded, else estimated from the sun's height.
//   - the lowest (LUF): in daylight the lower layers soak up the low bands, more so over longer paths.

import { create } from 'zustand'
import { distanceKm, greatCircle, type LatLon } from './geo'

const rad = (d: number) => d * Math.PI / 180
const deg = (r: number) => r * 180 / Math.PI

/** Height of the sun above the horizon at a place, in degrees (negative at night). Good to about a degree. */
export function sunElevation(lat: number, lon: number, when: Date): number {
  const d = when.getTime() / 86400000 + 2440587.5 - 2451545.0            // days since J2000
  const L = (280.460 + 0.9856474 * d) % 360
  const g = rad((357.528 + 0.9856003 * d) % 360)
  const lam = rad(L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g))
  const eps = rad(23.439 - 0.0000004 * d)
  const decl = Math.asin(Math.sin(eps) * Math.sin(lam))
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam))
  const gmst = ((18.697374558 + 24.06570982441908 * d) % 24) * 15
  const h = rad(gmst + lon) - ra
  return deg(Math.asin(Math.sin(rad(lat)) * Math.sin(decl) + Math.cos(rad(lat)) * Math.cos(decl) * Math.cos(h)))
}

// ── The MUF map, as a coarse grid ─────────────────────────────────────────────

const STEP = 5, NLAT = 36, NLON = 72            // 5 degree cells; centers at -87.5..87.5 and -177.5..177.5
interface MufState { grid: Float32Array | null; fetched: number }
export const useMufMap = create<MufState>(() => ({ grid: null, fetched: 0 }))

interface Feature { geometry: { type: string; coordinates: [number, number][] }; properties: { 'level-value': number } }

/** Turn contour lines into a value per cell: between the two nearest contour levels, weighted by how close each is. */
function buildGrid(features: Feature[]): Float32Array {
  const lons: number[] = [], lats: number[] = [], vals: number[] = []
  for (const f of features) {
    if (f.geometry.type !== 'LineString') continue
    const v = f.properties['level-value']
    for (const [lo, la] of f.geometry.coordinates) { lons.push(lo); lats.push(la); vals.push(v) }
  }
  const grid = new Float32Array(NLAT * NLON)
  for (let i = 0; i < NLAT; i++) {
    const lat = -87.5 + i * STEP, cl = Math.cos(rad(lat))
    for (let j = 0; j < NLON; j++) {
      const lon = -177.5 + j * STEP
      // nearest vertex of each level (squared degrees, longitude scaled by latitude)
      const best = new Map<number, number>()
      for (let k = 0; k < vals.length; k++) {
        let dl = Math.abs(lons[k] - lon); if (dl > 180) dl = 360 - dl
        const dx = dl * cl, dy = lats[k] - lat, d2 = dx * dx + dy * dy
        const b = best.get(vals[k]); if (b === undefined || d2 < b) best.set(vals[k], d2)
      }
      const near = [...best].sort((a, b) => a[1] - b[1]).slice(0, 2)
      if (!near.length) { grid[i * NLON + j] = NaN; continue }
      if (near.length === 1) { grid[i * NLON + j] = near[0][0]; continue }
      const d1 = Math.sqrt(near[0][1]) + 0.01, d2 = Math.sqrt(near[1][1]) + 0.01
      grid[i * NLON + j] = (near[0][0] * d2 + near[1][0] * d1) / (d1 + d2)
    }
  }
  return grid
}

async function loadMuf(): Promise<void> {
  try {
    const res = await fetch('/api/muf/muf')
    if (!res.ok) throw new Error(String(res.status))
    const fc = await res.json() as { features: Feature[] }
    useMufMap.setState({ grid: buildGrid(fc.features), fetched: Date.parse(res.headers.get('X-Map-Time') ?? '') || Date.now() })
  } catch { /* keep the last map, or estimate from the sun */ }
}

let users = 0
let timer: ReturnType<typeof setInterval> | null = null
/** Keep the MUF map loaded and refreshed (every 15 minutes). Call the result to let go. */
export function retainMuf(): () => void {
  if (users++ === 0) { void loadMuf(); timer = setInterval(() => void loadMuf(), 15 * 60_000) }
  let released = false
  return () => {
    if (released) return; released = true
    if (--users === 0 && timer) { clearInterval(timer); timer = null }
  }
}

function gridMuf(grid: Float32Array, p: LatLon): number {
  const i = Math.max(0, Math.min(NLAT - 1, Math.round((p.lat + 87.5) / STEP)))
  const j = (((Math.round((p.lon + 177.5) / STEP)) % NLON) + NLON) % NLON
  return grid[i * NLON + j]
}

// ── The verdict ───────────────────────────────────────────────────────────────

export interface Audibility { likely: boolean; why: string }

/** A guess at the 3000 km MUF from the sun's height alone, for when the map is not available (a moderate solar cycle). */
const estimateMuf = (p: LatLon, when: Date) => 8 + 14 * Math.max(0, Math.min(1, (sunElevation(p.lat, p.lon, when) + 6) / 36))

/**
 * Could a station at `tx`, on `khz`, be heard at `rx` at time `when`?
 * `grid` is the current MUF map: it describes now, so it is used only for the present (`useMap`).
 */
export function audibility(rx: LatLon, tx: LatLon, khz: number, when: Date, grid: Float32Array | null, useMap: boolean): Audibility {
  const f = khz / 1000
  const d = distanceKm(rx, tx)
  const sunRx = sunElevation(rx.lat, rx.lon, when), sunTx = sunElevation(tx.lat, tx.lon, when)
  const dayRx = sunRx > -2, dayTx = sunTx > -2

  // Long and medium wave: the ground wave by day, a bounce off the night sky after dark.
  if (f < 1.8) {
    const reach = dayRx || dayTx ? 350 : 2000
    return d <= reach ? { likely: true, why: '' } : { likely: false, why: `Too far for ${khz} kHz: it carries about ${reach} km${dayRx || dayTx ? ' in daylight' : ''}` }
  }

  // The highest usable frequency along the path, from the middle (or one hop in from each end on a long path).
  const hop = Math.min(d, 3000)
  const ratio = 0.55 + 0.45 * hop / 3000                       // a short hop supports a lower frequency than a long one
  const pts = d <= 3000 ? [greatCircle(rx, tx, 20)[10]] : (() => { const g = greatCircle(rx, tx, 20), k = Math.max(1, Math.round(20 * 1500 / d)); return [g[k], g[20 - k]] })()
  const muf3000 = Math.min(...pts.map(p => {
    const m = useMap && grid ? gridMuf(grid, p) : NaN
    return Number.isFinite(m) ? m : estimateMuf(p, when)
  }))
  const muf = muf3000 * ratio

  if (f > muf * 1.05) return { likely: false, why: `Above the usable frequency on this path (about ${muf.toFixed(0)} MHz)` }
  // On a short path anything above the F-layer's own limit goes over the receiver's head: the skip zone.
  if (d < 1000 && f > muf3000 / 3.2) return { likely: false, why: `Inside the skip zone: ${d.toFixed(0)} km is too close for ${f.toFixed(1)} MHz` }

  const bothDay = dayRx && dayTx, anyDay = dayRx || dayTx
  const luf = d <= 800 ? (anyDay ? 2.5 : 1.5)
    : d <= 2500 ? (bothDay ? 6 : anyDay ? 4 : 2)
    : (bothDay ? 9 : anyDay ? 5.5 : 2.5)
  if (f < luf) return { likely: false, why: `Below what daylight lets through on this path (about ${luf.toFixed(0)} MHz)` }
  return { likely: true, why: '' }
}
