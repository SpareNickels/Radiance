// Contour lines of the Maximum Usable Frequency (or the critical frequency foF2) for the Globe, from
// prop.kc2g.com via the server's cache (/api/muf). One line per contour piece; value in MHz.

import { create } from 'zustand'

export type IonoKind = 'muf' | 'fof2'
export interface IonoLine { value: number; pts: [number, number][] }          // [lon, lat]
interface IonoState { kind: IonoKind | null; lines: IonoLine[]; fetched: number; status: 'idle' | 'loading' | 'ready' | 'error' }

export const useIono = create<IonoState>(() => ({ kind: null, lines: [], fetched: 0, status: 'idle' }))

/** A color for a frequency: low is blue, high is red. */
export const ionoColor = (mhz: number) => `hsl(${Math.round(230 - Math.max(0, Math.min(1, (mhz - 2) / 28)) * 230)} 90% 62%)`

interface Feature { geometry: { type: string; coordinates: [number, number][] }; properties: { 'level-value': number } }

async function load(kind: IonoKind): Promise<void> {
  useIono.setState(s => ({ status: s.kind === kind && s.lines.length ? s.status : 'loading', kind }))
  try {
    const res = await fetch(`/api/muf/${kind}`)
    if (!res.ok) throw new Error(String(res.status))
    const fc = await res.json() as { features: Feature[] }
    const lines = fc.features.filter(f => f.geometry.type === 'LineString').map(f => ({ value: f.properties['level-value'], pts: f.geometry.coordinates }))
    const at = Date.parse(res.headers.get('X-Map-Time') ?? '') || Date.now()
    if (useIono.getState().kind === kind) useIono.setState({ lines, fetched: at, status: 'ready' })
  } catch {
    if (useIono.getState().kind === kind) useIono.setState(s => ({ status: s.lines.length ? 'ready' : 'error' }))
  }
}

let users = 0
let timer: ReturnType<typeof setInterval> | null = null
let current: IonoKind | null = null

/** Ask for a map to be kept loaded and refreshed (every 15 minutes) while the overlay is on. Call the result to let go. */
export function retainIono(kind: IonoKind): () => void {
  if (current !== kind) { current = kind; useIono.setState({ lines: [], fetched: 0 }); void load(kind) }
  if (users++ === 0) timer = setInterval(() => { if (current) void load(current) }, 15 * 60_000)
  let released = false
  return () => {
    if (released) return; released = true
    if (--users === 0 && timer) { clearInterval(timer); timer = null; current = null; useIono.setState({ kind: null, lines: [], status: 'idle' }) }
  }
}
