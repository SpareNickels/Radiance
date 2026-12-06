import { useEffect, useRef, useState } from 'react'
import { useReceiverStore } from '../../store/receiverStore'
import RackModule from '../rack/RackModule'
import { fs } from '../../lib/fs'
import { useModuleSize } from '../../lib/moduleSize'

// S-meter (HF convention: S9 = -73 dBm, 6 dB per S-unit, then dB over S9) + AGC.

const FLOOR = -127            // S0-ish
const S9    = -73
const TOP   = -13             // S9 + 60
const SEGS  = 36

function sLabel(dbm: number): string {
  if (dbm >= S9) return `S9+${Math.round(dbm - S9)}`
  return `S${Math.max(0, Math.round((dbm - FLOOR) / 6) )}`
}

export default function KiwiSignal() {
  const live       = useReceiverStore(s => s.backend === 'kiwi' && s.state.demods.length > 0)
  const subscribe  = useReceiverStore(s => s.subscribeMetrics)
  const setAgc     = useReceiverStore(s => s.kiwiSetAgc)

  const [dbm, setDbm] = useState(FLOOR)
  const [snr, setSnr] = useState(0)
  const peak = useRef(FLOOR)
  const [peakDbm, setPeakDbm] = useState(FLOOR)
  const [agc, setAgcOn] = useState(true)
  const [gain, setGain] = useState(50)

  useEffect(() => subscribe(m => {
    setDbm(m.signalDbm); setSnr(m.snrDb)
    peak.current = Math.max(m.signalDbm, peak.current - 1.5)       // slow-falling peak hold
    setPeakDbm(peak.current)
  }), [subscribe])

  const norm = (v: number) => Math.max(0, Math.min(1, (v - FLOOR) / (TOP - FLOOR)))
  const lit  = live ? Math.round(norm(dbm) * SEGS) : 0
  const pk   = live ? Math.round(norm(peakDbm) * SEGS) : -1
  const s9seg = Math.round(norm(S9) * SEGS)

  const cond = useModuleSize('KiwiSignal').size === 'condensed'

  return (
    <RackModule moduleId="KiwiSignal" title="Signal" condensed meta={<span>{live ? sLabel(dbm) : '—'}</span>}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 6 }}>
        <div className="freq-readout" style={{ fontSize: fs(22), opacity: live ? 1 : 0.4 }}>
          {live ? sLabel(dbm) : '—'}
        </div>
        <div className="freq-sub">{live ? `${dbm.toFixed(1)} dBm · SNR ${snr.toFixed(0)} dB` : ''}</div>
      </div>

      {/* segmented LED bar */}
      <div style={{ display: 'flex', gap: 1, height: 16, padding: 3, background: '#04080a', border: '1px solid var(--border)' }}>
        {Array.from({ length: SEGS }, (_, i) => {
          const on = i < lit, isPeak = i === pk - 1
          const hot = i >= s9seg
          const color = hot ? '#ff9a3c' : '#00d4ff'
          return <div key={i} style={{
            flex: 1, background: on || isPeak ? color : '#0f1a20', opacity: on ? 1 : isPeak ? 0.9 : 0.5,
            boxShadow: on ? `0 0 4px ${color}66` : 'none',
          }} />
        })}
      </div>
      <div style={{ position: 'relative', height: 12, fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)' }}>
        {[1, 3, 5, 7, 9].map(n => (
          <span key={n} style={{ position: 'absolute', left: `${norm(FLOOR + n * 6) * 100}%`, transform: 'translateX(-50%)' }}>{n}</span>
        ))}
        {[20, 40, 60].map(o => (
          <span key={o} style={{ position: 'absolute', left: `${norm(S9 + o) * 100}%`, transform: 'translateX(-50%)', color: '#c8843a' }}>+{o}</span>
        ))}
      </div>

      {/* AGC */}
      {!cond && <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
        <div className="ctrl-row">
          <span className="ctrl-label">AGC</span>
          <label className="toggle">
            <input type="checkbox" checked={agc} disabled={!live}
                   onChange={e => { setAgcOn(e.target.checked); setAgc(e.target.checked, gain) }} />
            <span className="toggle-track" />
          </label>
        </div>
        <div className="ctrl-row" style={{ opacity: agc ? 0.4 : 1 }}>
          <span className="ctrl-label">Manual gain</span>
          <input type="range" min={0} max={120} value={gain} disabled={!live || agc} style={{ flex: 1, margin: '0 8px' }}
                 onChange={e => { const g = +e.target.value; setGain(g); setAgc(false, g) }} />
          <span className="ctrl-value">{gain}</span>
        </div>
      </div>}
    </RackModule>
  )
}
