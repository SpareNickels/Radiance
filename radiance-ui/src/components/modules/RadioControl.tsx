import { useState } from 'react'
import {
  useReceiverStore,
  selectHardware,
  selectRadio,
} from '../../store/receiverStore'
import { useAuth, canRetune } from '../../lib/auth'
import { useControls } from '../../lib/controls'
import RackModule from '../rack/RackModule'
import { fs } from '../../lib/fs'

// The radio on this computer: how wide a span it captures, its gain, and the options its hardware has.
// Connecting is done in the Radio module, tuning and listening in the Tuner, and channels in Demod.

interface LogEntry { ts: string; text: string; color: string }

const inputStyle: React.CSSProperties = {
  background: '#0a0d0f', border: '1px solid var(--border)', borderRadius: 2,
  color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontSize: fs(10),
  padding: '2px 4px', outline: 'none', flex: 1,
}
const btnStyle: React.CSSProperties = {
  background: 'linear-gradient(180deg, #1a2830 0%, #0e1820 100%)',
  borderTop: '1px solid #2a3a47', borderLeft: '1px solid #2a3a47',
  borderRight: '1px solid #0a1418', borderBottom: '1px solid #0a1418',
  borderRadius: 3, cursor: 'pointer',
  fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 1,
  padding: '3px 8px', color: 'var(--text-secondary)',
}
const sectionLabel: React.CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: fs(8), letterSpacing: 2,
  textTransform: 'uppercase', color: 'var(--text-dim)',
  marginBottom: 4, marginTop: 6,
}
const note: React.CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-dim)', marginBottom: 6, lineHeight: 1.5 }

export default function RadioControl() {
  const hardware        = useReceiverStore(selectHardware)
  const radio           = useReceiverStore(selectRadio)
  const isOwner         = useAuth(a => a.me === null || a.me.user === null || a.me.user.role === 'owner')
  const controlState    = useControls(s => s.state)
  const mayRetune       = canRetune()
  const maySet          = isOwner && mayRetune

  const setSampleRate     = useReceiverStore(s => s.setSampleRate)
  const setGainStage      = useReceiverStore(s => s.setGainStage)
  const setAgc            = useReceiverStore(s => s.setAgc)
  const setOption         = useReceiverStore(s => s.setOption)

  const [busy, setBusy]           = useState(false)
  const [error, setError]         = useState('')
  const [log, setLog]             = useState<LogEntry[]>([])

  function addLog(text: string, color = 'var(--text-secondary)') {
    const ts = new Date().toLocaleTimeString('en', { hour12: false, fractionalSecondDigits: 2 })
    setLog(l => [...l.slice(-199), { ts, text, color }])
  }

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(true); setError('')
    addLog(`→ ${label}`, 'var(--text-dim)')
    try {
      await fn()
      addLog(`✓ ${label}`, 'var(--accent)')
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      setError(msg)
      addLog(`✗ ${label}: ${msg}`, '#f66')
    } finally {
      setBusy(false)
    }
  }

  return (
    <RackModule
      moduleId="RadioControl"
      title="Local Radio Controls"
      titleStyle="brushedaluminum"
      meta={<div className={`faceplate-led ${radio ? '' : 'off'}`} title={radio ? 'Radio connected' : 'No radio connected'} />}
    >
      {!radio && (
        <div style={note}>No radio is connected. Choose and connect one in the Radio module.</div>
      )}

      {radio && (
        <>
          <div style={{ ...sectionLabel, marginTop: 0 }}>{radio.capabilities.model}</div>
          {radio.capabilities.note && <div style={note}>{radio.capabilities.note}</div>}
          {!isOwner && <div style={note}>The owner controls this radio's gain and antenna.</div>}

          {/* The radio sees one slice of spectrum at a time. This is where that slice sits and how wide it is;
              what you listen to inside it is chosen in the Tuner. */}
          <div style={sectionLabel}>Span</div>
          <div className="ctrl-row" style={{ marginBottom: 4 }}>
            <span className="ctrl-label" title="How much spectrum the radio captures at once">Width</span>
            <select style={inputStyle} disabled={busy || !mayRetune} value={hardware.sampleRateHz}
                    onChange={e => void run(`Width → ${(+e.target.value / 1e6).toFixed(2)} MHz`, () => setSampleRate(+e.target.value))}>
              {radio.capabilities.sampleRates.map(r => <option key={r} value={r}>{(r / 1e6).toFixed(2)} MHz</option>)}
            </select>
          </div>
          <div style={note}>
            Capturing {(hardware.spanLowHz / 1e6).toFixed(3)} ↔ {(hardware.spanHighHz / 1e6).toFixed(3)} MHz.
            The span follows you: drag the waterfall past its edge, scroll out, or type a frequency in the Tuner.
          </div>
          {!mayRetune && <div style={note}>
            {controlState?.held
              ? 'Someone else is at the controls. You can listen anywhere in view; the Radio module shows who has them.'
              : 'Your account can listen anywhere in the current span, but not move it.'}
          </div>}
          {error && <div style={{ ...note, color: '#f66' }}>{error}</div>}

          <div style={sectionLabel}>Gain</div>
          {radio.capabilities.hasAgc && (
            <div className="ctrl-row" style={{ marginBottom: 4 }}>
              <span className="ctrl-label">AGC</span>
              <input type="checkbox" checked={radio.agc} disabled={busy || !maySet} style={{ margin: '0 4px' }}
                     onChange={e => void run(`AGC ${e.target.checked ? 'on' : 'off'}`, () => setAgc(e.target.checked))} />
            </div>
          )}
          {radio.capabilities.gains.map(g => (
            <div key={g.id} className="ctrl-row" style={{ marginBottom: 4 }} title={g.help ?? undefined}>
              <span className="ctrl-label">{g.label}</span>
              <input type="range" min={g.min} max={g.max} step={g.step} disabled={!maySet}
                     value={radio.gains[g.id] ?? g.default} style={{ flex: 1 }}
                     onChange={e => void run(`${g.label} ${e.target.value}`, () => setGainStage(g.id, +e.target.value))} />
              <span className="ctrl-value" style={{ minWidth: 44, textAlign: 'right' }}>
                {radio.gains[g.id] ?? g.default}{g.unit === 'dB' ? ' dB' : ''}
              </span>
            </div>
          ))}
          {radio.capabilities.gains.some(g => g.attenuation) && (
            <div style={note}>For these, a higher number means less gain. Raise them if strong stations overload the radio.</div>
          )}

          {radio.capabilities.options.length > 0 && <div style={sectionLabel}>Options</div>}
          {radio.capabilities.options.map(o => (
            <div key={o.id} className="ctrl-row" style={{ marginBottom: 4 }} title={o.help ?? undefined}>
              <span className="ctrl-label">{o.label}</span>
              {o.kind === 'Toggle' ? (
                <input type="checkbox" checked={(radio.options[o.id] ?? o.default) === 'on'} disabled={busy || !maySet} style={{ margin: '0 4px' }}
                       onChange={e => void run(`${o.label} ${e.target.checked ? 'on' : 'off'}`, () => setOption(o.id, e.target.checked ? 'on' : 'off'))} />
              ) : (
                <select style={inputStyle} disabled={busy || !maySet} value={radio.options[o.id] ?? o.default}
                        onChange={e => void run(`${o.label} → ${e.target.value}`, () => setOption(o.id, e.target.value))}>
                  {(o.choices ?? []).map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              )}
            </div>
          ))}
        </>
      )}

      {/* What this module has asked the radio to do, for when something doesn't behave. Closed unless you want it. */}
      <details style={{ marginTop: 10 }}>
        <summary style={{ ...sectionLabel, cursor: 'pointer', margin: 0 }}>Activity log</summary>
        <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '4px 0 2px' }}>
          <button style={btnStyle} onClick={() => setLog([])}>Clear</button>
        </div>
        <div style={{
          maxHeight: 160, overflowY: 'auto', borderRadius: 2, padding: '4px 6px',
          background: '#060809', border: '1px solid var(--border)',
          fontFamily: 'var(--font-mono)', fontSize: fs(9), lineHeight: 1.6, color: 'var(--text-secondary)',
        }}>
          {log.length === 0 && <div style={{ color: 'var(--text-dim)' }}>Nothing yet.</div>}
          {log.map((e, i) => <div key={i} style={{ color: e.color }}>[{e.ts}] {e.text}</div>)}
        </div>
      </details>
    </RackModule>
  )
}
