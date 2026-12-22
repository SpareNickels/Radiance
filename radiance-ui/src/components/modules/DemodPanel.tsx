import { useAuth } from '../../lib/auth'
import { usePresence } from '../../lib/presence'
import { canChangeDemod, isDeviceDemod, isMyDemod } from '../../lib/demodOwner'
import { useState } from 'react'
import {
  useReceiverStore,
  selectDemods,
  selectMetrics,
  selectTuned,
} from '../../store/receiverStore'
import { type DemodMode, type DemodDescriptor, formatHz } from '../../types/radio'
import { useDemodAudio } from '../../hooks/useDemodAudio'
import RackModule from '../rack/RackModule'
import { fs } from '../../lib/fs'
import { Slider } from '../ui/Controls'

// ── Constants ─────────────────────────────────────────────────────────────────

const DEMOD_MODES: DemodMode[] = ['AM', 'FM', 'NFM', 'WFM', 'USB', 'LSB', 'CW', 'DSBSC']

// Default filter bounds per mode — sensible starting points
const MODE_FILTERS: Record<DemodMode, [number, number]> = {
  AM:    [-4_000,   4_000],
  FM:    [-5_000,   5_000],
  NFM:   [-8_000,   8_000],
  WFM:   [-100_000, 100_000],
  USB:   [0,        3_000],
  LSB:   [-3_000,   0],
  CW:    [-500,     500],
  DSBSC: [-4_000,   4_000],
}

// ── Single demod row ──────────────────────────────────────────────────────────

interface DemodRowProps {
  demod:        DemodDescriptor
  isActive:     boolean
  volume:       number
  muted:        boolean
  onSelect:     () => void
  onDestroy:    () => void
  onModeChange: (mode: DemodMode) => void
  onSquelch:    (db: number, enabled: boolean) => void
}

function DemodRow({ demod, isActive, volume, muted, onSelect, onDestroy, onModeChange, onSquelch }: DemodRowProps) {
  const metrics = useReceiverStore(selectMetrics(demod.id))
  const { playing, start, stop } = useDemodAudio(demod.id, volume, muted)
  const mayChange = canChangeDemod(demod)
  const people = usePresence(s => s.people)   // empty for anyone but an owner
  const listeners = people.filter(p => p.listening.includes(demod.id)).map(p => p.name)
  const maker = !demod.madeById ? demod.id : isDeviceDemod(demod) ? 'This device' : isMyDemod(demod) ? 'You, on another device' : demod.madeBy

  const snrWidth  = metrics ? Math.max(0, Math.min(100, (metrics.snrDb / 40) * 100)) : 0
  const sigColor  = !metrics     ? 'var(--text-dim)'  :
                    metrics.snrDb > 15 ? 'var(--accent)'  :
                    metrics.snrDb > 5  ? 'var(--warn)'    : '#f66'

  return (
    <div style={{
      borderRadius: 3, marginBottom: 6, overflow: 'hidden',
      border: `1px solid ${isActive ? 'var(--accent-dim)' : 'var(--border)'}`,
      background: isActive ? 'rgba(0,180,255,0.04)' : '#0a0d0f',
    }}>
      {/* Header row — click to select */}
      <div
        onClick={onSelect}
        style={{
          display: 'flex', alignItems: 'center', gap: 6,
          padding: '5px 8px', cursor: 'pointer',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <div className={`faceplate-led ${isActive ? '' : 'off'}`} style={{ flexShrink: 0 }} />

        {/* Frequency + mode */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontFamily: 'var(--font-mono)', fontSize: fs(12),
            color: isActive ? 'var(--accent)' : 'var(--text-primary)',
            letterSpacing: 0.5,
          }}>
            {formatHz(demod.frequencyHz)}
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)', letterSpacing: 1 }}>
            {maker}{listeners.length > 0 && ` · listening: ${listeners.join(', ')}`}
          </div>
        </div>

        {/* Mode selector */}
        <select
          value={demod.mode}
          disabled={!mayChange}
          onClick={e => e.stopPropagation()}
          onChange={e => onModeChange(e.target.value as DemodMode)}
          style={{
            background: '#0a0d0f', border: '1px solid var(--border)', borderRadius: 2,
            color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontSize: fs(9),
            padding: '2px 4px', outline: 'none',
          }}
        >
          {DEMOD_MODES.map(m => <option key={m} value={m}>{m}</option>)}
        </select>

        {/* Destroy */}
        {mayChange && <button
          onClick={e => { e.stopPropagation(); onDestroy() }}
          style={{
            background: 'transparent', border: '1px solid var(--border)',
            borderRadius: 2, cursor: 'pointer', padding: '2px 5px',
            fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--warn)',
          }}
        >
          ✕
        </button>}
      </div>

      {/* Signal meter */}
      <div style={{ padding: '4px 8px', borderBottom: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)', width: 24 }}>SNR</span>
          <div style={{
            flex: 1, height: 4, borderRadius: 2,
            background: 'var(--bg-deep)', overflow: 'hidden',
          }}>
            <div style={{
              width: `${snrWidth}%`, height: '100%',
              background: sigColor,
              transition: 'width 0.25s ease, background 0.25s ease',
            }} />
          </div>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: sigColor, width: 44, textAlign: 'right' }}>
            {metrics ? `${metrics.signalDbm.toFixed(0)} dBm` : '—'}
          </span>
          {metrics?.squelched && (
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--warn)', letterSpacing: 1 }}>SQ</span>
          )}
        </div>
      </div>

      {/* Audio controls + squelch */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px' }}>
        {/* Play / stop */}
        <button
          onClick={playing ? stop : start}
          style={{
            background: playing ? 'rgba(0,180,255,0.15)' : 'transparent',
            border: `1px solid ${playing ? 'var(--accent-dim)' : 'var(--border)'}`,
            borderRadius: 2, cursor: 'pointer', padding: '3px 8px',
            fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 1,
            color: playing ? 'var(--accent)' : 'var(--text-dim)',
            minWidth: 48,
          }}
        >
          {playing ? '■ Stop' : '▶ Play'}
        </button>

        {/* Squelch toggle + threshold */}
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={demod.squelchEnabled}
            disabled={!mayChange}
            onChange={e => onSquelch(demod.squelchDb, e.target.checked)}
            style={{ margin: 0 }}
          />
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)', letterSpacing: 1 }}>SQ</span>
        </label>
        <input
          type="number"
          value={demod.squelchDb}
          step={1}
          disabled={!mayChange || !demod.squelchEnabled}
          onChange={e => onSquelch(parseInt(e.target.value), demod.squelchEnabled)}
          style={{
            width: 46, background: 'transparent',
            border: '1px solid var(--border)', borderRadius: 2,
            color: demod.squelchEnabled ? 'var(--text-primary)' : 'var(--text-dim)',
            fontFamily: 'var(--font-mono)', fontSize: fs(9),
            textAlign: 'center', padding: '1px 2px', outline: 'none',
          }}
        />
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)' }}>dBm</span>
      </div>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

export default function DemodPanel() {
  const demods          = useReceiverStore(selectDemods)
  const tuned           = useReceiverStore(selectTuned)
  const canClearAll     = useAuth(s => !s.me?.user || s.me.user.role === 'owner')
  const createDemod     = useReceiverStore(s => s.createDemod)
  const updateDemod     = useReceiverStore(s => s.updateDemod)
  const destroyDemod    = useReceiverStore(s => s.destroyDemod)
  const destroyAllDemods= useReceiverStore(s => s.destroyAllDemods)
  const setSquelch      = useReceiverStore(s => s.setSquelch)
  const setActiveDemod  = useReceiverStore(s => s.setActiveDemod)
  const volume          = useReceiverStore(s => s.state.volume)
  const muted           = useReceiverStore(s => s.state.muted)
  const setVolume       = useReceiverStore(s => s.setVolume)
  const setMuted        = useReceiverStore(s => s.setMuted)

  const [newFreqMhz, setNewFreqMhz] = useState('')
  const [newMode,    setNewMode]    = useState<DemodMode>('WFM')

  async function handleCreate() {
    const hz = parseFloat(newFreqMhz) * 1e6
    if (!isFinite(hz)) return
    const [lo, hi] = MODE_FILTERS[newMode]
    const id = await createDemod(hz, newMode, lo, hi)
    if (id) setActiveDemod(id)
    setNewFreqMhz('')
  }

  async function handleModeChange(demod: DemodDescriptor, mode: DemodMode) {
    const [lo, hi] = MODE_FILTERS[mode]
    await updateDemod(demod.id, demod.frequencyHz, mode, lo, hi)
  }

  const btnStyle: React.CSSProperties = {
    background: 'linear-gradient(180deg, #1a2830 0%, #0e1820 100%)',
    borderTop: '1px solid #2a3a47', borderLeft: '1px solid #2a3a47',
    borderRight: '1px solid #0a1418', borderBottom: '1px solid #0a1418',
    borderRadius: 3, cursor: 'pointer',
    fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 1,
    padding: '3px 8px', color: 'var(--text-secondary)',
  }

  return (
    <RackModule
      moduleId="DemodPanel"
      title="Multi-Demodulator"
      titleStyle="brushedaluminum"
      meta={
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-dim)' }}>
          {demods.length} active
        </span>
      }
    >
      {/* Global audio controls */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        marginBottom: 10, paddingBottom: 8,
        borderBottom: '1px solid var(--border)',
      }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), letterSpacing: 2, textTransform: 'uppercase', color: 'var(--text-dim)' }}>
          Audio
        </span>

        {/* Mute toggle */}
        <button
          onClick={() => setMuted(!muted)}
          style={{
            ...btnStyle,
            color: muted ? 'var(--warn)' : 'var(--text-secondary)',
            border: muted ? '1px solid var(--warn-dim)' : undefined,
          }}
        >
          {muted ? '🔇 Muted' : '🔊 Live'}
        </button>

        {/* Volume slider */}
        <Slider ariaLabel="Volume" value={volume} min={0} max={1} step={0.01} defaultValue={0.8} disabled={muted}
                format={v => `${Math.round(v * 100)}%`} style={{ flex: 1, minHeight: 0 }} onChange={setVolume} />
      </div>

      <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)', letterSpacing: 0.5, marginBottom: 6 }}>
        The lit channel is the one the Tuner, FT8 and the other modules change. Click a channel to select it.
      </div>

      {/* Active demod list */}
      {demods.length === 0 ? (
        <div style={{
          fontFamily: 'var(--font-mono)', fontSize: fs(10), color: 'var(--text-dim)',
          textAlign: 'center', padding: '16px 0', letterSpacing: 1,
        }}>
          No demodulators active.
          <br />
          <span style={{ fontSize: fs(9) }}>Click the waterfall, or use the Tuner, to create one.</span>
        </div>
      ) : (
        demods.map(d => (
          <DemodRow
            key={d.id}
            demod={d}
            isActive={d.id === tuned?.id}
            volume={volume}
            muted={muted}
            onSelect={() => setActiveDemod(d.id)}
            onDestroy={() => destroyDemod(d.id)}
            onModeChange={mode => handleModeChange(d, mode)}
            onSquelch={(db, enabled) => setSquelch(d.id, db, enabled)}
          />
        ))
      )}

      {/* Create new demod */}
      <div style={{
        marginTop: 8, paddingTop: 8,
        borderTop: demods.length > 0 ? '1px solid var(--border)' : 'none',
        display: 'flex', gap: 4, alignItems: 'center',
      }}>
        <input
          type="number" step={0.001} placeholder="MHz"
          value={newFreqMhz}
          onChange={e => setNewFreqMhz(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleCreate()}
          style={{
            flex: 1, background: '#0a0d0f', border: '1px solid var(--border)',
            borderRadius: 2, color: 'var(--text-primary)',
            fontFamily: 'var(--font-mono)', fontSize: fs(10),
            padding: '2px 4px', outline: 'none',
          }}
        />
        <select
          value={newMode}
          onChange={e => setNewMode(e.target.value as DemodMode)}
          style={{
            background: '#0a0d0f', border: '1px solid var(--border)', borderRadius: 2,
            color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontSize: fs(9),
            padding: '2px 4px', outline: 'none',
          }}
        >
          {DEMOD_MODES.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
        <button style={btnStyle} onClick={handleCreate}>+ Add</button>
      </div>

      {/* Destroy all */}
      {demods.length > 1 && canClearAll && (
        <button
          onClick={destroyAllDemods}
          style={{ ...btnStyle, width: '100%', marginTop: 6, color: 'var(--warn)', textAlign: 'center' }}
        >
          ✕ Clear All
        </button>
      )}
    </RackModule>
  )
}