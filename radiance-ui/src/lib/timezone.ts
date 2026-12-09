// What time is it where the receiver is? Position alone gives only "solar" time, so we ask a free,
// keyless timezone lookup (Open-Meteo) once per roughly 10 km square and remember the answer. If it is
// unreachable we fall back to mean solar time from longitude and say so.

import { useEffect, useState } from 'react'

const KEY = 'tz.cache'
const mem = new Map<string, string>(((): [string, string][] => {
  try { return Object.entries(JSON.parse(localStorage.getItem(KEY) ?? '{}')) } catch { return [] }
})())
const pending = new Map<string, Promise<string | null>>()

const cell = (lat: number, lon: number) => `${lat.toFixed(1)},${lon.toFixed(1)}`

function lookup(lat: number, lon: number): Promise<string | null> {
  const k = cell(lat, lon)
  const have = mem.get(k)
  if (have) return Promise.resolve(have)
  let p = pending.get(k)
  if (!p) {
    p = fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(1)}&longitude=${lon.toFixed(1)}&current=temperature_2m&timezone=auto`)
      .then(r => r.ok ? r.json() : null)
      .then(j => {
        const tz = typeof j?.timezone === 'string' ? j.timezone : null
        if (tz) {
          try { new Intl.DateTimeFormat('en', { timeZone: tz }) } catch { return null }
          mem.set(k, tz)
          try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(mem))) } catch { /* storage full or blocked */ }
        }
        return tz
      })
      .catch(() => null)
      .finally(() => pending.delete(k))
    pending.set(k, p)
  }
  return p
}

/** IANA timezone name for a position: undefined while looking, null if it could not be found. */
export function useZoneAt(pos: { lat: number; lon: number } | null): string | null | undefined {
  const k = pos ? cell(pos.lat, pos.lon) : ''
  const [tz, setTz] = useState<{ k: string; v: string | null } | null>(null)
  useEffect(() => {
    if (!pos) return
    let live = true
    void lookup(pos.lat, pos.lon).then(v => { if (live) setTz({ k, v }) })
    return () => { live = false }
  }, [k])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!pos) return null
  const cached = mem.get(k)
  if (cached) return cached
  return tz && tz.k === k ? tz.v : undefined
}
