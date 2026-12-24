// The EiBi shortwave schedule (eibispace.de): who is on which frequency, when. The server keeps the CSV fresh
// (src/Radiance.Server/Services/EibiService.cs); a copy is also baked into the build. Names for the language, country and
// target codes, and where transmitter sites are, come from eibi-codes.json (built by scripts/build-eibi-codes.mjs).

import { publicUrl } from './demo'
import { create } from 'zustand'

export interface EibiEntry {
  khz:      number
  start:    number          // minutes after 00:00 UTC
  end:      number          // may be before start: the broadcast crosses midnight
  days:     number[] | null // 1 = Monday ... 7 = Sunday; null = every day
  flags:    string          // what the days column said when it was not days of the week (alt, irr, test, tent...)
  itu:      string          // the station's home country
  station:  string
  lang:     string
  target:   string
  site:     string          // transmitter site code, "/ABC-x" when in another country
  utility:  boolean
  fromDate?: [number, number]   // [month, day] for entries valid only part of the season
  toDate?:   [number, number]
}

export interface EibiCodes {
  languages: Record<string, string>
  countries: Record<string, string>
  targets:   Record<string, string>
  sites:     Record<string, Record<string, [number, number]>>
}

export interface EibiData { entries: EibiEntry[]; codes: EibiCodes; season: string; fetched: string }

const DAY = { Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6, Su: 7 } as const
const DAY_TOKENS = /^((Mo|Tu|We|Th|Fr|Sa|Su)|[-,])+$/

/** "Mo-Fr", "We-Mo", "Tu,Th", "SaSu", "1245" -> day numbers, or null when the text is not a plain list of days. */
export function parseDays(text: string): number[] | null {
  if (/^[1-7]+$/.test(text)) return [...new Set(text.split('').map(Number))]
  if (!DAY_TOKENS.test(text)) return null
  const out = new Set<number>()
  let prev: number | null = null, range = false
  for (const t of text.match(/Mo|Tu|We|Th|Fr|Sa|Su|[-,]/g) ?? []) {
    if (t === '-') { range = true; continue }
    if (t === ',') { range = false; continue }
    const d = DAY[t as keyof typeof DAY]
    if (range && prev !== null) { for (let x: number = prev; ; x = x % 7 + 1) { out.add(x); if (x === d) break } }
    else out.add(d)
    prev = d; range = false
  }
  return [...out]
}

const mmdd = (s: string): [number, number] | undefined => /^\d{4}$/.test(s) ? [+s.slice(2), +s.slice(0, 2)] : undefined   // "0401" is the 4th of January

export function parseCsv(text: string): EibiEntry[] {
  const out: EibiEntry[] = []
  for (const line of text.split('\n')) {
    const f = line.split(';')
    if (f.length < 9) continue
    const khz = parseFloat(f[0]); const t = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(f[1])
    if (!(khz > 0) || !t) continue
    const persist = parseInt(f[8], 10)
    if (persist === 8) continue                       // inactive
    const daysText = f[2].trim(), days = daysText ? parseDays(daysText) : null
    out.push({
      khz, start: +t[1] * 60 + +t[2], end: +t[3] * 60 + +t[4], days,
      flags: daysText && days === null ? daysText : '',
      itu: f[3], station: f[4].trim(), lang: f[5].trim(), target: f[6].trim(), site: f[7].trim(),
      utility: persist >= 90 || /^-(CW|TY|HF|EC)$/.test(f[5].trim()) || /\b(fax|rtty|volmet|navtex|ale)\b/i.test(f[4]),   // morse, teletype, data, weather fax...
      ...(persist % 90 === 6 ? { fromDate: mmdd(f[9] ?? ''), toDate: mmdd(f[10] ?? '') } : {}),
    })
  }
  return out.sort((a, b) => a.khz - b.khz)
}

/** Is this scheduled to be on the air at `now`? Entries that are alternatives, tests or irregular still say so in `flags`. */
export function onAir(e: EibiEntry, now: Date): boolean {
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes()
  const wraps = e.end <= e.start
  const inTime = e.start === 0 && e.end >= 1440 ? true : wraps ? mins >= e.start || mins < e.end : mins >= e.start && mins < e.end
  if (!inTime) return false
  // A broadcast that crossed midnight is still "yesterday's" until it ends.
  const dow = (now.getUTCDay() + 6) % 7 + 1, day = wraps && mins < e.end ? (dow + 5) % 7 + 1 : dow
  if (e.days && !e.days.includes(day)) return false
  if (e.fromDate && e.toDate) {
    const v = (now.getUTCMonth() + 1) * 100 + now.getUTCDate(), a = e.fromDate[0] * 100 + e.fromDate[1], b = e.toDate[0] * 100 + e.toDate[1]
    if (a <= b ? v < a || v > b : v < a && v > b) return false
  }
  return true
}

/** Minutes until it next comes on the air: 0 if it is on now, null if that is not within `maxMin`. */
export function startsIn(e: EibiEntry, now: Date, maxMin: number): number | null {
  if (onAir(e, now)) return 0
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes()
  const base = Math.floor(now.getTime() / 60000) * 60000
  const first = (e.start - mins + 1440) % 1440 || 1440
  for (let d = first; d <= maxMin; d += 1440) if (onAir(e, new Date(base + d * 60000))) return d
  return null
}

/** How long the broadcast runs, in minutes. */
export const duration = (e: EibiEntry) => ((e.end - e.start + 1440) % 1440) || 1440

const DAY_NAMES = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
/** "Mo-Fr", "Sa,Su", "" when it is every day. */
export function dayLabel(days: number[] | null): string {
  if (!days || days.length >= 7) return ''
  const d = [...days].sort((a, b) => a - b)
  if (d.length >= 3 && d[d.length - 1] - d[0] === d.length - 1) return `${DAY_NAMES[d[0] - 1]}-${DAY_NAMES[d[d.length - 1] - 1]}`
  return d.map(x => DAY_NAMES[x - 1]).join(',')
}

/** Minutes until it goes off the air (assumes it is on now). */
export function minutesLeft(e: EibiEntry, now: Date): number {
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes()
  return ((e.end % 1440) - mins + 1440) % 1440 || 1440
}

/** Where the transmitter is, if EiBi's README knew. Falls back to any site in that country. */
export function siteLatLon(e: EibiEntry, codes: EibiCodes): [number, number] | null {
  const m = /^\/([A-Z]{1,4})-?(.*)$/.exec(e.site)
  const host = m ? m[1] : e.itu, code = m ? m[2] : e.site
  const s = codes.sites[host]
  if (!s) return null
  return s[code] ?? s[''] ?? Object.values(s)[0] ?? null
}

interface EibiState {
  data: EibiData | null
  status: 'idle' | 'loading' | 'ready' | 'error'
  load: () => Promise<void>
}

export const useEibi = create<EibiState>((set, get) => ({
  data: null, status: 'idle',
  load: async () => {
    if (get().status === 'loading' || get().status === 'ready') return
    set({ status: 'loading' })
    try {
      const [csv, codes, meta] = await Promise.all([
        fetch(publicUrl('catalog/eibi.csv')).then(r => { if (!r.ok) throw new Error(`eibi.csv ${r.status}`); return r.text() }),
        fetch(publicUrl('catalog/eibi-codes.json')).then(r => r.json() as Promise<EibiCodes>),
        fetch(publicUrl('catalog/eibi.meta.json')).then(r => r.json() as Promise<{ season: string; fetched: string }>).catch(() => ({ season: '', fetched: '' })),
      ])
      set({ data: { entries: parseCsv(csv), codes, season: meta.season, fetched: meta.fetched }, status: 'ready' })
    } catch { set({ status: 'error' }) }
  },
}))

/** Entries within `tolKhz` of a frequency (binary search over the sorted list). */
export function near(entries: EibiEntry[], khz: number, tolKhz: number): EibiEntry[] {
  let lo = 0, hi = entries.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (entries[mid].khz < khz - tolKhz) lo = mid + 1; else hi = mid }
  const out: EibiEntry[] = []
  for (let i = lo; i < entries.length && entries[i].khz <= khz + tolKhz; i++) out.push(entries[i])
  return out
}
