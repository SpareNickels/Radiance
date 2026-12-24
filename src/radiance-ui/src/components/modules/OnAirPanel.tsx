import { useEffect, useMemo, useState } from 'react'
import { useReceiverStore, selectTuned } from '../../store/receiverStore'
import { useModuleSetting } from '../../store/settingsStore'
import RackModule, { type ModuleOption } from '../rack/RackModule'
import { useEibi, startsIn, duration, dayLabel, siteLatLon, type EibiEntry } from '../../lib/eibi'
import { useRadioLocation } from '../../lib/location'
import { distanceKm } from '../../lib/geo'
import { audibility, retainMuf, useMufMap, type Audibility } from '../../lib/audibility'
import { useSpectrumLabels } from '../../lib/spectrumLabels'
import { usePeakStore, retainPeaks } from '../../lib/peakService'
import { tuneTo } from '../../lib/radio'
import { useOutOfReach, OUT_OF_REACH } from '../../hooks/useOutOfReach'
import { chipBtn, hint, label8 } from './modeStyles'
import { fs } from '../../lib/fs'
import type { DemodMode } from '../../types/radio'

const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)' }
const MAX_SHOWN = 50
const LABEL_SPAN_HZ = 4e6      // name stations on the waterfall only when the view is narrow enough to read them
const HEARD_HZ = 1500          // a carrier this close to a scheduled frequency counts as that station being heard

const OPTIONS: ModuleOption[] = [
  { key: 'labels', label: 'Name stations on the waterfall', type: 'toggle', default: false },
]

/** The mode to listen to an entry in. */
function modeFor(e: EibiEntry): DemodMode {
  if (e.flags === 'LSB') return 'LSB'
  if (e.flags === 'USB') return 'USB'
  if (e.lang === '-CW') return 'CW'
  return e.utility ? 'USB' : 'AM'
}

const hhmm = (mins: number) => `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}${String(mins % 60).padStart(2, '0')}`
const clock = (mins: number) => `${hhmm(mins).slice(0, 2)}:${hhmm(mins).slice(2)}`
const span = (e: EibiEntry) => duration(e) >= 1440 ? 'all day' : `${clock(e.start)}–${clock(e.end % 1440)}z`
const hm = (m: number) => m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`

interface Item { e: EibiEntry; km: number | null; when: number; aud: Audibility | null }   // when: minutes until it is on (0 = on now); aud: null when the path is unknown
interface Show { key: string; e: EibiEntry; khz: number[]; km: number | null; when: number; heard: number[]; closed: Map<number, string> }

/** What is on the air, as a guide: now with how far through each broadcast is, and the schedule ahead. Click to tune. */
export default function OnAirPanel() {
  const live = useReceiverStore(s => s.connectionStatus === 'Receiving')
  const hw = useReceiverStore(s => s.state.hardware)
  const tunedHz = useReceiverStore(s => selectTuned(s)?.frequencyHz)
  const outOfReach = useOutOfReach()
  const { data, status, load } = useEibi()
  const loc = useRadioLocation()
  const [view, setView] = useModuleSetting<'now' | 'sched'>('OnAirPanel', 'view', 'now')
  const [scope, setScope] = useModuleSetting<'view' | 'all'>('OnAirPanel', 'scope', 'view')
  const [kind, setKind] = useModuleSetting<'bc' | 'util' | 'all'>('OnAirPanel', 'kind', 'bc')
  const [sort, setSort] = useModuleSetting<'time' | 'freq' | 'heard' | 'near'>('OnAirPanel', 'sort', 'freq')
  const [ahead, setAhead] = useModuleSetting<number>('OnAirPanel', 'ahead', 180)
  const [lang, setLang] = useModuleSetting('OnAirPanel', 'lang', '')
  const [heardOnly, setHeardOnly] = useModuleSetting('OnAirPanel', 'heardOnly', false)
  const [likely, setLikely] = useModuleSetting('OnAirPanel', 'likely', true)
  const [labels] = useModuleSetting('OnAirPanel', 'labels', false)
  const [text, setText] = useState('')
  const [more, setMore] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const setLabels = useSpectrumLabels(s => s.setLabels)

  useEffect(() => { void load() }, [load])
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(id) }, [])

  const sched = view === 'sched'
  const order = sched ? (sort === 'heard' ? 'time' : sort) : (sort === 'time' ? 'freq' : sort)
  const window = sched ? ahead : 0
  const spanLoKhz = (hw.hwCenterHz - hw.sampleRateHz / 2) / 1000, spanHiKhz = (hw.hwCenterHz + hw.sampleRateHz / 2) / 1000
  const haveSpan = live && hw.sampleRateHz > 0

  // Carriers the peak finder sees: a scheduled station sitting on one is really there.
  useEffect(() => retainPeaks(), [])
  const peaks = usePeakStore(s => s.peaks)
  useEffect(() => retainMuf(), [])
  const mufGrid = useMufMap(s => s.grid)
  const heardAt = (khz: number) => haveSpan && peaks.some(p => Math.abs(p.hz - khz * 1000) < HEARD_HZ)

  // Everything scheduled in the window, before the language, text and heard filters (so the language list matches).
  const items = useMemo<Item[]>(() => {
    if (!data) return []
    const rx = loc ? { lat: loc.lat, lon: loc.lon } : null
    const out: Item[] = []
    for (const e of data.entries) {
      if (scope === 'view' && haveSpan && (e.khz < spanLoKhz || e.khz > spanHiKhz)) continue
      if (kind === 'bc' && e.utility) continue
      if (kind === 'util' && !e.utility) continue
      if (e.flags === 'alt' || e.flags === 'harm' || e.flags === 'imod') continue
      const when = startsIn(e, now, window)
      if (when === null) continue
      const site = rx ? siteLatLon(e, data.codes) : null
      const tx = site ? { lat: site[0], lon: site[1] } : null
      out.push({
        e, when, km: rx && tx ? distanceKm(rx, tx) : null,
        aud: rx && tx ? audibility(rx, tx, e.khz, new Date(now.getTime() + when * 60000), mufGrid, when === 0) : null,
      })
    }
    return out
  }, [data, now, scope, kind, window, haveSpan, spanLoKhz, spanHiKhz, loc, mufGrid])

  const langs = useMemo(() => {
    const c = new Map<string, number>()
    for (const r of items) c.set(r.e.lang, (c.get(r.e.lang) ?? 0) + 1)
    return [...c].sort((a, b) => b[1] - a[1]).slice(0, 40)
  }, [items])

  // One row per program: the same station, language, target and times on several frequencies is one show.
  const { shows, hidden } = useMemo<{ shows: Show[]; hidden: number }>(() => {
    const q = text.trim().toLowerCase()
    const by = new Map<string, Show>()
    for (const r of items) {
      const e = r.e
      if (lang && e.lang !== lang) continue
      if (q && !(e.station.toLowerCase().includes(q) || (data?.codes.languages[e.lang] ?? '').toLowerCase().includes(q) ||
                 (data?.codes.targets[e.target] ?? '').toLowerCase().includes(q) || String(e.khz).startsWith(q))) continue
      const key = [e.station, e.lang, e.target, e.start, e.end, e.days?.join('') ?? '', e.flags].join('|')
      const s = by.get(key)
      const sh = s ?? { key, e, khz: [], km: r.km, when: r.when, heard: [], closed: new Map<number, string>() }
      if (!s) by.set(key, sh)
      sh.khz.push(e.khz)
      if (r.km !== null && (sh.km === null || r.km < sh.km)) sh.km = r.km
      if (r.aud && !r.aud.likely) sh.closed.set(e.khz, r.aud.why)
    }
    const out = [...by.values()]
    for (const s of out) { s.khz = [...new Set(s.khz)].sort((a, b) => a - b); s.heard = s.khz.filter(heardAt) }
    // A frequency the path cannot carry is hidden unless the waterfall shows it is there anyway.
    const reachable = (s: Show) => s.khz.some(k => !s.closed.has(k) || s.heard.includes(k))
    const hidden = likely ? out.filter(s => !reachable(s)).length : 0
    const f = (likely ? out.filter(reachable) : out).filter(s => !heardOnly || s.heard.length)
    const byFreq = (a: Show, b: Show) => a.khz[0] - b.khz[0]
    if (order === 'time') f.sort((a, b) => a.when - b.when || a.e.start - b.e.start || byFreq(a, b))
    else if (order === 'near') f.sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9) || byFreq(a, b))
    else if (order === 'heard') f.sort((a, b) => b.heard.length - a.heard.length || byFreq(a, b))
    else f.sort(byFreq)
    return { shows: f, hidden }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, lang, text, order, heardOnly, likely, data, peaks, haveSpan])

  // Names on the waterfall: only for signals that are really there (the peak finder says where), not the whole schedule.
  useEffect(() => {
    if (!labels || !haveSpan || hw.sampleRateHz > LABEL_SPAN_HZ) { setLabels('stations', []); return }
    const marks: { hz: number; label: string; fresh: boolean; color: string }[] = []
    for (const p of peaks) {
      const m = items.filter(r => r.when === 0 && Math.abs(r.e.khz * 1000 - p.hz) < HEARD_HZ)
        .sort((a, b) => Math.abs(a.e.khz * 1000 - p.hz) - Math.abs(b.e.khz * 1000 - p.hz))[0]
      if (m) marks.push({ hz: p.hz, label: m.e.station.slice(0, 18), fresh: true, color: '130,200,170' })
    }
    setLabels('stations', marks)
  }, [labels, haveSpan, hw.sampleRateHz, items, peaks, setLabels])
  useEffect(() => () => setLabels('stations', []), [setLabels])

  const shown = more ? shows : shows.slice(0, MAX_SHOWN)
  const chip = (on: boolean, off = false) => ({ ...chipBtn(on, off), padding: '3px 8px' })
  const codes = data?.codes
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes()
  const nowCount = shows.filter(s => s.when === 0).length

  const listen = (e: EibiEntry, khz: number) => void tuneTo({ hz: khz * 1000, mode: modeFor(e) })

  // In the schedule ordered by time, a heading before each hour the programs start in.
  const heading = (s: Show) => s.when === 0 ? 'On now' : `${clock(Math.floor(((mins + s.when) % 1440) / 60) * 60)} UTC`
  const headOf = (s: Show) => sched && order === 'time' ? heading(s) : ''

  return (
    <RackModule moduleId="OnAirPanel" title="On air" options={OPTIONS} meta={<div className={`faceplate-led ${nowCount ? '' : 'off'}`} />}>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
        <button style={chip(!sched)} onClick={() => setView('now')} title="What is on the air at this moment">On now</button>
        <button style={chip(sched)} onClick={() => setView('sched')} title="The schedule by time or by frequency">Schedule</button>
        <span style={{ width: 6 }} />
        <button style={chip(scope === 'view')} onClick={() => setScope('view')} title="Only what is in the waterfall's frequency range">In view</button>
        <button style={chip(scope === 'all')} onClick={() => setScope('all')} title="The whole shortwave schedule">All</button>
        <span style={{ width: 6 }} />
        <button style={chip(kind === 'bc')} onClick={() => setKind('bc')} title="Broadcasters">Broadcast</button>
        <button style={chip(kind === 'util')} onClick={() => setKind('util')} title="Morse, teletype, aircraft data and other utility signals">Utility</button>
        <button style={chip(kind === 'all')} onClick={() => setKind('all')}>Both</button>
      </div>
      <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
        <input value={text} onChange={e => setText(e.target.value)} placeholder="Search station, language, target or kHz"
               style={{ ...mono, flex: 1, minWidth: 0, fontSize: fs(10), background: '#06090b', border: '1px solid var(--border)', color: 'var(--text-primary)', padding: '3px 6px' }} />
        <select value={lang} onChange={e => setLang(e.target.value)} aria-label="Language"
                style={{ ...mono, fontSize: fs(10), maxWidth: 110, background: '#06090b', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
          <option value="">Any language</option>
          {langs.map(([l, n]) => <option key={l} value={l}>{codes?.languages[l] ?? (l || 'unknown')} · {n}</option>)}
        </select>
      </div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6, alignItems: 'center' }}>
        <span style={label8}>Order</span>
        {sched && <button style={chip(order === 'time')} onClick={() => setSort('time')} title="By when it starts">Time</button>}
        <button style={chip(order === 'freq')} onClick={() => setSort('freq')} title="By frequency">Channel</button>
        {!sched && <button style={chip(order === 'heard')} onClick={() => setSort('heard')} title="Stations whose carrier is on the waterfall first">Heard</button>}
        <button style={chip(order === 'near', !loc)} disabled={!loc} onClick={() => setSort('near')}
                title={loc ? 'Nearest transmitter first' : "Needs the receiver's location, which this one does not report"}>Near</button>
        <span style={{ flex: 1 }} />
        {sched && (
          <select value={ahead} onChange={e => setAhead(+e.target.value)} aria-label="How far ahead"
                  style={{ ...mono, fontSize: fs(10), background: '#06090b', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
            <option value={60}>Next hour</option><option value={180}>Next 3 h</option>
            <option value={720}>Next 12 h</option><option value={1440}>Next 24 h</option>
          </select>
        )}
        <button style={chip(likely, !loc)} disabled={!loc} onClick={() => setLikely(!likely)}
                title={loc ? 'Hide stations the path to this receiver cannot carry right now (band closed, too close, or daylight absorption). A rough guide.' : "Needs the receiver's location, which this one does not report"}>Likely audible</button>
        <button style={chip(heardOnly, !haveSpan)} disabled={!haveSpan} onClick={() => setHeardOnly(!heardOnly)}
                title={haveSpan ? 'Only stations whose carrier is on the waterfall' : 'Connect to a receiver to see which are really there'}>● Heard</button>
      </div>

      <div style={{ ...label8, display: 'flex', justifyContent: 'space-between' }}>
        <span>{now.toISOString().slice(11, 16)} UTC</span>
        <span>{status === 'ready' ? (sched ? `${shows.length} programs · ${nowCount} on now` : `${shows.length} on air`) : ''}</span>
      </div>
      {status === 'ready' && likely && loc && hidden > 0 && (
        <div style={hint}>{hidden} more {hidden === 1 ? 'is' : 'are'} scheduled but unlikely to reach this receiver now. Turn off Likely audible to see them.</div>
      )}
      {status === 'loading' && <div style={hint}>Loading the schedule…</div>}
      {status === 'error' && <div style={{ ...hint, color: 'var(--warn)' }}>Could not load the schedule.</div>}
      {status === 'ready' && shows.length === 0 && (
        <div style={hint}>{heardOnly ? 'No scheduled station is showing a carrier here. Turn off Heard to see the schedule.'
          : scope === 'view' && haveSpan ? 'Nothing scheduled in this part of the spectrum. Try All, or zoom out.' : 'Nothing matches.'}</div>
      )}
      {shown.map((s, i) => {
        const e = s.e, on = s.when === 0
        const head = headOf(s)
        const showHead = head !== '' && (i === 0 || head !== headOf(shown[i - 1]))
        const left = on ? ((e.end % 1440) - mins + 1440) % 1440 || 1440 : 0
        const dur = duration(e), allDay = dur >= 1440, frac = on && !allDay ? Math.max(0, Math.min(1, (dur - left) / dur)) : 0
        const days = dayLabel(e.days)
        const target = e.target ? (codes?.targets[e.target] ?? codes?.countries[e.target] ?? e.target) : ''
        const first = s.heard[0] ?? s.khz[0]
        const tunedHere = tunedHz !== undefined && s.khz.some(k => Math.abs(tunedHz - k * 1000) < 600)
        return (
          <div key={s.key}>
            {showHead && <div style={{ ...label8, marginTop: 8, color: on ? 'var(--accent)' : 'var(--text-dim)' }}>{head}</div>}
            <div style={{
              marginTop: 2, padding: '4px 6px', opacity: on ? 1 : 0.8,
              background: tunedHere ? 'linear-gradient(180deg, #1a2e38 0%, #0e1e28 100%)' : '#0a0d0f',
              border: `1px solid ${tunedHere ? 'var(--accent-dim)' : 'var(--border)'}`,
            }}>
              <button onClick={() => listen(e, first)} title={outOfReach(first * 1000) ? OUT_OF_REACH : `Tune ${first} kHz`}
                      style={{ ...mono, display: 'flex', gap: 6, width: '100%', padding: 0, background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer', opacity: outOfReach(first * 1000) ? 0.4 : 1, fontSize: fs(10), color: tunedHere ? 'var(--accent)' : 'var(--text-primary)' }}>
                <span title={s.heard.length ? 'A carrier is on the waterfall at this frequency' : 'No carrier seen'}
                      style={{ color: s.heard.length ? 'var(--ok, #6fcf97)' : 'transparent' }}>●</span>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.station}</span>
                <span style={{ color: 'var(--text-dim)', fontSize: fs(8) }}>{codes?.languages[e.lang]?.slice(0, 12) ?? e.lang}</span>
              </button>
              <div style={{ ...mono, fontSize: fs(8), color: 'var(--text-dim)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {[target && `to ${target}`, s.km !== null && `${Math.round(s.km).toLocaleString()} km`, days, e.flags && ['test', 'tent', 'irr'].includes(e.flags) ? e.flags : ''].filter(Boolean).join(' · ')}
              </div>
              {on && !allDay && (
                <div title={`${Math.round(frac * 100)}% through`} style={{ height: 3, background: '#1a2226', marginTop: 3 }}>
                  <div style={{ height: '100%', width: `${frac * 100}%`, background: left <= 10 ? 'var(--warn)' : 'var(--accent-dim)' }} />
                </div>
              )}
              <div style={{ ...mono, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: fs(8), color: 'var(--text-dim)', marginTop: 3 }}>
                <span>{span(e)}</span>
                <span style={{ color: on ? (left <= 10 ? 'var(--warn)' : 'var(--text-secondary)') : 'var(--accent-dim)' }}>
                  {on ? (allDay ? 'on all day' : `${hm(left)} left`) : `in ${hm(s.when)}`}
                </span>
                <span style={{ flex: 1 }} />
                {s.khz.slice(0, 6).map(k => (
                  <button key={k} onClick={() => listen(e, k)} title={`Tune ${k} kHz${s.heard.includes(k) ? ' (carrier seen)' : ''}${s.closed.get(k) ? `. Unlikely: ${s.closed.get(k)}` : ''}`}
                          style={{ ...mono, fontSize: fs(9), padding: '1px 4px', cursor: 'pointer', background: 'transparent', opacity: outOfReach(k * 1000) || (s.closed.has(k) && !s.heard.includes(k)) ? 0.45 : 1,
                                   border: `1px solid ${tunedHz !== undefined && Math.abs(tunedHz - k * 1000) < 600 ? 'var(--accent)' : 'var(--border)'}`,
                                   color: s.heard.includes(k) ? 'var(--ok, #6fcf97)' : 'var(--text-primary)' }}>{k}</button>
                ))}
                {s.khz.length > 6 && <span>+{s.khz.length - 6}</span>}
              </div>
            </div>
          </div>
        )
      })}
      {shows.length > MAX_SHOWN && !more && (
        <button style={{ ...chipBtn(false), width: '100%', padding: '5px 0', marginTop: 6 }} onClick={() => setMore(true)}>Show all {shows.length}</button>
      )}
      {data && (
        <div style={{ ...hint, marginTop: 8, marginBottom: 0 }}>
          Schedule: EiBi {data.season}{data.fetched ? `, fetched ${data.fetched}` : ''}. Kept up to date by the server.
          Times can differ from what is really on the air.
        </div>
      )}
    </RackModule>
  )
}
