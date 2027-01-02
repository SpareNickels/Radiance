import { useEffect, useRef } from 'react'
import { useReceiverStore, selectTuned } from '../../store/receiverStore'
import { useTextStore, modesEngine, type TextMode } from '../../backends/modes/modesEngine'
import type { DemodMode } from '../../types/radio'
import { chipBtn, label8, hint } from './modeStyles'
import { tuneTo } from '../../lib/radio'
import CallsignText from '../CallsignText'
import { fs } from '../../lib/fs'
import { useAudioArriving } from '../../hooks/useAudioArriving'


interface Preset { label: string; mhz: number }
interface ModeDef {
  id: TextMode
  title: string
  demod: DemodMode
  lo: number; hi: number
  zoom: number
  blurb: string
  presets: Preset[]
}

// Dial frequencies for the usual calling areas. CW is tuned to the CW mode; the two digital
// modes use USB (the decoder finds the signal inside the audio passband).
const MODES: ModeDef[] = [
  {
    id: 'CW', title: 'CW', demod: 'CW', lo: 300, hi: 800, zoom: 11,
    blurb: 'Morse. Tune so the tone is clearly audible; the decoder follows the pitch and speed itself.',
    presets: [{ label: '80', mhz: 3.560 }, { label: '40', mhz: 7.030 }, { label: '30', mhz: 10.116 }, { label: '20', mhz: 14.060 },
              { label: '17', mhz: 18.086 }, { label: '15', mhz: 21.060 }, { label: '10', mhz: 28.060 }],
  },
  {
    id: 'RTTY', title: 'RTTY', demod: 'USB', lo: 300, hi: 3000, zoom: 11,
    blurb: '45.45 baud, 170 Hz shift. If the text is garbage, press Reverse (mark and space swapped).',
    presets: [{ label: '80', mhz: 3.583 }, { label: '40', mhz: 7.043 }, { label: '20', mhz: 14.083 }, { label: '15', mhz: 21.083 }, { label: '10', mhz: 28.083 }],
  },
  {
    id: 'PSK31', title: 'PSK31', demod: 'USB', lo: 300, hi: 3000, zoom: 11,
    blurb: 'BPSK31 keyboard chat. The strongest carrier in the passband is decoded; tune on a signal with a clear trace.',
    presets: [{ label: '80', mhz: 3.580 }, { label: '40', mhz: 7.070 }, { label: '30', mhz: 10.142 }, { label: '20', mhz: 14.070 },
              { label: '17', mhz: 18.100 }, { label: '15', mhz: 21.070 }, { label: '10', mhz: 28.120 }],
  },
]

export function TextModesBody() {
  const demod       = useReceiverStore(selectTuned)
  const live        = !!demod
  const arriving    = useAudioArriving()
  const setView     = useReceiverStore(s => s.web.setView)

  const enabled = useTextStore(s => s.enabled)
  const mode    = useTextStore(s => s.mode)
  const text    = useTextStore(s => s.text)
  const info    = useTextStore(s => s.info)
  const locked  = useTextStore(s => s.locked)
  const reverse = useTextStore(s => s.reverse)
  const setEnabled = useTextStore(s => s.setEnabled)
  const setReverse = useTextStore(s => s.setReverse)
  const clear      = useTextStore(s => s.clear)

  const def = MODES.find(m => m.id === mode)!
  const hz = demod?.frequencyHz ?? 0

  // Retuning invalidates whatever the decoders had locked onto.
  const prev = useRef<number | null>(null)
  useEffect(() => {
    if (prev.current !== null && prev.current !== hz) modesEngine.noteRetune()
    prev.current = hz
  }, [hz])

  // Keep the newest text in view — scroll the box itself, never the page.
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight }, [text])

  function go(p: Preset) {
    if (!live) return
    const dial = Math.round(p.mhz * 1e6)
    void tuneTo({ hz: dial, mode: def.demod, lowHz: def.lo, highHz: def.hi })
    setView(def.zoom, dial + 1000)
    if (!enabled) setEnabled(true)
  }

  const near = def.presets.find(p => Math.abs(hz - p.mhz * 1e6) < 3_000)

  return (
    <>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <button style={{ ...chipBtn(enabled), padding: '6px 10px', flex: '0 0 auto' }} onClick={() => setEnabled(!enabled)}
                title="Decode the receiver audio">
          {enabled ? '■ Decoding' : '▶ Decode'}
        </button>
      </div>

      <div style={hint}>{def.blurb}</div>

      <div style={label8}>Calling frequencies (MHz band)</div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${def.presets.length}, 1fr)`, gap: 3, marginBottom: 8 }}>
        {def.presets.map(p => (
          <button key={p.label} style={chipBtn(near?.label === p.label, !live)} disabled={!live}
                  title={`${p.mhz.toFixed(3)} MHz ${def.demod}`} onClick={() => go(p)}>{p.label}</button>
        ))}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 1, color: locked && enabled && arriving ? '#5fd38a' : 'var(--text-secondary)' }}>
          {!enabled ? 'DECODER OFF' : !live ? 'NO RECEIVER' : !arriving ? 'WAITING FOR AUDIO' : info || 'LISTENING'}
        </span>
        <span style={{ display: 'flex', gap: 4 }}>
          {mode === 'RTTY' && <button style={{ ...chipBtn(reverse), padding: '0 6px' }} onClick={() => setReverse(!reverse)}>Reverse</button>}
          <button style={{ ...chipBtn(false), padding: '0 6px' }} onClick={clear}>Clear</button>
        </span>
      </div>

      <div ref={box} className="selectable" style={{
        height: 160, overflowY: 'auto', background: '#070a0c', border: '1px solid var(--border)', padding: '4px 6px',
        fontFamily: 'var(--font-mono)', fontSize: fs(11), lineHeight: 1.45, color: 'var(--text-primary)',
        whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      }}>
        {text ? <CallsignText text={text} /> : <span style={{ color: 'var(--text-dim)', fontSize: fs(9) }}>
          {!enabled ? 'Press Decode, or pick a frequency, to start.'
            : arriving ? 'Listening… text appears here as it is decoded.'
            : 'No audio is reaching the decoder. Connect a receiver; with the radio on your computer, also press Listen in the Tuner.'}
        </span>}
      </div>
    </>
  )
}
