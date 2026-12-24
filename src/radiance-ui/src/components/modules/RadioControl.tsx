import { useState } from 'react'
import {
  useReceiverStore,
  selectHardware,
  selectRadio,
} from '../../store/receiverStore'
import { useAuth, canRetune } from '../../lib/auth'
import { useControls } from '../../lib/controls'
import RackModule from '../rack/RackModule'
import ServerSettingsButton from '../rack/ServerSettingsButton'
import { ControlRow, Segmented, Slider, Toggle } from '../ui/Controls'
import { fs } from '../../lib/fs'

// The radio on this computer: how wide a span it captures, its gain, and the options its hardware has.
// Connecting is done in the Radio module, tuning and listening in the Tuner, and channels in Demod.

interface LogEntry { ts: string; text: string; color: string }

const sectionLabel: React.CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: fs(8), letterSpacing: 2,
  textTransform: 'uppercase', color: 'var(--text-dim)',
  marginBottom: 4, marginTop: 6,
}
/** Sample rates in MHz, without trailing zeros where they are whole: 2, 4, 10, or 0.25, 2.40. */
const width = (hz: number) => (hz / 1e6).toFixed(hz % 1e6 ? 2 : 0)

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
          <div style={{ ...sectionLabel, marginTop: 0 }}>{radio.profile?.name ?? radio.capabilities.model}</div>
          {radio.capabilities.note && <div style={note}>{radio.capabilities.note}</div>}
          {!isOwner && <div style={note}>The owner controls this radio's gain and antenna.</div>}

          {/* The radio sees one slice of spectrum at a time. This is where that slice sits and how wide it is;
              what you listen to inside it is chosen in the Tuner. */}
          <div style={sectionLabel}>Span</div>
          <Segmented label="Width, MHz" hint="How much spectrum the radio captures at once" disabled={busy || !mayRetune}
                     value={hardware.sampleRateHz} options={radio.capabilities.sampleRates.map(r => [r, width(r)] as [number, string])}
                     onChange={r => void run(`Width → ${width(r)} MHz`, () => setSampleRate(r))} />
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
          {radio.warning && <div className="radio-warning" role="status">{radio.warning}</div>}
          {radio.capabilities.hasAgc && (
            <Toggle label="AGC" hint="Let the radio set its own gain" checked={radio.agc} disabled={busy || !maySet}
                    onChange={on => void run(`AGC ${on ? 'on' : 'off'}`, () => setAgc(on))} />
          )}
          {radio.capabilities.gains.map(g => (
            <Slider key={g.id} label={g.label} hint={g.help ?? undefined} min={g.min} max={g.max} step={g.step} disabled={!maySet}
                    value={radio.gains[g.id] ?? g.default} defaultValue={g.default}
                    format={v => g.unit === 'dB' ? `${v} dB` : String(v)}
                    onChange={v => void run(`${g.label} ${v}`, () => setGainStage(g.id, v))} />
          ))}
          {radio.capabilities.gains.some(g => g.attenuation) && (
            <div style={note}>For these, a higher number means less gain. Raise them if strong stations overload the radio.</div>
          )}

          {radio.capabilities.options.length > 0 && <div style={sectionLabel}>Options</div>}
          {radio.capabilities.options.map(o => {
            const setup = (value: string) => radio.profile?.choices.find(c => c.option === o.id && c.choice === value)
            const current = radio.options[o.id] ?? o.default
            // Bias-T and the like stay off while something marked "never power it" is selected.
            const forbidden = !!o.caution && !!radio.profile?.choices.some(c => c.noPower && radio.options[c.option] === c.choice)
            const set = (value: string) => void run(`${o.label} → ${value}`, () => setOption(o.id, value))

            if (o.kind === 'Toggle') {
              return <Toggle key={o.id} label={o.label} checked={current === 'on'} disabled={busy || !maySet || forbidden}
                             hint={forbidden ? 'Off: what is selected is set to never be powered' : o.help ?? undefined}
                             onChange={on => set(on ? 'on' : 'off')} />
            }
            // "Antenna A, B, C" under a row already called Antenna reads better as A, B, C.
            const choices = (o.choices ?? []).filter(c => c === current || !setup(c)?.hidden).map(c => {
              const plain = c.startsWith(`${o.label} `) ? c.slice(o.label.length + 1) : c
              const mine = setup(c)?.label
              return [c, mine ? `${mine} (${plain})` : plain] as [string, string]
            })
            // Short names sit side by side; longer ones need a list.
            return choices.reduce((n, [, name]) => n + name.length, 0) <= 22
              ? <Segmented key={o.id} label={o.label} hint={o.help ?? undefined} disabled={busy || !maySet} value={current} options={choices} onChange={set} />
              : (
                <ControlRow key={o.id} label={o.label} hint={o.help ?? undefined} disabled={busy || !maySet}>
                  <select className="ctl-select" aria-label={o.label} disabled={busy || !maySet} value={current} onChange={e => set(e.target.value)}>
                    {choices.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                  </select>
                </ControlRow>
              )
          })}
          {isOwner && <div style={note}>Its name, antenna labels and location are set in the server settings, on the computer that runs Radiance.</div>}
          <ServerSettingsButton tab="radio" label="Set up this radio" />
        </>
      )}

      {/* What this module has asked the radio to do, for when something doesn't behave. Closed unless you want it. */}
      <details style={{ marginTop: 10 }}>
        <summary style={{ ...sectionLabel, cursor: 'pointer', margin: 0 }}>Activity log</summary>
        <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '4px 0 2px' }}>
          <button className="rack-tool-btn" onClick={() => setLog([])}>Clear</button>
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
