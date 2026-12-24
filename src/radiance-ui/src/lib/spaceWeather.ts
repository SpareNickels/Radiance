// Space weather from NOAA's Space Weather Prediction Center. Public, free, no key, and it allows
// cross-origin reads, so the browser fetches it directly.
//   10.7 cm solar flux  – overall ionization (higher = better HF)
//   planetary K index   – geomagnetic disturbance (0 calm … 9 storm; high K degrades HF)
//   GOES X-ray flux     – flare class (M and X flares cause short-wave fadeouts on the sunlit side)

const BASE = 'https://services.swpc.noaa.gov'

export interface SpaceWeather {
  sfi?: number
  kp?: number
  xrayFlux?: number               // W/m², 0.1–0.8 nm
  xrayClass?: string              // e.g. "C2.4"
  xraySeries?: number[]           // last ~6 h, log10 of flux
  fetched: number
  error?: string
}

export function flareClass(flux: number): string {
  const bands: [string, number][] = [['X', 1e-4], ['M', 1e-5], ['C', 1e-6], ['B', 1e-7], ['A', 1e-8]]
  for (const [letter, base] of bands) if (flux >= base) return `${letter}${(flux / base).toFixed(1)}`
  return `A${Math.max(0, flux / 1e-8).toFixed(1)}`
}

async function json<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(10000) })
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return res.json() as Promise<T>
}

export async function fetchSpaceWeather(): Promise<SpaceWeather> {
  const out: SpaceWeather = { fetched: Date.now() }
  const [flux, kp, xray] = await Promise.allSettled([
    json<{ flux: number }[]>('/products/summary/10cm-flux.json'),
    json<{ kp_index: number; estimated_kp?: number }[]>('/json/planetary_k_index_1m.json'),
    json<{ flux: number; energy: string }[]>('/json/goes/primary/xrays-6-hour.json'),
  ])
  if (flux.status === 'fulfilled' && flux.value[0]) out.sfi = Number(flux.value[0].flux)
  if (kp.status === 'fulfilled' && kp.value.length) {
    const last = kp.value[kp.value.length - 1]
    out.kp = last.estimated_kp ?? last.kp_index
  }
  if (xray.status === 'fulfilled') {
    const long = xray.value.filter(r => r.energy === '0.1-0.8nm' && r.flux > 0)
    if (long.length) {
      out.xrayFlux = long[long.length - 1].flux
      out.xrayClass = flareClass(out.xrayFlux)
      const step = Math.max(1, Math.floor(long.length / 72))
      out.xraySeries = long.filter((_, i) => i % step === 0).map(r => Math.log10(r.flux))
    }
  }
  if (out.sfi === undefined && out.kp === undefined && out.xrayFlux === undefined) out.error = 'NOAA space weather is unreachable'
  return out
}
