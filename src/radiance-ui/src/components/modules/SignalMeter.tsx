import { useEffect, useRef, useState } from 'react'
import { useWebDetails } from '../../backends/web/webDetails'
import { useReceiverStore, selectTuned, selectOnWeb } from '../../store/receiverStore'
import RackModule from '../rack/RackModule'
import { fs } from '../../lib/fs'
import { useModuleSize } from '../../lib/moduleSize'
import { useModuleSetting } from '../../store/settingsStore'
import { FX_ID, type AgcMode } from '../../lib/audioFxBinding'
import { useCapabilities } from '../../backends/capabilities'
import { Slider, Segmented, ToggleSlider, Toggle, ControlRow } from '../ui/Controls'

// S-meter (HF convention: S9 = -73 dBm, 6 dB per S-unit, then dB over S9) + AGC.

const FLOOR = -127            // S0-ish
const S9    = -73
const TOP   = -13             // S9 + 60
const SEGS  = 36
const REL_FLOOR = -100        // OpenWebRX: dB relative to full scale

function sLabel(dbm: number): string {
  if (dbm >= S9) return `S9+${Math.round(dbm - S9)}`
  return `S${Math.max(0, Math.round((dbm - FLOOR) / 6) )}`
}

export default function SignalMeter() {
  const live       = useReceiverStore(s => !!selectTuned(s))
  const remoteAgc  = useCapabilities().has('remoteAgc')
  const subscribe  = useReceiverStore(s => s.subscribeMetrics)
  // An OpenWebRX reports a level relative to its own full scale, not dBm, so S-units would be made up: show plain dB.
  const rel        = useWebDetails(s => s.details.zoomMax === 0)

  const [dbm, setDbm] = useState(FLOOR)
  const [snr, setSnr] = useState(0)
  const peak = useRef(FLOOR)
  const [peakDbm, setPeakDbm] = useState(FLOOR)

  // Listening options persist as settings; lib/audioFxBinding applies them to the receiver and the audio.
  const [agcMode, setAgcMode] = useModuleSetting<AgcMode>(FX_ID, 'agcMode', 'med')
  const [thresh, setThresh]   = useModuleSetting(FX_ID, 'agcThresh', -100)
  const [gain, setGain]       = useModuleSetting(FX_ID, 'agcGain', 50)
  const [nr, setNr] = useModuleSetting(FX_ID, 'nr', false)
  const [nb, setNb] = useModuleSetting(FX_ID, 'nb', false)
  const [autoNotch, setAutoNotch] = useModuleSetting(FX_ID, 'autoNotch', false)
  const [nrLevel, setNrLevel] = useModuleSetting(FX_ID, 'nrLevel', 0.6)
  const [nbLevel, setNbLevel] = useModuleSetting(FX_ID, 'nbLevel', 0.5)
  const [notchHz, setNotchHz] = useModuleSetting<number | null>(FX_ID, 'notchHz', null)

  useEffect(() => subscribe(m => {
    // A radio on this computer reports every channel: show the one you are tuned to, never another device's.
    const st = useReceiverStore.getState(), t = selectTuned(st)
    if (!selectOnWeb(st) && m.demodId !== t?.id) return
    if (typeof m.signalDbm !== 'number') return
    setDbm(m.signalDbm); setSnr(m.snrDb)
    peak.current = Math.max(m.signalDbm, peak.current - 1.5)       // slow-falling peak hold
    setPeakDbm(peak.current)
  }), [subscribe])

  const lo = rel ? REL_FLOOR : FLOOR, hi = rel ? 0 : TOP
  const norm = (v: number) => Math.max(0, Math.min(1, (v - lo) / (hi - lo)))
  const lit  = live ? Math.round(norm(dbm) * SEGS) : 0
  const pk   = live ? Math.round(norm(peakDbm) * SEGS) : -1
  const s9seg = rel ? SEGS + 1 : Math.round(norm(S9) * SEGS)
  const reading = (v: number) => rel ? `${Math.round(v)} dB` : sLabel(v)

  const cond = useModuleSize('SignalMeter').size === 'condensed'

  return (
    <RackModule moduleId="SignalMeter" title="Signal" condensed meta={<span>{live ? reading(dbm) : '—'}</span>}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 6 }}>
        <div className="freq-readout" style={{ fontSize: fs(22), opacity: live ? 1 : 0.4 }}>
          {live ? reading(dbm) : '—'}
        </div>
        <div className="freq-sub">{live ? (rel ? `${dbm.toFixed(1)} dB, relative · SNR ${snr.toFixed(0)} dB` : `${dbm.toFixed(1)} dBm · SNR ${snr.toFixed(0)} dB`) : ''}</div>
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
        {rel ? [-100, -75, -50, -25, 0].map(v => (
          <span key={v} style={{ position: 'absolute', left: `${norm(v) * 100}%`, transform: v === 0 ? 'translateX(-100%)' : v === -100 ? 'none' : 'translateX(-50%)' }}>{v}</span>
        )) : [1, 3, 5, 7, 9].map(n => (
          <span key={n} style={{ position: 'absolute', left: `${norm(FLOOR + n * 6) * 100}%`, transform: 'translateX(-50%)' }}>{n}</span>
        ))}
        {!rel && [20, 40, 60].map(o => (
          <span key={o} style={{ position: 'absolute', left: `${norm(S9 + o) * 100}%`, transform: 'translateX(-50%)', color: '#c8843a' }}>+{o}</span>
        ))}
      </div>

      {!cond && <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
        {/* AGC is done by the receiver, so it also shapes what decoders hear. Not every receiver lets us set it. */}
        {remoteAgc && <><Segmented label="AGC" value={agcMode} disabled={!live} onChange={setAgcMode}
                   options={[['off', 'Off'], ['slow', 'Slow'], ['med', 'Med'], ['fast', 'Fast']] as [AgcMode, string][]} />
        {agcMode !== 'off' ? (
          <Slider label="Threshold" hint="Signals weaker than this are not turned up" value={thresh} min={-130} max={0} step={1}
                  defaultValue={-100} disabled={!live} format={v => `${v} dB`} onChange={setThresh} />
        ) : (
          <Slider label="Manual gain" value={gain} min={0} max={120} step={1} defaultValue={50} disabled={!live} onChange={setGain} />
        )}</>}

        {/* Clean-up of the audio you hear; decoders still get the untouched signal */}
        <div style={{ height: 6 }} />
        <ToggleSlider label="Noise reduction" checked={nr} onToggle={setNr} value={nrLevel} min={0} max={1} step={0.05}
                      defaultValue={0.6} format={v => `${Math.round(v * 100)}%`} onChange={setNrLevel} />
        <ToggleSlider label="Noise blanker" checked={nb} onToggle={setNb} value={nbLevel} min={0} max={1} step={0.05}
                      defaultValue={0.5} format={v => `${Math.round(v * 100)}%`} onChange={setNbLevel} />
        <Toggle label="Auto notch" hint="Removes steady tones and heterodynes on its own" checked={autoNotch} onChange={setAutoNotch} />
        <ControlRow label="Notch" hint="Set with the Notch button under the waterfall">
          <span className="ctl-value" style={{ flex: 1, textAlign: 'left' }}>{notchHz === null ? 'none' : `${(notchHz / 1e6).toFixed(4)} MHz`}</span>
          <button className="rack-tool-btn" disabled={notchHz === null} onClick={() => setNotchHz(null)}>Clear</button>
        </ControlRow>
      </div>}
    </RackModule>
  )
}
