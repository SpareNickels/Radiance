import { useSettings, GLOBAL_DEFAULTS, PLATES, BAR_COLORS, type PlateStyle, type BarColor } from '../../store/settingsStore'
import { useState } from 'react'
import BackupPanel from './BackupPanel'
import AboutPanel from './AboutPanel'
import { APP_VERSION } from '../../lib/appInfo'
import { Slider, Segmented, Toggle } from '../ui/Controls'

const SIZE_PRESETS: [string, number][] = [['S', 1], ['M', 1.15], ['L', 1.3], ['XL', 1.5]]
const PLATE_LABEL: Record<PlateStyle, string> = {
  flat: 'Flat', steel: 'Brushed steel', aluminum: 'Aluminum', gunmetal: 'Gunmetal', black: 'Black anodised',
}
const BAR_LABEL: Record<BarColor, string> = {
  original: 'Original', slate: 'Slate', graphite: 'Graphite', black: 'Black', navy: 'Navy', teal: 'Teal', steel: 'Steel',
}
const BRIGHT_PRESETS: [string, number][] = [['Standard', 0], ['Bright', 0.35], ['Max', 0.7]]

/** The preset whose value matches (within rounding), so a fine slider position that matches none shows none. */
const nearest = (opts: [string, number][], v: number) => opts.find(([, x]) => Math.abs(x - v) < 0.02)?.[1] ?? null
const asOpts = (opts: [string, number][]) => opts.map(([l, v]) => [v, l] as [number, string])

/** App-wide appearance settings. Changes apply live and are saved to this browser as they are made. */
export default function SettingsPanel({ onClose }: { onClose: () => void }) {
  const g = useSettings(s => s.global)
  const setGlobal = useSettings(s => s.setGlobal)
  const resetGlobal = useSettings(s => s.resetGlobal)
  const [about, setAbout] = useState<'about' | 'new' | null>(null)
  const changed =(Object.keys(GLOBAL_DEFAULTS) as (keyof typeof GLOBAL_DEFAULTS)[]).some(k => g[k] !== GLOBAL_DEFAULTS[k])

  return (
    <div className="settings-backdrop" onClick={onClose}>
      <div className="settings-panel" role="dialog" aria-label="Settings" onClick={e => e.stopPropagation()}>
        <div className="st-head">
          <span>Settings</span>
          <button className="rack-tool-btn" onClick={onClose}>Close</button>
        </div>

        <div className="st-section">Text</div>
        <Segmented label="Size" value={nearest(SIZE_PRESETS, g.textScale)} options={asOpts(SIZE_PRESETS)} onChange={v => setGlobal('textScale', v)} />
        <Slider label="Fine size" value={g.textScale} min={0.9} max={1.7} step={0.05} defaultValue={GLOBAL_DEFAULTS.textScale}
                format={v => `${Math.round(v * 100)}%`} onChange={v => setGlobal('textScale', v)} />
        <Slider label="Smallest text" value={g.minTextPx} min={8} max={16} step={1} defaultValue={GLOBAL_DEFAULTS.minTextPx}
                format={v => `${v}px`} onChange={v => setGlobal('minTextPx', v)} />
        <Segmented label="Brightness" value={nearest(BRIGHT_PRESETS, g.textBrightness)} options={asOpts(BRIGHT_PRESETS)} onChange={v => setGlobal('textBrightness', v)} />
        <Slider label="Fine brightness" value={g.textBrightness} min={0} max={1} step={0.05} defaultValue={GLOBAL_DEFAULTS.textBrightness}
                format={v => `${Math.round(v * 100)}%`} onChange={v => setGlobal('textBrightness', v)} />

        <div className="st-sample">
          <div style={{ color: 'var(--text-primary)' }}>Primary text — 14.200.00 MHz USB</div>
          <div style={{ color: 'var(--text-secondary)' }}>Secondary text — receiver details</div>
          <div style={{ color: 'var(--text-dim)', fontSize: 'max(var(--fs-floor), calc(9px * var(--ts)))', letterSpacing: 1.5, textTransform: 'uppercase' }}>Dim label — smallest text</div>
        </div>

        <div className="st-section">Title plate</div>
        <div className="fp-pick" role="radiogroup" aria-label="Title plate">
          {PLATES.map(f => (
            <button key={f} role="radio" aria-checked={g.plate === f} className={`fp-chip ${g.plate === f ? 'active' : ''}`}
                    onClick={() => setGlobal('plate', f)}>
              <span className="fp-swatch fp-swatch--plate" data-plate-swatch={f}><i>TITLE</i></span>
              <span>{PLATE_LABEL[f]}</span>
            </button>
          ))}
        </div>

        <div className="st-section">Title bar</div>
        <div className="fp-pick" role="radiogroup" aria-label="Title bar color">
          {BAR_COLORS.map(f => (
            <button key={f} role="radio" aria-checked={g.bar === f} className={`fp-chip ${g.bar === f ? 'active' : ''}`}
                    onClick={() => setGlobal('bar', f)}>
              <span className="fp-swatch" data-bar-swatch={f} />
              <span>{BAR_LABEL[f]}</span>
            </button>
          ))}
        </div>

        <div className="st-section">Readouts</div>
        <Segmented label="Look" value={g.readout} options={[['hardware', 'Hardware'], ['standard', 'Standard']] as ['hardware' | 'standard', string][]} onChange={v => setGlobal('readout', v)} />
        <div className="st-note">Hardware draws numbers as glowing seven-segment digits and text as dot matrix. A module can use its own look from its ⚙ menu.</div>

        <div className="st-section">Screen</div>
        <Toggle label="Keep screen on" checked={g.keepAwake} onChange={v => setGlobal('keepAwake', v)} />

        <div className="st-section">Backup</div>
        <BackupPanel />
        <div className="st-row" style={{ gap: 6 }}>
          <button className="rack-tool-btn" disabled={!changed} onClick={resetGlobal}>Reset appearance</button>
        </div>
        <div className="st-note">Everything is saved in this browser. A backup file lets you move it to another device or keep a copy.</div>

        <div className="st-section">About</div>
        <div className="st-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="rack-tool-btn" onClick={() => setAbout('about')}>About Radiance</button>
          <button className="rack-tool-btn" onClick={() => setAbout('new')}>What's new</button>
          {APP_VERSION && <span className="st-note" style={{ margin: 0 }}>{APP_VERSION}</span>}
        </div>
        {about && <AboutPanel start={about} onClose={() => setAbout(null)} />}
      </div>
    </div>
  )
}
