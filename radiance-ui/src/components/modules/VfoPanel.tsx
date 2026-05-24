import { useState, type KeyboardEvent } from 'react'
import { useReceiverStore, selectHardware, selectView } from '../../store/receiverStore'
import { spanLowHz, spanHighHz } from '../../types/radio'
import RackModule from '../rack/RackModule'

// ── Step sizes ─────────────────────────────────────────────────────────────────

const STEPS = [
  { label: '1k',   hz: 1_000 },
  { label: '5k',   hz: 5_000 },
  { label: '25k',  hz: 25_000 },
  { label: '100k', hz: 100_000 },
  { label: '1M',   hz: 1_000_000 },
]

const SPANS = [
  { label: '1M',  hz: 1_000_000 },
  { label: '2M',  hz: 2_000_000 },
  { label: '5M',  hz: 5_000_000 },
  { label: '10M', hz: 10_000_000 },
]

// ── Shared step state ─────────────────────────────────────────────────────────
// Exported so SpectrumWaterfall can read it without going through the store
// (it's UI state shared between two components, not radio state).

export let sharedStepHz = 25_000
const stepListeners = new Set<(hz: number) => void>()

export function subscribeStep(fn: (hz: number) => void): () => void {
  stepListeners.add(fn)
  return () => { stepListeners.delete(fn) }
}

function setSharedStep(hz: number) {
  sharedStepHz = hz
  stepListeners.forEach(fn => fn(hz))
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function freqDisplay(hz: number) {
  if (hz >= 1e9) return (hz / 1e9).toFixed(6).replace(/\.?0+$/, '')
  if (hz >= 1e6) return (hz / 1e6).toFixed(6).replace(/\.?0+$/, '')
  if (hz >= 1e3) return (hz / 1e3).toFixed(3).replace(/\.?0+$/, '')
  return hz.toFixed(0)
}

function freqUnit(hz: number) {
  if (hz >= 1e9) return 'GHz'
  if (hz >= 1e6) return 'MHz'
  if (hz >= 1e3) return 'kHz'
  return 'Hz'
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function VfoPanel() {
  const hardware       = useReceiverStore(selectHardware)
  const view           = useReceiverStore(selectView)
  const setHwCenter    = useReceiverStore(s => s.setHwCenter)
  const setSampleRate  = useReceiverStore(s => s.setSampleRate)
  const setViewCenter  = useReceiverStore(s => s.setViewCenter)

  const [stepHz,   setStepHz]   = useState(25_000)
  const [goToMhz,  setGoToMhz]  = useState('')
  const [stepping, setStepping] = useState(false)

  // The frequency the user is currently "looking at" in the view.
  // This is purely client-side — no server call needed unless it leaves the span.
  const viewHz = view.viewCenterHz

  // ── Step buttons ──────────────────────────────────────────────────────────
  // Stepping moves viewCenterHz within the span.
  // If a step would go outside the span, retune the hardware LO instead.

  async function step(dir: 1 | -1) {
    if (stepping) return
    setStepping(true)
    try {
      const target = viewHz + dir * stepHz
      if (target >= spanLowHz(hardware) && target <= spanHighHz(hardware)) {
        setViewCenter(target)
      } else {
        // Target is outside the current span — move the hardware LO
        await setHwCenter(target)
        setViewCenter(target)
      }
    } finally {
      setStepping(false)
    }
  }

  // ── Set Center ────────────────────────────────────────────────────────────
  // Retunes the hardware LO to wherever the view cursor is currently sitting.
  // Useful for centering the span on a signal you've found by scrolling.

  async function setCenter() {
    await setHwCenter(viewHz)
    setViewCenter(viewHz)
  }

  // ── Go To ─────────────────────────────────────────────────────────────────
  // If the target is within the current span, just move the view cursor.
  // If outside, retune the hardware LO.

  async function goTo() {
    const hz = parseFloat(goToMhz) * 1e6
    if (!isFinite(hz)) return
    if (hz >= spanLowHz(hardware) && hz <= spanHighHz(hardware)) {
      setViewCenter(hz)
    } else {
      await setHwCenter(hz)
      setViewCenter(hz)
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') goTo()
  }

  function handleStepSelect(hz: number) {
    setStepHz(hz)
    setSharedStep(hz)
  }

  // ── Styles ────────────────────────────────────────────────────────────────

  const btnBase: React.CSSProperties = {
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
    padding: '10px 0',
    background: 'linear-gradient(180deg, #1a2830 0%, #0e1820 100%)',
    borderTop: '1px solid #2a3a47', borderLeft: '1px solid #2a3a47',
    borderRight: '1px solid #0a1418', borderBottom: '1px solid #0a1418',
    borderRadius: 3, cursor: 'pointer', userSelect: 'none',
    boxShadow: '0 2px 4px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.04)',
    transition: 'all 0.06s',
    fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: 1.5,
    textTransform: 'uppercase' as const, color: 'var(--text-secondary)',
    opacity: stepping ? 0.4 : 1,
  }

  // Is the view cursor actually sitting at the hardware center?
  const viewAtCenter = Math.abs(viewHz - hardware.hwCenterHz) < 1

  return (
    <RackModule
      moduleId="VfoPanel"
      title="VFO — A"
      meta={<div className="faceplate-led" title="PLL Lock" />}
    >
      {/* Frequency display */}
      <div style={{ paddingBottom: 10, marginBottom: 10, borderBottom: '1px solid var(--border)' }}>
        {/* Primary readout: view cursor position */}
        <div className="freq-readout">
          {freqDisplay(viewHz)}
          <span className="freq-unit">{freqUnit(viewHz)}</span>
        </div>
        {/* Secondary: hardware LO and span boundaries */}
        <div className="freq-sub">
          LO {(hardware.hwCenterHz / 1e6).toFixed(4)} MHz
          &nbsp;·&nbsp;
          {viewAtCenter
            ? <span style={{ color: 'var(--text-dim)' }}>centered</span>
            : <span style={{ color: 'var(--accent)' }}>
                {viewHz > hardware.hwCenterHz ? '+' : ''}
                {((viewHz - hardware.hwCenterHz) / 1e3).toFixed(2)} kHz offset
              </span>
          }
        </div>
        {/* Span boundaries for orientation */}
        <div className="freq-sub" style={{ marginTop: 2 }}>
          {(spanLowHz(hardware) / 1e6).toFixed(3)}
          <span style={{ color: 'var(--text-dim)', padding: '0 4px' }}>↔</span>
          {(spanHighHz(hardware) / 1e6).toFixed(3)} MHz
        </div>
      </div>

      {/* Step selector */}
      <div style={{ marginBottom: 8 }}>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 8, letterSpacing: 2, textTransform: 'uppercase', color: 'var(--text-dim)', marginBottom: 4 }}>
          Tune Step
        </div>
        <div style={{ display: 'flex', gap: 2, padding: 2, borderRadius: 3, background: '#0a0d0f', border: '1px solid var(--border)' }}>
          {STEPS.map(s => (
            <button key={s.hz} onClick={() => handleStepSelect(s.hz)} style={{
              flex: 1, textAlign: 'center', padding: '5px 0',
              borderRadius: 2, fontFamily: 'var(--font-mono)', fontSize: 9,
              cursor: 'pointer', userSelect: 'none', transition: 'all 0.1s',
              background: stepHz === s.hz ? 'linear-gradient(180deg, #1a2e38 0%, #0e1e28 100%)' : 'transparent',
              border: stepHz === s.hz ? '1px solid var(--border-bright)' : '1px solid transparent',
              color: stepHz === s.hz ? 'var(--accent)' : 'var(--text-dim)',
              boxShadow: stepHz === s.hz ? 'inset 0 1px 0 rgba(255,255,255,0.04), inset 0 -1px 0 rgba(0,0,0,0.4)' : 'none',
            }}>
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Step buttons */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginBottom: 6 }}>
        <button style={btnBase} onClick={() => step(-1)} disabled={stepping}>
          <span style={{ pointerEvents: 'none', color: 'var(--accent)', fontSize: 14, lineHeight: 1 }}>◀</span>
          <span style={{ pointerEvents: 'none' }}>Step</span>
        </button>
        <button style={btnBase} onClick={() => step(1)} disabled={stepping}>
          <span style={{ pointerEvents: 'none' }}>Step</span>
          <span style={{ pointerEvents: 'none', color: 'var(--accent)', fontSize: 14, lineHeight: 1 }}>▶</span>
        </button>
      </div>

      {/* Set Center — retunes hardware LO to current view position */}
      <button onClick={setCenter} style={{
        ...btnBase, width: '100%', marginBottom: 10, padding: '5px 0',
        background: '#0d1418', border: '1px solid var(--border)',
        color: viewAtCenter ? 'var(--text-dim)' : 'var(--accent)',
        fontSize: 9, letterSpacing: 2,
        opacity: viewAtCenter ? 0.4 : 1,
        cursor: viewAtCenter ? 'default' : 'pointer',
      }}>
        {viewAtCenter ? 'Centered' : '⊕ Set Hardware Center'}
      </button>

      {/* Span selector */}
      <div style={{ marginBottom: 10 }}>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 8, letterSpacing: 2, textTransform: 'uppercase', color: 'var(--text-dim)', marginBottom: 4 }}>
          Span
        </div>
        <div style={{ display: 'flex', gap: 3 }}>
          {SPANS.map(sp => {
            const active = Math.abs(hardware.sampleRateHz - sp.hz) < 1
            return (
              <button key={sp.hz} onClick={() => setSampleRate(sp.hz)} style={{
                flex: 1, textAlign: 'center', padding: '5px 0',
                borderRadius: 2, fontFamily: 'var(--font-mono)', fontSize: 10,
                cursor: 'pointer', userSelect: 'none', transition: 'all 0.1s',
                background: active ? 'var(--accent-glow)' : '#0a0d0f',
                border: `1px solid ${active ? 'var(--accent-dim)' : 'var(--border)'}`,
                color: active ? 'var(--accent)' : 'var(--text-dim)',
              }}>
                {sp.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Go to */}
      <div className="vfd-bezel">
        <div className="vfd-screen vfd-blue">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px' }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 8, letterSpacing: 2, textTransform: 'uppercase', color: 'var(--vfd-dim)', whiteSpace: 'nowrap' }}>
              Go to
            </span>
            <input
              type="number" value={goToMhz} step={0.001} placeholder="MHz"
              onChange={e => setGoToMhz(e.target.value)}
              onKeyDown={onKeyDown}
              style={{
                flex: 1, minWidth: 0, background: 'transparent', border: 'none',
                borderBottom: '1px solid currentColor', outline: 'none',
                fontFamily: 'var(--font-mono)', fontSize: 13, letterSpacing: 1,
                padding: '2px 4px', color: 'var(--vfd-primary)',
                MozAppearance: 'textfield',
              }}
            />
            <button onClick={goTo} style={{
              background: 'transparent', cursor: 'pointer', borderRadius: 2,
              border: '1px solid currentColor', padding: '3px 7px',
              fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: 1.5,
              textTransform: 'uppercase', color: 'var(--vfd-secondary)',
            }}>
              Go
            </button>
          </div>
        </div>
      </div>
    </RackModule>
  )
}