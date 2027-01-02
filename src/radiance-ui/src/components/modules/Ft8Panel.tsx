import { useEffect, useRef, useState } from 'react'
import { useReceiverStore, selectTuned, selectOnWeb } from '../../store/receiverStore'
import { useFt8Store, ft8Engine } from '../../backends/ft8/ft8Engine'
import { PROTOCOLS, type Ft8Mode } from '../../backends/ft8/snr'
import { tuneTo } from '../../lib/radio'
import { useOutOfReach, OUT_OF_REACH } from '../../hooks/useOutOfReach'
import CallsignText from '../CallsignText'
import { fs } from '../../lib/fs'


// Standard FT8 dial frequencies (USB), MHz.
const FT8_BANDS: { label: string; mhz: number }[] = [
  { label: '160', mhz: 1.840 },
  { label: '80',  mhz: 3.573 },
  { label: '40',  mhz: 7.074 },
  { label: '30',  mhz: 10.136 },
  { label: '20',  mhz: 14.074 },
  { label: '17',  mhz: 18.100 },
  { label: '15',  mhz: 21.074 },
  { label: '12',  mhz: 24.915 },
  { label: '10',  mhz: 28.074 },
]
// Standard FT4 dial frequencies (USB), MHz. There is no common one on 160 m.
const FT4_BANDS: { label: string; mhz: number }[] = [
  { label: '80',  mhz: 3.575 },
  { label: '40',  mhz: 7.0475 },
  { label: '30',  mhz: 10.140 },
  { label: '20',  mhz: 14.080 },
  { label: '17',  mhz: 18.104 },
  { label: '15',  mhz: 21.140 },
  { label: '12',  mhz: 24.919 },
  { label: '10',  mhz: 28.180 },
]
const FT8_LOW = 100, FT8_HIGH = 3100     // wider than voice SSB: FT8 / FT4 tones span ~200–3000 Hz
const FT8_ZOOM = 11                      // ≈14.6 kHz window around the sub-band

const label8: React.CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: fs(8), letterSpacing: 2,
  textTransform: 'uppercase', color: 'var(--text-dim)', marginBottom: 4,
}
const chipBtn = (on: boolean, off = false): React.CSSProperties => ({
  fontFamily: 'var(--font-mono)', fontSize: fs(9), padding: '4px 0', cursor: off ? 'default' : 'pointer',
  background: on ? 'linear-gradient(180deg, #1a2e38 0%, #0e1e28 100%)' : '#0a0d0f',
  border: on ? '1px solid var(--accent-dim)' : '1px solid var(--border)',
  color: on ? 'var(--accent)' : 'var(--text-secondary)', opacity: off ? 0.4 : 1,
})

const pad = (n: number) => String(n).padStart(2, '0')
const utc = (ms: number) => { const d = new Date(ms); return `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}` }

/** How far through the current slot we are. A CSS animation started at the right point of the slot, so the panel
 *  does not re-render to move it, and the browser pauses it whenever it cannot be seen. */
function SlotBar({ slotMs }: { slotMs: number }) {
  const [offsetMs] = useState(() => Date.now() % slotMs)
  return <div className="slot-bar" style={{ background: 'var(--accent-dim)', animationDuration: `${slotMs}ms`, animationDelay: `-${offsetMs}ms` }} />
}

export function Ft8Body({ mode: proto = 'ft8' }: { mode?: Ft8Mode }) {
  const NAME = proto === 'ft4' ? 'FT4' : 'FT8'
  const BANDS = proto === 'ft4' ? FT4_BANDS : FT8_BANDS
  const slotMs = PROTOCOLS[proto].slotSec * 1000
  const demod       = useReceiverStore(selectTuned)
  // A freshly connected local radio has no channel yet; clicking a band creates one, so a radio being there is enough.
  const hasRadio    = useReceiverStore(s => !selectOnWeb(s) && !!s.radio)
  const live        = !!demod
  const canTune     = live || hasRadio
  const outOfReach  = useOutOfReach()
  const setView    = useReceiverStore(s => s.web.setView)

  const enabled = useFt8Store(s => s.enabled)
  const phase   = useFt8Store(s => s.phase)
  const allDecodes = useFt8Store(s => s.decodes)
  const decodes = allDecodes.filter(d => d.mode === proto)
  const lastN   = useFt8Store(s => s.lastCount)
  const lastMs  = useFt8Store(s => s.lastMs)
  const note    = useFt8Store(s => s.note)
  const error   = useFt8Store(s => s.error)
  const setEnabled = useFt8Store(s => s.setEnabled)
  const clear      = useFt8Store(s => s.clear)

  // Tell the engine the dial, and skip the slot if the receiver is retuned mid-slot.
  const hz = demod?.frequencyHz ?? 0
  const mode = demod?.mode
  const prev = useRef<{ hz: number; mode?: string } | null>(null)
  useEffect(() => {
    ft8Engine.setDial(hz)
    if (prev.current && (prev.current.hz !== hz || prev.current.mode !== mode)) ft8Engine.noteRetune()
    prev.current = { hz, mode }
  }, [hz, mode])

  const nearFt8 = BANDS.find(b => Math.abs(hz - b.mhz * 1e6) < 4_000)
  const wrongMode = live && enabled && mode !== 'USB'

  function goBand(mhz: number) {
    if (!canTune) return
    const dial = Math.round(mhz * 1e6)
    void tuneTo({ hz: dial, mode: 'USB', lowHz: FT8_LOW, highHz: FT8_HIGH })
    setView(FT8_ZOOM, dial + 1500)
    if (!enabled) setEnabled(true)
  }

  const phaseText =
    !enabled ? 'DECODER OFF' :
    !live ? 'NO RECEIVER' :
    phase === 'decoding' ? 'DECODING…' :
    phase === 'waiting' ? 'WAITING FOR AUDIO' : 'LISTENING'

  // The slot bar moves only while audio is reaching the decoder, so it cannot look busy when it is not.
  const receiving = enabled && live && (phase === 'listening' || phase === 'decoding')

  let lastSlot = -1
  return (
    <>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <button style={{ ...chipBtn(enabled), padding: '6px 10px', flex: '0 0 auto' }}
                onClick={() => setEnabled(!enabled)}
                title={`Decode ${NAME} from the receiver audio (uses a little CPU in a background worker)`}>
          {enabled ? '■ Decoding' : '▶ Decode'}
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-secondary)', letterSpacing: 1 }}>
            {phaseText}
            {receiving && lastMs > 0 ?<span style={{ color: 'var(--text-dim)' }}> · last slot {lastN} · {Math.round(lastMs)} ms</span> : null}
          </div>
          <div style={{ height: 3, background: '#0a0d0f', marginTop: 4, border: '1px solid var(--border)' }}>
            {receiving && <SlotBar key={slotMs} slotMs={slotMs} />}
          </div>
        </div>
      </div>

      <div style={label8}>Band (USB, standard {NAME} frequency)</div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${BANDS.length}, 1fr)`, gap: 3, marginBottom: 8 }}>
        {BANDS.map(b => (
          <button key={b.label} style={chipBtn(nearFt8?.label === b.label, !canTune || outOfReach(b.mhz * 1e6))} disabled={!canTune}
                  title={outOfReach(b.mhz * 1e6) ? OUT_OF_REACH : `${b.mhz.toFixed(3)} MHz USB`} onClick={() => goBand(b.mhz)}>{b.label}</button>
        ))}
      </div>

      {wrongMode && (
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--warn)', marginBottom: 6 }}>
          {NAME} is a USB mode — pick a band above or set the mode to USB.
        </div>
      )}
      {enabled && live && !nearFt8 && !wrongMode && (
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-dim)', marginBottom: 6 }}>
          Not on a standard {NAME} frequency — decodes will be rare.
        </div>
      )}
      {error && <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--danger)', marginBottom: 6 }}>{error}</div>}
      {note && !error && <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-dim)', marginBottom: 6 }}>{note}</div>}

      <div style={{ ...label8, display: 'flex', justifyContent: 'space-between' }}>
        <span>UTC · SNR · DT · Hz · Message</span>
        <button style={{ ...chipBtn(false), padding: '0 6px' }} onClick={clear}>Clear</button>
      </div>
      <div className="selectable" style={{
        height: 240, overflowY: 'auto', background: '#070a0c', border: '1px solid var(--border)',
        fontFamily: 'var(--font-mono)', fontSize: fs(10), lineHeight: 1.5,
      }}>
        {decodes.length === 0 && (
          <div style={{ padding: 8, color: 'var(--text-dim)', fontSize: fs(9) }}>
            {enabled && !receiving
              ? 'No audio is reaching the decoder. Connect a receiver; with the radio on your computer, also press Listen in the Tuner.'
              : enabled
              ? (proto === 'ft4'
                  ? 'Waiting for the end of the next 7.5 s slot. A busy band gives 5–20 decodes per slot.'
                  : 'Waiting for the end of the next 15 s slot (:00 :15 :30 :45). A busy band gives 10–30 decodes per slot.')
              : 'Press Decode, or pick a band, to start.'}
          </div>
        )}
        {decodes.map(d => {
          const newSlot = d.slotStartMs !== lastSlot
          lastSlot = d.slotStartMs
          return (
            <div key={d.id} title={`${(d.freqHz / 1e6).toFixed(4)} MHz${d.gappy ? ' · audio had dropouts' : ''}${d.grid ? ` · ${d.grid}` : ''}`}
                 style={{
                   display: 'flex', gap: 8, padding: '0 6px', whiteSpace: 'nowrap',
                   borderTop: newSlot ? '1px solid #16222b' : undefined,
                   color: d.cq ? '#5fd38a' : 'var(--text-primary)', opacity: d.gappy ? 0.6 : 1,
                 }}>
              <span style={{ color: 'var(--text-dim)' }}>{utc(d.slotStartMs)}</span>
              <span style={{ width: 22, textAlign: 'right' }}>{d.snr ?? '—'}</span>
              <span style={{ width: 26, textAlign: 'right', color: 'var(--text-secondary)' }}>{d.dt.toFixed(1)}</span>
              <span style={{ width: 32, textAlign: 'right', color: 'var(--text-secondary)' }}>{d.df}</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}><CallsignText text={d.text} /></span>
            </div>
          )
        })}
      </div>
    </>
  )
}
