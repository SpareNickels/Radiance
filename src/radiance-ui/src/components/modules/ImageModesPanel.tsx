import { useEffect, useMemo, useRef, useState } from 'react'
import { Slider } from '../ui/Controls'
import { useReceiverStore, selectTuned } from '../../store/receiverStore'
import { useImageStore, modesEngine } from '../../backends/modes/modesEngine'
import type { DemodMode } from '../../types/radio'
import { chipBtn, label8, hint } from './modeStyles'
import { tuneTo } from '../../lib/radio'
import { fs } from '../../lib/fs'
import { useAudioArriving } from '../../hooks/useAudioArriving'
import { FAX_STATIONS, faxDialHz } from '../../content/radiofax'
import { useRadioLocation } from '../../lib/location'
import { distanceKm } from '../../lib/geo'


interface Preset { label: string; mhz: number; demod: DemodMode; title?: string }

// SSTV activity centers (dial frequency; LSB below 10 MHz by convention).
const SSTV_PRESETS: Preset[] = [
  { label: '80', mhz: 3.845, demod: 'LSB' }, { label: '40', mhz: 7.171, demod: 'LSB' },
  { label: '20', mhz: 14.230, demod: 'USB' }, { label: '15', mhz: 21.340, demod: 'USB' }, { label: '10', mhz: 28.680, demod: 'USB' },
]
const NEAREST_SHOWN = 3

export function ImageModesBody() {
  const demod       = useReceiverStore(selectTuned)
  const live        = !!demod
  const arriving    = useAudioArriving()
  const setView     = useReceiverStore(s => s.web.setView)

  const enabled   = useImageStore(s => s.enabled)
  const mode      = useImageStore(s => s.mode)
  const state     = useImageStore(s => s.state)
  const detail    = useImageStore(s => s.detail)
  const lines     = useImageStore(s => s.lines)
  const height    = useImageStore(s => s.height)
  const hasImage  = useImageStore(s => s.hasImage)
  const lpm       = useImageStore(s => s.lpm)
  const autoSync  = useImageStore(s => s.autoSync)
  const slantPpm  = useImageStore(s => s.slantPpm)
  const setEnabled = useImageStore(s => s.setEnabled)
  const setWefax   = useImageStore(s => s.setWefax)
  const wefaxStart = useImageStore(s => s.wefaxStart)
  const clear      = useImageStore(s => s.clear)

  const hz = demod?.frequencyHz ?? 0
  const presets = SSTV_PRESETS

  // Radiofax stations, nearest to the receiver first (listed in a fixed order until its position is known).
  const loc = useRadioLocation()
  const [allStations, setAllStations] = useState(false)
  const stations = useMemo(() => {
    const rows = FAX_STATIONS.map(s => ({ s, km: loc ? Math.round(distanceKm({ lat: loc.lat, lon: loc.lon }, { lat: s.lat, lon: s.lon })) : null }))
    return loc ? rows.sort((a, b) => a.km! - b.km!) : rows
  }, [loc])
  const shownStations = allStations ? stations : stations.slice(0, NEAREST_SHOWN)

  const prev = useRef<number | null>(null)
  useEffect(() => {
    if (prev.current !== null && prev.current !== hz) modesEngine.noteRetune()
    prev.current = hz
  }, [hz])

  // The picture lives in an off-screen canvas owned by the engine; show it here.
  const holder = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = holder.current
    if (!el) return
    const c = modesEngine.canvas
    c.style.width = '100%'; c.style.height = 'auto'; c.style.display = 'block'; c.style.imageRendering = 'auto'
    el.appendChild(c)
    return () => { if (c.parentNode === el) el.removeChild(c) }
  }, [])

  function goHz(dial: number, demodMode: DemodMode) {
    if (!live) return
    void tuneTo({ hz: dial, mode: demodMode, lowHz: 300, highHz: 2700 })
    setView(mode === 'SSTV' ? 11 : 12, dial + 1500)
    if (!enabled) setEnabled(true)
  }
  const go = (p: Preset) => goHz(Math.round(p.mhz * 1e6), p.demod)

  const near = presets.find(p => Math.abs(hz - p.mhz * 1e6) < 3_000)
  const status =
    !enabled ? 'DECODER OFF' : !live ? 'NO RECEIVER' : !arriving ? 'WAITING FOR AUDIO' :
    state === 'receiving' ? `RECEIVING${height ? ` · line ${lines}/${height}` : lines ? ` · line ${lines}` : ''}` :
    state === 'syncing' ? 'SYNCING' : 'WAITING FOR A SIGNAL'

  return (
    <>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <button style={{ ...chipBtn(enabled), padding: '6px 10px', flex: '0 0 auto' }} onClick={() => setEnabled(!enabled)}>
          {enabled ? '■ Decoding' : '▶ Decode'}
        </button>
      </div>

      <div style={hint}>
        {mode === 'SSTV'
          ? 'Martin M1/M2, Scottie S1/S2, Robot 36. Starts by itself when it hears the VIS header, so leave it running.'
          : 'Tune USB 1.9 kHz below the published carrier. Press Start when a transmission begins; it syncs on the phasing lines.'}
      </div>

      {mode === 'SSTV' ? (
        <>
          <div style={label8}>Activity centers</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 3, marginBottom: 8 }}>
            {presets.map(p => (
              <button key={p.label} style={chipBtn(near?.label === p.label, !live)} disabled={!live}
                      title={p.title ?? `${p.mhz.toFixed(3)} MHz ${p.demod}`} onClick={() => go(p)}>{p.label}</button>
            ))}
          </div>
        </>
      ) : (
        <>
          <div style={label8}>Stations · carrier kHz{loc ? ' · nearest first' : ''}</div>
          {shownStations.map(({ s, km }) => (
            <div key={s.id} style={{ marginBottom: 6 }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-secondary)', marginBottom: 2 }}>
                {s.name} <span style={{ color: 'var(--text-dim)' }}>{s.call}{km !== null ? ` · ${km.toLocaleString()} km` : ''}</span>
              </div>
              <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                {s.carriers.map(k => {
                  const dial = faxDialHz(k)
                  return (
                    <button key={k} style={{ ...chipBtn(Math.abs(hz - dial) < 3_000, !live), padding: '4px 8px' }} disabled={!live}
                            title={`${s.name}: ${k} kHz carrier, tune USB ${(dial / 1000).toFixed(1)} kHz`} onClick={() => goHz(dial, 'USB')}>{k}</button>
                  )
                })}
              </div>
            </div>
          ))}
          {stations.length > NEAREST_SHOWN && (
            <button style={{ ...chipBtn(false), padding: '2px 8px', marginBottom: 8 }} onClick={() => setAllStations(v => !v)}>
              {allStations ? 'Show nearest only' : `Show all ${stations.length} stations`}
            </button>
          )}
          {!loc && <div style={hint}>Stations sort by distance once the receiver's position is known.</div>}
        </>
      )}

      {mode === 'WEFAX' && (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
          <button style={{ ...chipBtn(false), padding: '4px 10px' }} disabled={!enabled} onClick={wefaxStart}>▶ Start picture</button>
          <label style={{ ...hint, marginBottom: 0 }}>
            <input type="checkbox" checked={autoSync} onChange={e => setWefax({ autoSync: e.target.checked })} /> wait for phasing
          </label>
          <select value={lpm} onChange={e => setWefax({ lpm: Number(e.target.value) })}
                  style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), background: '#0a0d0f', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}>
            <option value={120}>120 LPM</option><option value={90}>90 LPM</option><option value={60}>60 LPM</option>
          </select>
          <label style={{ ...hint, marginBottom: 0, display: 'flex', alignItems: 'center', gap: 4 }} title="Straighten a picture that leans to one side">
            slant <Slider ariaLabel="Slant" noValue min={-600} max={600} step={10} value={slantPpm} defaultValue={0} onChange={v => setWefax({ slantPpm: v })} style={{ width: 96, minHeight: 0 }} />
          </label>
          <button style={{ ...chipBtn(false), padding: '4px 6px' }} title="Move the picture left" onClick={() => modesEngine.wefax.nudge(-60)}>◀</button>
          <button style={{ ...chipBtn(false), padding: '4px 6px' }} title="Move the picture right" onClick={() => modesEngine.wefax.nudge(60)}>▶</button>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 1, color: state === 'receiving' && enabled && arriving ? '#5fd38a' : 'var(--text-secondary)' }}>
          {status}{detail && enabled && arriving ? <span style={{ color: 'var(--text-dim)' }}> · {detail}</span> : null}
        </span>
        <span style={{ display: 'flex', gap: 4 }}>
          <button style={{ ...chipBtn(false), padding: '0 6px' }} disabled={!hasImage}
                  onClick={() => modesEngine.savePng(`${mode.toLowerCase()}-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)}>Save PNG</button>
          <button style={{ ...chipBtn(false), padding: '0 6px' }} onClick={clear}>Clear</button>
        </span>
      </div>

      <div style={{ background: '#050708', border: '1px solid var(--border)', maxHeight: 420, overflowY: 'auto' }}>
        <div ref={holder} />
      </div>
    </>
  )
}
