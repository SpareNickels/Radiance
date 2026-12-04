import { useEffect, useRef, useState } from 'react'
import { useReceiverStore, selectDemods } from '../../store/receiverStore'
import { useDemodAudio } from '../../hooks/useDemodAudio'
import {
  PASSBANDS, PRESET_GROUPS, WIDTH_RANGE, bandAt, edgesForWidth, parseFrequency,
  type Preset, type PresetMode,
} from '../../lib/bands'
import RackModule from '../rack/RackModule'
import { sharedStepHz, setSharedStep, stepOnGrid } from '../../lib/sharedStep'
import type { DemodMode } from '../../types/radio'

const KIWI_ID = 'kiwi'
const MODES: PresetMode[] = ['AM', 'USB', 'LSB', 'CW', 'NFM']
const STEPS = [
  { label: '100',  hz: 100 },
  { label: '1k',   hz: 1_000 },
  { label: '5k',   hz: 5_000 },
  { label: '9k',   hz: 9_000 },
  { label: '10k',  hz: 10_000 },
]

const label8: React.CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: 8, letterSpacing: 2,
  textTransform: 'uppercase', color: 'var(--text-dim)', marginBottom: 4,
}
const chip = (on: boolean): React.CSSProperties => ({
  flex: 1, textAlign: 'center', padding: '5px 0', borderRadius: 2, cursor: 'pointer', userSelect: 'none',
  fontFamily: 'var(--font-mono)', fontSize: 9,
  background: on ? 'linear-gradient(180deg, #1a2e38 0%, #0e1e28 100%)' : 'transparent',
  border: on ? '1px solid var(--border-bright)' : '1px solid transparent',
  color: on ? 'var(--accent)' : 'var(--text-dim)',
})
const bigBtn: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px 0',
  background: 'linear-gradient(180deg, #1a2830 0%, #0e1820 100%)',
  borderTop: '1px solid #2a3a47', borderLeft: '1px solid #2a3a47',
  borderRight: '1px solid #0a1418', borderBottom: '1px solid #0a1418', borderRadius: 3,
  boxShadow: '0 2px 4px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.04)',
  cursor: 'pointer', userSelect: 'none',
  fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: 1.5, color: 'var(--text-secondary)',
}
const presetBtn: React.CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: 9, padding: '4px 0', cursor: 'pointer',
  background: '#0a0d0f', border: '1px solid var(--border)', color: 'var(--text-secondary)',
}

function toPresetMode(m: DemodMode): PresetMode {
  return (m === 'AM' || m === 'USB' || m === 'LSB' || m === 'CW' || m === 'NFM') ? m : (m === 'FM' || m === 'WFM') ? 'NFM' : 'AM'
}

export default function KiwiTuner() {
  const demod      = useReceiverStore(selectDemods).find(d => d.id === KIWI_ID)
  const live       = useReceiverStore(s => s.backend === 'kiwi' && !!demod)
  const updateDemod = useReceiverStore(s => s.updateDemod)
  const setView    = useReceiverStore(s => s.kiwiSetView)
  const volume     = useReceiverStore(s => s.state.volume)
  const muted      = useReceiverStore(s => s.state.muted)
  const setVolume  = useReceiverStore(s => s.setVolume)
  const setMuted   = useReceiverStore(s => s.setMuted)
  const { playing, start, stop } = useDemodAudio(KIWI_ID, volume, muted)

  // The waterfall snaps clicks and its hover cursor to this same step.
  const [stepHz, setStepHzLocal] = useState(() => STEPS.some(s => s.hz === sharedStepHz) ? sharedStepHz : 5_000)
  const setStepHz = (hz: number) => { setStepHzLocal(hz); setSharedStep(hz) }
  useEffect(() => { setSharedStep(stepHz) }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (editing) inputRef.current?.select() }, [editing])

  const hz   = demod?.frequencyHz ?? 0
  const mode = demod ? toPresetMode(demod.mode) : 'AM'
  const width = demod ? Math.round(demod.filterHighHz - demod.filterLowHz) : 0
  const band  = live ? bandAt(hz / 1000) : undefined
  const [wMin, wMax] = WIDTH_RANGE[mode]

  function tune(newHz: number, newMode: PresetMode = mode, lo?: number, hi?: number) {
    if (!live) return
    const clamped = Math.max(1_000, Math.min(30_000_000, newHz))
    const [dl, dh] = PASSBANDS[newMode]
    void updateDemod(KIWI_ID, clamped, newMode as DemodMode, lo ?? dl, hi ?? dh)
  }

  // Same grid the waterfall snaps clicks to, so Up/Down and a click agree.
  function step(dir: 1 | -1) { tune(stepOnGrid(hz, dir, stepHz)) }

  function changeMode(m: PresetMode) {
    if (!live) return
    const [lo, hi] = PASSBANDS[m]
    void updateDemod(KIWI_ID, hz, m as DemodMode, lo, hi)
  }

  function changeWidth(w: number) {
    if (!live) return
    const [lo, hi] = edgesForWidth(mode, w)
    void updateDemod(KIWI_ID, hz, mode as DemodMode, lo, hi)
  }

  function usePreset(p: Preset) {
    if (!live) return
    setView(p.zoom, p.kHz * 1000)
    tune(p.kHz * 1000, p.mode)
  }

  function commitEdit() {
    const parsed = parseFrequency(text)
    setEditing(false)
    if (parsed) tune(parsed)
  }

  function onWheel(e: React.WheelEvent) {
    if (!live) return
    step(e.deltaY < 0 ? 1 : -1)
  }

  return (
    <RackModule
      moduleId="KiwiTuner"
      title="Tuner"
      meta={<div className={`faceplate-led ${live ? '' : 'off'}`} />}
    >
      {/* Frequency */}
      <div style={{ paddingBottom: 10, marginBottom: 10, borderBottom: '1px solid var(--border)' }} onWheel={onWheel}>
        {editing ? (
          <input
            ref={inputRef} value={text} autoFocus
            onChange={e => setText(e.target.value)}
            onBlur={commitEdit}
            onKeyDown={e => { if (e.key === 'Enter') commitEdit(); if (e.key === 'Escape') setEditing(false) }}
            placeholder="7.2  ·  7200k"
            style={{
              width: '100%', boxSizing: 'border-box', background: '#06090b', border: '1px solid var(--accent-dim)',
              color: 'var(--accent)', fontFamily: 'var(--font-mono)', fontSize: 24, padding: '2px 6px', outline: 'none',
            }}
          />
        ) : (
          <div className="freq-readout" title="Click to type a frequency · scroll to step"
               style={{ cursor: live ? 'text' : 'default', opacity: live ? 1 : 0.4 }}
               onClick={() => { if (live) { setText((hz / 1e6).toFixed(4)); setEditing(true) } }}>
            {live ? (hz / 1e6).toFixed(4) : '—.————'}
            <span className="freq-unit">MHz</span>
          </div>
        )}
        <div className="freq-sub" style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>{live ? `${mode} · ${width} Hz` : 'NOT CONNECTED'}</span>
          <span style={{ color: band ? 'var(--accent)' : 'var(--text-dim)' }}>
            {band ? `${band.name} ${band.kind === 'ham' ? 'amateur' : band.kind === 'time' ? 'time signal' : 'broadcast'}` : ''}
          </span>
        </div>
      </div>

      {/* Listen + volume */}
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 10 }}>
        <button style={{
          ...bigBtn, flex: '0 0 92px',
          color: playing ? 'var(--accent)' : 'var(--text-secondary)',
          borderColor: playing ? 'var(--accent-dim)' : undefined, opacity: live ? 1 : 0.4,
        }} disabled={!live} onClick={playing ? stop : start}>
          {playing ? '■ Stop' : '▶ Listen'}
        </button>
        <input type="range" min={0} max={1} step={0.01} value={volume} style={{ flex: 1 }}
               onChange={e => setVolume(+e.target.value)} />
        <button style={{ ...presetBtn, padding: '4px 6px', color: muted ? 'var(--warn)' : 'var(--text-dim)' }}
                onClick={() => setMuted(!muted)} title="Mute">{muted ? '🔇' : '🔊'}</button>
      </div>

      {/* Step */}
      <div style={{ marginBottom: 8 }}>
        <div style={label8}>Step</div>
        <div style={{ display: 'flex', gap: 2, padding: 2, borderRadius: 3, background: '#0a0d0f', border: '1px solid var(--border)' }}>
          {STEPS.map(s => (
            <button key={s.hz} style={chip(stepHz === s.hz)} onClick={() => setStepHz(s.hz)}>{s.label}</button>
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 6 }}>
          <button style={{ ...bigBtn, opacity: live ? 1 : 0.4 }} disabled={!live} onClick={() => step(-1)}>◀ Down</button>
          <button style={{ ...bigBtn, opacity: live ? 1 : 0.4 }} disabled={!live} onClick={() => step(1)}>Up ▶</button>
        </div>
      </div>

      {/* Mode + width */}
      <div style={{ marginBottom: 8 }}>
        <div style={label8}>Mode</div>
        <div style={{ display: 'flex', gap: 2, padding: 2, borderRadius: 3, background: '#0a0d0f', border: '1px solid var(--border)' }}>
          {MODES.map(m => (
            <button key={m} style={chip(live && mode === m)} onClick={() => changeMode(m)}>{m}</button>
          ))}
        </div>
        <div style={{ ...label8, marginTop: 8, display: 'flex', justifyContent: 'space-between' }}>
          <span>Bandwidth</span><span>{live ? `${width} Hz` : ''}</span>
        </div>
        <input type="range" disabled={!live} min={wMin} max={wMax} step={wMax > 5000 ? 100 : 50}
               value={Math.max(wMin, Math.min(wMax, width || wMin))} style={{ width: '100%' }}
               onChange={e => changeWidth(+e.target.value)} />
      </div>

      {/* Band presets */}
      {PRESET_GROUPS.map(g => (
        <div key={g.title} style={{ marginBottom: 6 }}>
          <div style={label8}>{g.title}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(38px, 1fr))', gap: 3 }}>
            {g.presets.map(p => (
              <button key={p.label} style={{ ...presetBtn, opacity: live ? 1 : 0.4 }} disabled={!live}
                      onClick={() => usePreset(p)} title={`${p.kHz} kHz ${p.mode}`}>{p.label}</button>
            ))}
          </div>
        </div>
      ))}
    </RackModule>
  )
}
