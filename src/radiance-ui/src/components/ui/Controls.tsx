import { type ReactNode, type CSSProperties } from 'react'

// Shared controls. Every slider, button group and switch in the app comes from here, so a label, a
// value readout and a touch target always look and behave the same way.
//
//   <Slider label="Volume" value={v} min={0} max={1} step={0.01} format={pct} onChange={setV} defaultValue={0.8} />
//   <Segmented label="AGC" value={mode} options={[['off', 'Off'], ['slow', 'Slow']]} onChange={setMode} />
//   <Toggle label="Keep screen on" checked={on} onChange={setOn} />
//   <ToggleSlider label="Noise reduction" checked={on} onToggle={setOn} value={lvl} min={0} max={1} onChange={setLvl} />
//   <ControlRow label="Notch">…anything…</ControlRow>

type Opt<T extends string | number> = [value: T, label: string] | { value: T; label: string; title?: string; disabled?: boolean }
const norm = <T extends string | number>(o: Opt<T>) => Array.isArray(o) ? { value: o[0], label: o[1], title: undefined as string | undefined, disabled: false } : { title: undefined, disabled: false, ...o }

interface RowProps { label?: string; hint?: string; children: ReactNode; stacked?: boolean; disabled?: boolean; style?: CSSProperties; className?: string }

/** One labeled line. The label column has a fixed width so controls line up down a panel. */
export function ControlRow({ label, hint, children, stacked, disabled, style, className }: RowProps) {
  return (
    <div className={`ctl-row${stacked ? ' ctl-row--stacked' : ''}${disabled ? ' is-disabled' : ''}${className ? ' ' + className : ''}`} style={style}>
      {label !== undefined && <span className="ctl-label" title={hint}>{label}</span>}
      {children}
    </div>
  )
}

interface SliderProps {
  label?: string; hint?: string
  /** Accessible name when there is no visible label (a slider placed inside another row). */
  ariaLabel?: string
  value: number; min: number; max: number; step?: number
  onChange: (v: number) => void
  /** How the value is shown on the right. */
  format?: (v: number) => string
  disabled?: boolean
  /** Double-click the slider or its label to return to this. */
  defaultValue?: number
  /** Label and value on one line above the track (for narrow places). */
  stacked?: boolean
  /** Leave out the value readout. */
  noValue?: boolean
  style?: CSSProperties
}

export function Slider({ label, ariaLabel, hint, value, min, max, step = 1, onChange, format, disabled, defaultValue, stacked, noValue, style }: SliderProps) {
  const pct = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) * 100 : 0
  const reset = defaultValue === undefined ? undefined : () => { if (!disabled) onChange(defaultValue) }
  const shown = format ? format(value) : String(value)
  const range = (
    <input type="range" className="ctl-range" min={min} max={max} step={step} value={value} disabled={disabled}
           aria-label={label ?? ariaLabel} style={{ '--p': `${pct}%` } as CSSProperties}
           title={defaultValue === undefined ? undefined : 'Double-click to reset'}
           onChange={e => onChange(parseFloat(e.target.value))} onDoubleClick={reset} />
  )
  if (stacked) {
    return (
      <ControlRow stacked disabled={disabled} style={style}>
        <span className="ctl-head">
          {label !== undefined && <span className="ctl-label" title={hint} onDoubleClick={reset}>{label}</span>}
          {!noValue && <span className="ctl-value">{shown}</span>}
        </span>
        {range}
      </ControlRow>
    )
  }
  return (
    <ControlRow label={label} hint={hint} disabled={disabled} style={style}>
      {range}
      {!noValue && <span className="ctl-value">{shown}</span>}
    </ControlRow>
  )
}

interface SegProps<T extends string | number> {
  label?: string; hint?: string
  value: T | null
  options: Opt<T>[]
  onChange: (v: T) => void
  disabled?: boolean
  style?: CSSProperties
}

/** A row of buttons where exactly one is on. */
export function Segmented<T extends string | number>({ label, hint, value, options, onChange, disabled, style }: SegProps<T>) {
  const group = (
    <div className="ctl-seg" role="radiogroup" aria-label={label}>
      {options.map(o => {
        const n = norm(o)
        const on = n.value === value
        return (
          <button key={String(n.value)} role="radio" aria-checked={on} className={`ctl-seg-btn${on ? ' on' : ''}`}
                  title={n.title} disabled={disabled || n.disabled} onClick={() => onChange(n.value)}>{n.label}</button>
        )
      })}
    </div>
  )
  return label === undefined ? group : <ControlRow label={label} hint={hint} disabled={disabled} style={style}>{group}</ControlRow>
}

interface ToggleProps {
  label?: string; hint?: string
  checked: boolean
  onChange: (on: boolean) => void
  disabled?: boolean
  style?: CSSProperties
}

/** The switch on its own, for use inside other rows. */
export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
            className={`ctl-switch${checked ? ' on' : ''}`} onClick={() => onChange(!checked)}><span /></button>
  )
}

/** A labeled on/off switch. */
export function Toggle({ label, hint, checked, onChange, disabled, style }: ToggleProps) {
  return (
    <ControlRow label={label} hint={hint} disabled={disabled} style={style}>
      <span className="ctl-spacer" />
      <Switch checked={checked} onChange={onChange} disabled={disabled} label={label} />
    </ControlRow>
  )
}

interface ToggleSliderProps extends Omit<SliderProps, 'disabled' | 'stacked' | 'noValue'> {
  checked: boolean
  onToggle: (on: boolean) => void
  /** Disable the whole control, switch included (e.g. nothing connected). */
  disabled?: boolean
}

/** A switch with a strength slider that is available only while it is on. */
export function ToggleSlider({ label, hint, checked, onToggle, disabled, value, min, max, step = 1, onChange, format, defaultValue, style }: ToggleSliderProps) {
  const pct = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) * 100 : 0
  return (
    <ControlRow label={label} hint={hint} disabled={disabled} style={style}>
      <Switch checked={checked} onChange={onToggle} disabled={disabled} label={label} />
      <input type="range" className="ctl-range" min={min} max={max} step={step} value={value} disabled={disabled || !checked}
             aria-label={`${label ?? ''} level`} style={{ '--p': `${pct}%` } as CSSProperties}
             onChange={e => onChange(parseFloat(e.target.value))}
             onDoubleClick={defaultValue === undefined ? undefined : () => onChange(defaultValue)} />
      <span className={`ctl-value${checked ? '' : ' dim'}`}>{format ? format(value) : ''}</span>
    </ControlRow>
  )
}
