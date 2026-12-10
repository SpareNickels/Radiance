// Where the sun is for a place and time. Pure maths (NOAA's low-precision solar position, good to
// well under a degree), so day/night and the gray line need no network.

const rad = (d: number) => d * Math.PI / 180
const deg = (r: number) => r * 180 / Math.PI
const mod = (a: number, n: number) => ((a % n) + n) % n

/** Sun elevation above the horizon in degrees (refraction ignored). */
export function sunElevation(lat: number, lon: number, when: Date): number {
  const n = when.getTime() / 86400000 + 2440587.5 - 2451545.0
  const L = mod(280.460 + 0.9856474 * n, 360)
  const g = rad(mod(357.528 + 0.9856003 * n, 360))
  const lambda = rad(L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g))
  const eps = rad(23.439 - 0.0000004 * n)
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda))
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda))
  const gmstDeg = mod(18.697374558 + 24.06570982441908 * n, 24) * 15
  const ha = rad(mod(gmstDeg + lon - deg(ra) + 180, 360) - 180)
  return deg(Math.asin(Math.sin(rad(lat)) * Math.sin(dec) + Math.cos(rad(lat)) * Math.cos(dec) * Math.cos(ha)))
}

/** The point on Earth where the sun is straight overhead (degrees, east positive). */
export function subsolarPoint(when: Date): { lat: number; lon: number } {
  const n = when.getTime() / 86400000 + 2440587.5 - 2451545.0
  const L = mod(280.460 + 0.9856474 * n, 360)
  const g = rad(mod(357.528 + 0.9856003 * n, 360))
  const lambda = rad(L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g))
  const eps = rad(23.439 - 0.0000004 * n)
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda))
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda))
  const gmstDeg = mod(18.697374558 + 24.06570982441908 * n, 24) * 15
  return { lat: deg(dec), lon: mod(deg(ra) - gmstDeg + 180, 360) - 180 }
}

export type SunPhase ='day' | 'night' | 'gray line'

export interface SunInfo {
  elevation: number
  phase: SunPhase
  nextSunrise?: Date
  nextSunset?: Date
}

const HORIZON = -0.833   // upper limb on the horizon, with refraction

/** Day/night now, plus the next sunrise and sunset (undefined during polar day or night). */
export function sunInfo(lat: number, lon: number, when: Date): SunInfo {
  const elevation = sunElevation(lat, lon, when)
  // The gray line: the sun is within a few degrees of the horizon, where D-layer absorption is low
  // and long-distance paths along the terminator open up.
  const phase: SunPhase = Math.abs(elevation) <= 4 ? 'gray line' : elevation > 0 ? 'day' : 'night'
  let nextSunrise: Date | undefined, nextSunset: Date | undefined
  let prev = elevation
  for (let m = 1; m <= 24 * 60 && !(nextSunrise && nextSunset); m++) {
    const t = new Date(when.getTime() + m * 60000)
    const e = sunElevation(lat, lon, t)
    if (!nextSunrise && prev < HORIZON && e >= HORIZON) nextSunrise = t
    if (!nextSunset && prev >= HORIZON && e < HORIZON) nextSunset = t
    prev = e
  }
  return { elevation, phase, nextSunrise, nextSunset }
}

/** Mean local solar time (from longitude alone), as a "HH:MM" string. */
export function localSolarTime(lon: number, when: Date): string {
  const h = mod(when.getUTCHours() + when.getUTCMinutes() / 60 + lon / 15, 24)
  return `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`
}
