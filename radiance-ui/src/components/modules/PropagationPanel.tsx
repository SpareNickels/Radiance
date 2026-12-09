import { useEffect, useMemo, useState } from 'react'
import RackModule from '../rack/RackModule'
import { fs } from '../../lib/fs'
import { useModuleSize } from '../../lib/moduleSize'
import { fetchSpaceWeather, type SpaceWeather } from '../../lib/spaceWeather'
import { sunInfo, localSolarTime, type SunInfo } from '../../lib/sun'
import { MANUAL_LOC_MODULE, manualLocKey, parseLocationInput, useRadioLocation } from '../../lib/location'
import { useRadioKey } from '../../store/memoryStore'
import { useSettings, useReadoutStyle, useModuleSetting } from '../../store/settingsStore'
import Readout, { READOUT_OPTION, TINT_OPTION, tintColor } from '../ui/Readout'
import type { ReadoutStyle } from '../../store/settingsStore'

const mono = { fontFamily: 'var(--font-mono)' } as const
const REFRESH_MS = 5 * 60_000

const sfiColor = (v?: number) => v === undefined ? 'var(--text-dim)' : v >= 120 ? '#5fd38d' : v >= 90 ? 'var(--text-primary)' : 'var(--warn)'
const kpColor  = (v?: number) => v === undefined ? 'var(--text-dim)' : v < 3.5 ? '#5fd38d' : v < 4.5 ? 'var(--warn)' : '#ff6b6b'
const flareColor = (c?: string) => !c ? 'var(--text-dim)' : c[0] === 'X' ? '#ff6b6b' : c[0] === 'M' ? 'var(--warn)' : 'var(--text-primary)'

const sfiShort = (v?: number) => v === undefined ? '' : v < 80 ? 'low' : v < 110 ? 'fair' : v < 150 ? 'good' : 'high'
const kpShort  = (v?: number) => v === undefined ? '' : v < 3.5 ? 'quiet' : v < 4.5 ? 'unsettled' : 'storm'
const flareShort = (c?: string) => !c ? '' : c[0] === 'X' ? 'major' : c[0] === 'M' ? 'moderate' : c[0] === 'C' ? 'minor' : 'calm'

// The longer explanations live behind a tap or hover so the panel stays quick to read.
const TIP_SFI = 'Solar flux (SFI) measures how strongly the sun ionises the upper atmosphere. Higher is better: above about 120 the higher bands (15 m and up) can open for long distances; below 80 they mostly stay closed.'
const TIP_KP = 'Kp measures geomagnetic disturbance from 0 to 9. Under about 3.5 is quiet. Higher values degrade HF, polar paths first.'
const TIP_FLARE = 'The X-ray class of the strongest recent solar flare (A, B, C, M, X, in rising order). M and X flares can black out HF on the sunlit side of Earth for minutes to hours.'
const TIP_BANDS = '"Good" means signals can travel far on that band right now, not that it is quiet or free of interference. "Tougher" bands are mostly closed for long distances at this hour. A rule of thumb from time of day and solar flux, not a forecast.'
const PHASE_TIP: Record<string, string> = {
  'day': 'Sun is up: the higher bands (20 m and up) work for long distances and the low bands are absorbed.',
  'night': 'Sun is down: the low bands (160-40 m) carry long distances and the high bands usually close.',
  'gray line': 'Sunrise or sunset zone: paths along the day/night line can be unusually strong on 80-20 m.',
}
const ALL_BANDS = ['160 m', '80 m', '60 m', '40 m', '30 m', '20 m', '17 m', '15 m', '12 m', '10 m']

/** Bands where long-distance (DX) signals should be able to travel at this hour. */
function bandHints(sun: SunInfo | null, sfi?: number): string[] {
  if (!sun) return []
  const high = sfi !== undefined && sfi >= 120
  if (sun.phase === 'gray line') return ['40 m', '30 m', '20 m', '80 m']
  if (sun.phase === 'day') return high ? ['20 m', '17 m', '15 m', '12 m', '10 m'] : ['20 m', '17 m', '15 m']
  return ['160 m', '80 m', '60 m', '40 m']
}

const hhmm = (d?: Date) => d ? `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}Z` : '—'

function Tile({ label, value, sub, color, tip, onTip, look, tint }: { label: string; value: string; sub?: string; color: string; tip: string; onTip: (t: string) => void; look: ReadoutStyle; tint: string }) {
  const hw = look === 'hardware'
  return (
    <div title={tip} onClick={() => onTip(tip)} style={{ flex: 1, minWidth: 0, background: '#0a0d0f', border: '1px solid var(--border)', padding: '5px 7px', cursor: 'help' }}>
      <div style={{ ...mono, fontSize: fs(8), letterSpacing: 1.5, textTransform: 'uppercase', color: 'var(--text-dim)' }}>{label}</div>
      {hw
        ? <div style={{ padding: '3px 0 2px' }}><Readout bare look={look} px={17} text={value} color={color === 'var(--text-dim)' ? color : tintColor(tint, color)} /></div>
        : <div style={{ ...mono, fontSize: fs(15), color, lineHeight: 1.2 }}>{value}</div>}
      {sub && <div style={{ ...mono, fontSize: fs(9), color }}>{sub}</div>}
    </div>
  )
}

function Chips({ label, bands, color, tip, onTip }: { label: string; bands: string[]; color: string; tip: string; onTip: (t: string) => void }) {
  if (!bands.length) return null
  return (
    <div title={tip} onClick={() => onTip(tip)} style={{ display: 'flex', gap: 6, alignItems: 'baseline', flexWrap: 'wrap', marginTop: 4, cursor: 'help' }}>
      <span style={{ ...mono, fontSize: fs(8), letterSpacing: 1.5, textTransform: 'uppercase', color, flex: '0 0 52px' }}>{label}</span>
      <span style={{ ...mono, fontSize: fs(10), color: 'var(--text-primary)' }}>{bands.join(' · ')}</span>
    </div>
  )
}

function Spark({ series }: { series: number[] }) {
  if (series.length < 2) return null
  const lo = -8, hi = -3   // log10 W/m²: A-class floor to a strong X flare
  const pts = series.map((v, i) => `${(i / (series.length - 1)) * 100},${100 - Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * 100}`).join(' ')
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ width: '100%', height: 28, display: 'block', marginTop: 4, background: '#04080a', border: '1px solid var(--border)' }}>
      {[-7, -6, -5, -4].map(v => <line key={v} x1="0" x2="100" y1={100 - (v - lo) / (hi - lo) * 100} y2={100 - (v - lo) / (hi - lo) * 100} stroke="rgba(255,255,255,0.08)" strokeWidth="0.6" vectorEffect="non-scaling-stroke" />)}
      <polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Solar and ionospheric conditions, plus day/night at the receiver. Reference only: it changes nothing on the radio. */
export default function PropagationPanel() {
  const { size } = useModuleSize('PropagationPanel')
  const cond = size === 'condensed'
  const [wx, setWx] = useState<SpaceWeather | null>(null)
  const [now, setNow] = useState(() => new Date())
  const loc = useRadioLocation()
  const radio = useRadioKey()
  const setModule = useSettings(s => s.setModule)
  const look = useReadoutStyle('PropagationPanel')
  const [tint] = useModuleSetting('PropagationPanel', 'tint', 'cyan')
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)

  useEffect(() => {
    let alive = true
    const load = () => void fetchSpaceWeather().then(w => { if (alive) setWx(w) })
    load()
    const id = setInterval(load, REFRESH_MS)
    return () => { alive = false; clearInterval(id) }
  }, [])
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(id) }, [])

  const sun = useMemo(() => loc ? sunInfo(loc.lat, loc.lon, now) : null, [loc, now])
  const good = bandHints(sun, wx?.sfi)
  const tough = good.length ? ALL_BANDS.filter(b => !good.includes(b)) : []
  const disturbed = (wx?.kp ?? 0) >= 4.5 || /^[MX]/.test(wx?.xrayClass ?? '')
  const [tip, setTip] = useState<string | null>(null)
  const showTip = (t: string) => setTip(cur => cur === t ? null : t)

  function saveLocation() {
    if (!radio) return
    if (!text.trim()) { setModule(MANUAL_LOC_MODULE, manualLocKey(radio), undefined); setEditing(false); setBad(false); return }
    const p = parseLocationInput(text)
    if (!p) { setBad(true); return }
    setModule(MANUAL_LOC_MODULE, manualLocKey(radio), p)
    setEditing(false); setBad(false)
  }

  const phaseIcon = sun?.phase === 'day' ? '☀' : sun?.phase === 'night' ? '☾' : '◐'

  return (
    <RackModule moduleId="PropagationPanel" title="Propagation" condensed options={[READOUT_OPTION, TINT_OPTION]}
      meta={<>
        {wx?.sfi !== undefined && <span>SFI {wx.sfi}</span>}
        {wx?.kp !== undefined && <span>K {wx.kp.toFixed(wx.kp % 1 ? 1 : 0)}</span>}
      </>}>
      {/* Space weather */}
      <div style={{ display: 'flex', gap: 6 }}>
        <Tile label="Solar flux" value={wx?.sfi !== undefined ? String(wx.sfi) : '—'} sub={sfiShort(wx?.sfi)} color={sfiColor(wx?.sfi)} tip={TIP_SFI} onTip={showTip} look={look} tint={tint} />
        <Tile label="Geomagnetic" value={wx?.kp !== undefined ? wx.kp.toFixed(1) : '—'} sub={kpShort(wx?.kp)} color={kpColor(wx?.kp)} tip={TIP_KP} onTip={showTip} look={look} tint={tint} />
        <Tile label="Solar flare" value={wx?.xrayClass ?? '—'} sub={flareShort(wx?.xrayClass)} color={flareColor(wx?.xrayClass)} tip={TIP_FLARE} onTip={showTip} look={look} tint={tint} />
      </div>
      {!cond && wx?.xraySeries && <Spark series={wx.xraySeries} />}
      {wx?.error && <div style={{ ...mono, fontSize: fs(9), color: 'var(--warn)', marginTop: 4 }}>{wx.error}</div>}
      {!wx && <div style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', marginTop: 4 }}>Loading NOAA space weather…</div>}

      {/* At the receiver */}
      <div style={{ marginTop: 8, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
        <div style={{ ...mono, fontSize: fs(10), color: 'var(--text-secondary)', display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
          {loc ? (
            <span title={`${loc.grid} · ${loc.lat.toFixed(3)}, ${loc.lon.toFixed(3)} · from ${loc.source}`}>
              <b style={{ color: 'var(--text-primary)' }}>{loc.place ?? loc.grid}</b>
              {loc.place && <span style={{ color: 'var(--text-dim)' }}> · {loc.grid}</span>}
            </span>
          ) : (
            <span style={{ color: 'var(--warn)' }}>
              {radio ? 'Receiver location unknown: day/night is off.' : 'Not connected: no receiver location.'}
            </span>
          )}
          {radio && !editing && (
            <button onClick={() => { setText(''); setEditing(true) }} style={{ ...mono, fontSize: fs(9), background: 'none', border: 'none', color: 'var(--accent-dim)', cursor: 'pointer', padding: 0 }}
                    title="Enter a grid square or latitude, longitude for this receiver">{loc?.source === 'manual' ? 'change' : 'set location'}</button>
          )}
        </div>
        {editing && (
          <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
            <input className="ctrl-input" autoFocus value={text} placeholder="EM40wa  or  30.02, -90.12 (blank = automatic)"
                   style={{ flex: 1, borderColor: bad ? 'var(--danger)' : undefined }}
                   onChange={e => { setText(e.target.value); setBad(false) }}
                   onKeyDown={e => { if (e.key === 'Enter') saveLocation(); if (e.key === 'Escape') setEditing(false) }} />
            <button className="rack-tool-btn" onClick={saveLocation}>Set</button>
          </div>
        )}

        {sun && loc && (
          <div style={{ marginTop: 6 }}>
            <div title={PHASE_TIP[sun.phase]} onClick={() => showTip(PHASE_TIP[sun.phase])} style={{ ...mono, fontSize: fs(15), color: sun.phase === 'night' ? 'var(--accent-dim)' : 'var(--warn)', cursor: 'help' }}>
              {phaseIcon} {sun.phase === 'gray line' ? 'Gray line' : sun.phase === 'day' ? 'Daytime' : 'Night'}
              <span style={{ fontSize: fs(11), color: 'var(--text-secondary)' }}> · {localSolarTime(loc.lon, now)} there</span>
            </div>
            {!cond && (
              <div style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', marginTop: 1 }}>
                {sun.phase !== 'night' && <>sunset {hhmm(sun.nextSunset)}</>}
                {sun.phase === 'gray line' && ' · '}
                {sun.phase !== 'day' && <>sunrise {hhmm(sun.nextSunrise)}</>}
              </div>
            )}
            <Chips label="Good" bands={good} color="#5fd38d" tip={TIP_BANDS} onTip={showTip} />
            {!cond && <Chips label="Tougher" bands={tough} color="var(--text-dim)" tip={TIP_BANDS} onTip={showTip} />}
            {disturbed && <div style={{ ...mono, fontSize: fs(9), color: 'var(--warn)', marginTop: 4 }}>Space weather is disturbed: expect worse than usual.</div>}
          </div>
        )}
      </div>
      {tip && <div onClick={() => setTip(null)} style={{ ...mono, fontSize: fs(9), color: 'var(--text-secondary)', lineHeight: 1.5, marginTop: 6, padding: '4px 6px', background: '#0a0d0f', border: '1px solid var(--border)', cursor: 'pointer' }}>{tip}</div>}
      {!cond && (
        <div style={{ ...mono, fontSize: fs(8), color: 'var(--text-dim)', marginTop: 6 }}>
          Source: NOAA SWPC{wx ? ` · updated ${new Date(wx.fetched).toISOString().slice(11, 16)}Z` : ''}
        </div>
      )}
    </RackModule>
  )
}
