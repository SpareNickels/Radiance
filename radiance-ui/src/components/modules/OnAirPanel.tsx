import { useEffect, useMemo, useState } from 'react'
import { useReceiverStore } from '../../store/receiverStore'
import { useModuleSetting } from '../../store/settingsStore'
import RackModule, { type ModuleOption } from '../rack/RackModule'
import { useEibi, onAir, minutesLeft, siteLatLon, type EibiEntry } from '../../lib/eibi'
import { useRadioLocation } from '../../lib/location'
import { distanceKm } from '../../lib/geo'
import { useSpectrumLabels } from '../../lib/spectrumLabels'
import { usePeakStore, retainPeaks } from '../../lib/peakService'
import { tuneTo } from '../../lib/radio'
import { chipBtn, hint, label8 } from './modeStyles'
import { fs } from '../../lib/fs'
import type { DemodMode } from '../../types/radio'

const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)' }
const MAX_SHOWN = 60
const LABEL_SPAN_HZ = 4e6      // name stations on the waterfall only when the view is narrow enough to read them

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

interface Row { e: EibiEntry; km: number | null; left: number }

/** What is scheduled to be on the air right now, from EiBi's shortwave schedule. Click to tune. */
export default function OnAirPanel() {
  const live = useReceiverStore(s => s.backend === 'kiwi' && s.connectionStatus === 'Receiving')
  const hw = useReceiverStore(s => s.state.hardware)
  const tunedHz = useReceiverStore(s => s.state.demods[0]?.frequencyHz)
  const { data, status, load } = useEibi()
  const loc = useRadioLocation()
  const [scope, setScope] = useModuleSetting<'view' | 'all'>('OnAirPanel', 'scope', 'view')
  const [kind, setKind] = useModuleSetting<'bc' | 'util' | 'all'>('OnAirPanel', 'kind', 'bc')
  const [sort, setSort] = useModuleSetting<'freq' | 'near'>('OnAirPanel', 'sort', 'freq')
  const [lang, setLang] = useModuleSetting('OnAirPanel', 'lang', '')
  const [labels] = useModuleSetting('OnAirPanel', 'labels', false)
  const [text, setText] = useState('')
  const [more, setMore] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const setLabels = useSpectrumLabels(s => s.setLabels)

  useEffect(() => { void load() }, [load])
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(id) }, [])

  const spanLoKhz = (hw.hwCenterHz - hw.sampleRateHz / 2) / 1000, spanHiKhz = (hw.hwCenterHz + hw.sampleRateHz / 2) / 1000
  const haveSpan = live && hw.sampleRateHz > 0

  // Everything on the air now in view, before the language and text filters (so the language list matches the view).
  const base = useMemo<Row[]>(() => {
    if (!data) return []
    const rx = loc ? { lat: loc.lat, lon: loc.lon } : null
    const out: Row[] = []
    for (const e of data.entries) {
      if (scope === 'view' && haveSpan && (e.khz < spanLoKhz || e.khz > spanHiKhz)) continue
      if (kind === 'bc' && e.utility) continue
      if (kind === 'util' && !e.utility) continue
      if (!onAir(e, now) || e.flags === 'alt' || e.flags === 'harm' || e.flags === 'imod') continue
      const site = rx ? siteLatLon(e, data.codes) : null
      out.push({ e, km: rx && site ? distanceKm(rx, { lat: site[0], lon: site[1] }) : null, left: minutesLeft(e, now) })
    }
    return out
  }, [data, now, scope, kind, haveSpan, spanLoKhz, spanHiKhz, loc])

  const langs = useMemo(() => {
    const c = new Map<string, number>()
    for (const r of base) c.set(r.e.lang, (c.get(r.e.lang) ?? 0) + 1)
    return [...c].sort((a, b) => b[1] - a[1]).slice(0, 40)
  }, [base])

  const rows = useMemo(() => {
    const q = text.trim().toLowerCase()
    const f = base.filter(r => (!lang || r.e.lang === lang) &&
      (!q || r.e.station.toLowerCase().includes(q) || (data?.codes.languages[r.e.lang] ?? '').toLowerCase().includes(q) || String(r.e.khz).startsWith(q)))
    return sort === 'near' ? f.sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9) || a.e.khz - b.e.khz) : f      // base is already by frequency
  }, [base, lang, text, sort, data])

  // Names on the waterfall: only for signals that are really there (the peak finder says where), not the whole schedule.
  useEffect(() => retainPeaks(), [])
  const peaks = usePeakStore(s => s.peaks)
  useEffect(() => {
    if (!labels || !haveSpan || hw.sampleRateHz > LABEL_SPAN_HZ) { setLabels('stations', []); return }
    const marks: { hz: number; label: string; fresh: boolean; color: string }[] = []
    for (const p of peaks) {
      const m = base.filter(r => Math.abs(r.e.khz * 1000 - p.hz) < 1500).sort((a, b) => Math.abs(a.e.khz * 1000 - p.hz) - Math.abs(b.e.khz * 1000 - p.hz))[0]
      if (m) marks.push({ hz: p.hz, label: m.e.station.slice(0, 18), fresh: true, color: '130,200,170' })
    }
    setLabels('stations', marks)
  }, [labels, haveSpan, hw.sampleRateHz, base, peaks, setLabels])
  useEffect(() => () => setLabels('stations', []), [setLabels])

  const shown = more ? rows : rows.slice(0, MAX_SHOWN)
  const chip = (on: boolean) => ({ ...chipBtn(on), padding: '3px 8px' })
  const codes = data?.codes

  return (
    <RackModule moduleId="OnAirPanel" title="On air" options={OPTIONS} meta={<div className={`faceplate-led ${rows.length ? '' : 'off'}`} />}>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
        <button style={chip(scope === 'view')} onClick={() => setScope('view')} title="Only what is in the waterfall's frequency range">In view</button>
        <button style={chip(scope === 'all')} onClick={() => setScope('all')} title="The whole shortwave schedule">All</button>
        <span style={{ width: 6 }} />
        <button style={chip(kind === 'bc')} onClick={() => setKind('bc')} title="Broadcasters">Broadcast</button>
        <button style={chip(kind === 'util')} onClick={() => setKind('util')} title="Morse, teletype, aircraft data and other utility signals">Utility</button>
        <button style={chip(kind === 'all')} onClick={() => setKind('all')}>Both</button>
      </div>
      <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
        <input value={text} onChange={e => setText(e.target.value)} placeholder="Search station or language"
               style={{ ...mono, flex: 1, minWidth: 0, fontSize: fs(10), background: '#06090b', border: '1px solid var(--border)', color: 'var(--text-primary)', padding: '3px 6px' }} />
        <select value={lang} onChange={e => setLang(e.target.value)} aria-label="Language"
                style={{ ...mono, fontSize: fs(10), maxWidth: 110, background: '#06090b', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
          <option value="">Any language</option>
          {langs.map(([l, n]) => <option key={l} value={l}>{codes?.languages[l] ?? (l || 'unknown')} · {n}</option>)}
        </select>
        <button style={chip(sort === 'near')} onClick={() => setSort(sort === 'near' ? 'freq' : 'near')}
                title="Nearest transmitter first (needs the receiver's location)">Near</button>
      </div>

      <div style={{ ...label8, display: 'flex', justifyContent: 'space-between' }}>
        <span>{now.toISOString().slice(11, 16)} UTC</span><span>{status === 'ready' ? `${rows.length} on air` : ''}</span>
      </div>
      {status === 'loading' && <div style={hint}>Loading the schedule…</div>}
      {status === 'error' && <div style={{ ...hint, color: 'var(--warn)' }}>Could not load the schedule.</div>}
      {status === 'ready' && rows.length === 0 && (
        <div style={hint}>{scope === 'view' && haveSpan ? 'Nothing scheduled in this part of the spectrum right now. Try All, or zoom out.' : 'Nothing matches.'}</div>
      )}
      {shown.map((r, i) => {
        const e = r.e, tuned = tunedHz !== undefined && Math.abs(tunedHz - e.khz * 1000) < 600
        return (
          <button key={`${e.khz}-${e.station}-${e.start}-${i}`} onClick={() => void tuneTo({ hz: e.khz * 1000, mode: modeFor(e) })}
                  title={`${e.station} · ${codes?.countries[e.itu] ?? e.itu}${e.target ? ` → ${codes?.targets[e.target] ?? e.target}` : ''} · ${hhmm(e.start)}–${hhmm(e.end % 1440)} UTC${e.flags ? ` · ${e.flags}` : ''}`}
                  style={{
                    ...mono, display: 'block', width: '100%', padding: '4px 6px', marginTop: 2, textAlign: 'left', cursor: 'pointer',
                    background: tuned ? 'linear-gradient(180deg, #1a2e38 0%, #0e1e28 100%)' : '#0a0d0f',
                    border: `1px solid ${tuned ? 'var(--accent-dim)' : 'var(--border)'}`, color: tuned ? 'var(--accent)' : 'var(--text-primary)',
                  }}>
            <div style={{ display: 'flex', gap: 8, fontSize: fs(10) }}>
              <span style={{ minWidth: 58 }}>{e.khz}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.station}</span>
              <span style={{ color: 'var(--text-dim)', fontSize: fs(8) }}>{codes?.languages[e.lang]?.slice(0, 12) ?? e.lang}</span>
            </div>
            <div style={{ display: 'flex', gap: 8, fontSize: fs(8), color: 'var(--text-dim)' }}>
              <span style={{ minWidth: 58 }}>{e.flags && ['test', 'tent', 'irr'].includes(e.flags) ? e.flags : ''}</span>
              <span style={{ flex: 1 }}>{e.target ? (codes?.targets[e.target] ?? codes?.countries[e.target] ?? e.target) : ''}{r.km !== null ? ` · ${Math.round(r.km).toLocaleString()} km` : ''}</span>
              <span>until {hhmm((e.end) % 1440)}z</span>
            </div>
          </button>
        )
      })}
      {rows.length > MAX_SHOWN && !more && (
        <button style={{ ...chipBtn(false), width: '100%', padding: '5px 0', marginTop: 6 }} onClick={() => setMore(true)}>Show all {rows.length}</button>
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
