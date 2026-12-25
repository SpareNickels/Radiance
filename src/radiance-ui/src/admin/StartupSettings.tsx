import { useState } from 'react'
import { Segmented, Slider, Toggle, ControlRow } from '../components/ui/Controls'
import type { ChoiceProfile, RadioCapabilities, RadioStartup } from '../types/radio'

// The same controls as Local Radio Controls and the Tuner, filled in ahead of time: how the radio should be when it starts.

const MODES: [NonNullable<RadioStartup['mode']>, string][] = [['AM', 'AM'], ['USB', 'USB'], ['LSB', 'LSB'], ['CW', 'CW'], ['NFM', 'NFM'], ['WFM', 'WFM']]
const width = (hz: number) => (hz / 1e6).toFixed(hz % 1e6 ? 2 : 0)

/** A first filling-in: the FM broadcast band, and the radio's own defaults. */
function first(caps: RadioCapabilities): RadioStartup {
  return {
    frequencyHz: 100_000_000, mode: 'WFM',
    sampleRateHz: caps.sampleRates.includes(2_000_000) ? 2_000_000 : caps.sampleRates[0],
    agc: caps.hasAgc ? true : null,
    gains: Object.fromEntries(caps.gains.map(g => [g.id, g.default])),
    options: Object.fromEntries(caps.options.map(o => [o.id, o.default])),
  }
}

export default function StartupSettings({ caps, choices, value, onChange }: {
  caps: RadioCapabilities
  /** The owner's labels for the connectors. */
  choices: ChoiceProfile[]
  value: RadioStartup | null
  onChange: (next: RadioStartup | null) => void
}) {
  const [typed, setTyped] = useState(() => value?.frequencyHz ? String(value.frequencyHz / 1e6) : '')
  const set = (change: Partial<RadioStartup>) => { if (value) onChange({ ...value, ...change }) }
  const toggle = (on: boolean) => {
    const next = on ? first(caps) : null
    setTyped(next?.frequencyHz ? String(next.frequencyHz / 1e6) : '')
    onChange(next)
  }

  return (
    <div className="adm-startup">
      <div className="st-section">When the radio starts</div>
      <Toggle label="Start with these settings" checked={!!value} onChange={toggle} />
      <div className="st-note">{value
        ? 'Used each time the radio is started, in place of where it was left.'
        : 'Off: it starts where the last listener left it, or with its own defaults after a restart.'}</div>

      {value && (
        <>
          <div className="st-section">Tuner</div>
          <label className="st-row"><span className="st-label">Frequency, MHz</span>
            <input className="st-input" inputMode="decimal" value={typed}
                   onChange={e => { setTyped(e.target.value); const n = parseFloat(e.target.value); set({ frequencyHz: n > 0 ? Math.round(n * 1e6) : null }) }} />
          </label>
          <Segmented label="Mode" value={value.mode} options={MODES} onChange={mode => set({ mode })} />

          <div className="st-section">Radio controls</div>
          <Segmented label="Width, MHz" value={value.sampleRateHz} options={caps.sampleRates.map(r => [r, width(r)] as [number, string])}
                     onChange={sampleRateHz => set({ sampleRateHz })} />
          {caps.hasAgc && <Toggle label="AGC" checked={!!value.agc} onChange={agc => set({ agc })} />}
          {caps.gains.map(g => (
            <Slider key={g.id} label={g.label} hint={g.help ?? undefined} min={g.min} max={g.max} step={g.step} defaultValue={g.default}
                    value={value.gains?.[g.id] ?? g.default} format={v => g.unit === 'dB' ? `${v} dB` : String(v)}
                    onChange={v => set({ gains: { ...value.gains, [g.id]: v } })} />
          ))}
          {caps.options.map(o => {
            const now = value.options?.[o.id] ?? o.default
            const pick = (v: string) => set({ options: { ...value.options, [o.id]: v } })
            if (!o.choices?.length) return <Toggle key={o.id} label={o.label} hint={o.help ?? undefined} checked={now === 'on'} onChange={on => pick(on ? 'on' : 'off')} />
            return (
              <ControlRow key={o.id} label={o.label} hint={o.help ?? undefined}>
                <select className="ctl-select" aria-label={o.label} value={now} onChange={e => pick(e.target.value)}>
                  {o.choices.filter(c => c === now || !choices.find(x => x.option === o.id && x.choice === c)?.hidden).map(c => {
                    const mine = choices.find(x => x.option === o.id && x.choice === c)?.label
                    return <option key={c} value={c}>{mine ? `${mine} (${c})` : c}</option>
                  })}
                </select>
              </ControlRow>
            )
          })}
        </>
      )}
    </div>
  )
}
