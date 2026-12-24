import { useRef } from 'react'
import { useReceiverStore, selectTuned } from '../../store/receiverStore'
import { BANDS } from '../../lib/bands'
import { fs } from '../../lib/fs'

// Thin 0–30 MHz overview: band allocations, the demod, and the window you are looking at.
// Click or drag to move the window anywhere in the band.

const MAX_HZ = 30_000_000
const KIND_COLOR = { ham: '#2f8f6f', bcast: '#8a6a2a', time: '#a04a8a' } as const

export default function BandStrip() {
  const hw        = useReceiverStore(s => s.state.hardware)
  const demod     = useReceiverStore(selectTuned)
  const setCenter = useReceiverStore(s => s.setHwCenter)
  const ref       = useRef<HTMLDivElement>(null)

  const pct = (hz: number) => `${(hz / MAX_HZ) * 100}%`

  function jump(clientX: number) {
    const r = ref.current!.getBoundingClientRect()
    void setCenter(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * MAX_HZ)
  }

  function onDown(e: React.MouseEvent) {
    jump(e.clientX)
    const move = (ev: MouseEvent) => jump(ev.clientX)
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  return (
    <div ref={ref} onMouseDown={onDown} title="Click or drag to move the view across 0–30 MHz"
         style={{ position: 'relative', height: 22, margin: '0 0 4px', background: '#04080a', cursor: 'pointer',
                  border: '1px solid var(--border)', overflow: 'hidden', userSelect: 'none', flexShrink: 0 }}>
      {BANDS.map(b => (
        <div key={b.name} title={b.name} style={{
          position: 'absolute', top: 10, bottom: 0, left: pct(b.lo * 1000),
          width: `max(2px, ${((b.hi - b.lo) * 1000 / MAX_HZ) * 100}%)`, background: KIND_COLOR[b.kind], opacity: 0.8,
        }} />
      ))}
      {[0, 5, 10, 15, 20, 25, 30].map(m => (
        <span key={m} style={{
          position: 'absolute', top: 0, left: pct(m * 1e6), transform: m === 30 ? 'translateX(-100%)' : m === 0 ? 'none' : 'translateX(-50%)',
          fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)', padding: '0 2px', pointerEvents: 'none',
        }}>{m}</span>
      ))}
      {/* the window you are looking at */}
      <div style={{
        position: 'absolute', top: 0, bottom: 0, left: pct(hw.spanLowHz),
        width: `max(3px, ${(hw.sampleRateHz / MAX_HZ) * 100}%)`,
        background: 'rgba(0,212,255,0.18)', border: '1px solid var(--accent)', boxSizing: 'border-box', pointerEvents: 'none',
      }} />
      {/* the tuned frequency */}
      {demod && <div style={{
        position: 'absolute', top: 0, bottom: 0, left: pct(demod.frequencyHz), width: 1,
        background: '#ffd34d', pointerEvents: 'none',
      }} />}
    </div>
  )
}
