import { useRef, useState } from 'react'
import { useSettings, GLOBAL_DEFAULTS } from '../../store/settingsStore'

const SIZE_PRESETS: [string, number][] = [['S', 1], ['M', 1.15], ['L', 1.3], ['XL', 1.5]]
const BRIGHT_PRESETS: [string, number][] = [['Standard', 0], ['Bright', 0.35], ['Max', 0.7]]

function Slider({ label, value, min, max, step, fmt, onChange }: {
  label: string; value: number; min: number; max: number; step: number
  fmt: (v: number) => string; onChange: (v: number) => void
}) {
  return (
    <label className="st-row">
      <span className="st-label">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value}
             onChange={e => onChange(parseFloat(e.target.value))} />
      <span className="st-value">{fmt(value)}</span>
    </label>
  )
}

function Segmented({ options, value, onPick }: { options: [string, number][]; value: number; onPick: (v: number) => void }) {
  return (
    <div className="st-seg">
      {options.map(([l, v]) => (
        <button key={l} className={`rack-tool-btn ${Math.abs(v - value) < 0.02 ? 'active' : ''}`} onClick={() => onPick(v)}>{l}</button>
      ))}
    </div>
  )
}

/** App-wide appearance settings. Changes apply live and are saved to this browser as they are made. */
export default function SettingsPanel({ onClose }: { onClose: () => void }) {
  const g = useSettings(s => s.global)
  const setGlobal = useSettings(s => s.setGlobal)
  const resetGlobal = useSettings(s => s.resetGlobal)
  const exportJson = useSettings(s => s.exportJson)
  const importJson = useSettings(s => s.importJson)
  const [msg, setMsg] = useState('')
  const file = useRef<HTMLInputElement>(null)

  const doExport = () => {
    const url = URL.createObjectURL(new Blob([exportJson()], { type: 'application/json' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'radiance-settings.json' })
    a.click(); URL.revokeObjectURL(url)
  }
  const doImport = async (f?: File) => {
    if (!f) return
    const err = importJson(await f.text())
    setMsg(err ?? 'Settings imported')
  }
  const changed = (Object.keys(GLOBAL_DEFAULTS) as (keyof typeof GLOBAL_DEFAULTS)[]).some(k => g[k] !== GLOBAL_DEFAULTS[k])

  return (
    <div className="settings-backdrop" onClick={onClose}>
      <div className="settings-panel" role="dialog" aria-label="Settings" onClick={e => e.stopPropagation()}>
        <div className="st-head">
          <span>Settings</span>
          <button className="rack-tool-btn" onClick={onClose}>Close</button>
        </div>

        <div className="st-section">Text</div>
        <div className="st-row"><span className="st-label">Size</span>
          <Segmented options={SIZE_PRESETS} value={g.textScale} onPick={v => setGlobal('textScale', v)} /></div>
        <Slider label="Fine size" value={g.textScale} min={0.9} max={1.7} step={0.05}
                fmt={v => `${Math.round(v * 100)}%`} onChange={v => setGlobal('textScale', v)} />
        <Slider label="Smallest text" value={g.minTextPx} min={8} max={16} step={1}
                fmt={v => `${v}px`} onChange={v => setGlobal('minTextPx', v)} />
        <div className="st-row"><span className="st-label">Brightness</span>
          <Segmented options={BRIGHT_PRESETS} value={g.textBrightness} onPick={v => setGlobal('textBrightness', v)} /></div>
        <Slider label="Fine brightness" value={g.textBrightness} min={0} max={1} step={0.05}
                fmt={v => `${Math.round(v * 100)}%`} onChange={v => setGlobal('textBrightness', v)} />

        <div className="st-sample">
          <div style={{ color: 'var(--text-primary)' }}>Primary text — 14.200.00 MHz USB</div>
          <div style={{ color: 'var(--text-secondary)' }}>Secondary text — receiver details</div>
          <div style={{ color: 'var(--text-dim)', fontSize: 'max(var(--fs-floor), calc(9px * var(--ts)))', letterSpacing: 1.5, textTransform: 'uppercase' }}>Dim label — smallest text</div>
        </div>

        <div className="st-section">Screen</div>
        <div className="st-row"><span className="st-label">Keep screen on</span>
          <button className={`rack-tool-btn ${g.keepAwake ? 'active' : ''}`}
                  onClick={() => setGlobal('keepAwake', !g.keepAwake)}>{g.keepAwake ? 'On' : 'Off'}</button></div>

        <div className="st-section">Storage</div>
        <div className="st-row" style={{ gap: 6 }}>
          <button className="rack-tool-btn" onClick={doExport}>Export…</button>
          <button className="rack-tool-btn" onClick={() => file.current?.click()}>Import…</button>
          <button className="rack-tool-btn" disabled={!changed} onClick={resetGlobal}>Reset appearance</button>
          <input ref={file} type="file" accept="application/json,.json" hidden
                 onChange={e => { void doImport(e.target.files?.[0]); e.target.value = '' }} />
        </div>
        <div className="st-note">Saved in this browser. Module options will appear here as modules gain them.{msg && <> · {msg}</>}</div>
      </div>
    </div>
  )
}
