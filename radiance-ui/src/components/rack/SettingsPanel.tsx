import { DEMO } from '../../lib/demo'
import { useSettings, GLOBAL_DEFAULTS, PLATES, BAR_COLORS, type PlateStyle, type BarColor } from '../../store/settingsStore'
import { useState } from 'react'
import BackupPanel from './BackupPanel'
import ResetPanel from './ResetPanel'
import AccountPanel from './AccountPanel'
import ServerSettingsButton from './ServerSettingsButton'
import { canOpenServerSettings, useAuth } from '../../lib/auth'
import { AboutBody, ABOUT_TITLE, type AboutPage } from './AboutPanel'
import { APP_VERSION } from '../../lib/appInfo'
import { useWhatsNewEnabled, setWhatsNewEnabled } from '../../lib/whatsNew'
import { introReplay } from '../../lib/intro'
import { Slider, Segmented, Toggle } from '../ui/Controls'
import Nameplate from './Nameplate'
import Readout from '../ui/Readout'
import { fs } from '../../lib/fs'

const SIZE_PRESETS: [string, number][] = [['S', 1], ['M', 1.15], ['L', 1.3], ['XL', 1.5]]
const PLATE_LABEL: Record<PlateStyle, string> = {
  flat: 'Flat', steel: 'Brushed steel', aluminum: 'Aluminum', gunmetal: 'Gunmetal', black: 'Black anodized',
}
const BAR_LABEL: Record<BarColor, string> = {
  original: 'Original', slate: 'Slate', graphite: 'Graphite', black: 'Black', navy: 'Navy', teal: 'Teal', steel: 'Steel',
}
const BRIGHT_PRESETS: [string, number][] = [['Standard', 0], ['Bright', 0.35], ['Max', 0.7]]

/** The preset whose value matches (within rounding), so a fine slider position that matches none shows none. */
const nearest = (opts: [string, number][], v: number) => opts.find(([, x]) => Math.abs(x - v) < 0.02)?.[1] ?? null
const asOpts = (opts: [string, number][]) => opts.map(([l, v]) => [v, l] as [number, string])

type Tab = 'appearance' | 'behavior' | 'data' | 'account' | 'server' | 'about'
const TABS: [Tab, string][] = [['appearance', 'Appearance'], ['behavior', 'Behavior'], ['data', 'Data'], ['account', 'Account'], ['server', 'Server'], ['about', 'About']]

/** A small module that follows the settings above it: title plate and bar, readout look, and the three text colors. */
function Preview() {
  const readout = useSettings(s => s.global.readout)
  return (
    <div className="st-preview rack-module" aria-label="Preview">
      <div className="module-faceplate">
        <div className="faceplate-screw" />
        <Nameplate text="Preview" />
        <div className="faceplate-meta"><div className="faceplate-led" /></div>
      </div>
      <div className="module-body" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Readout text="14.200.00" unit="MHz" look={readout} px={26} />
        <div style={{ color: 'var(--text-primary)' }}>Primary text — USB 14.200 MHz</div>
        <div style={{ color: 'var(--text-secondary)' }}>Secondary text — receiver details</div>
        <div style={{ color: 'var(--text-dim)', fontSize: fs(9), letterSpacing: 1.5, textTransform: 'uppercase' }}>Dim label — smallest text</div>
      </div>
    </div>
  )
}

function AboutRow({ title, text, onClick }: { title: string; text: string; onClick: () => void }) {
  return <button className="ab-row" onClick={onClick}><span><b>{title}</b><em>{text}</em></span><i aria-hidden>›</i></button>
}

/** App-wide settings in four tabs. Changes apply live and are saved to this browser as they are made. */
export default function SettingsPanel({ onClose, onGuide }: { onClose: () => void; onGuide: () => void }) {
  const g = useSettings(s => s.global)
  const setGlobal = useSettings(s => s.setGlobal)
  const showNew = useWhatsNewEnabled()
  const [about, setAbout] = useState<AboutPage | null>(null)
  const me = useAuth(s => s.me)
  // Account is for someone signed in (or a guest) from another device.
  const tabs = TABS.filter(([id]) => id === 'account' ? !!me && !me.local && me.signedIn
    : id === 'server' ? canOpenServerSettings(me) : true)
  const [stored, setTab] = useState<Tab>(() => (localStorage.getItem('radiance.settingsTab.v1') as Tab | null) ?? 'appearance')
  const tab: Tab = tabs.some(([id]) => id === stored) ? stored : 'appearance'
  const pick = (t: Tab) => { setTab(t); try { localStorage.setItem('radiance.settingsTab.v1', t) } catch { /* ignore */ } }

  return (
    <div className="settings-backdrop" onClick={onClose}>
      <div className="settings-panel" role="dialog" aria-label="Settings" onClick={e => e.stopPropagation()}>
        <div className="st-head">
          <span>Settings</span>
          <button className="rack-tool-btn" onClick={onClose}>Close</button>
        </div>
        <div className="st-tabs" role="tablist">
          {tabs.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={`st-tab ${tab === id ? 'active' : ''}`} onClick={() => pick(id)}>{label}</button>
          ))}
        </div>

        {tab === 'appearance' && (
          <>
            <Preview />
            <div className="st-section">Text</div>
            <Segmented label="Size" value={nearest(SIZE_PRESETS, g.textScale)} options={asOpts(SIZE_PRESETS)} onChange={v => setGlobal('textScale', v)} />
            <Segmented label="Brightness" value={nearest(BRIGHT_PRESETS, g.textBrightness)} options={asOpts(BRIGHT_PRESETS)} onChange={v => setGlobal('textBrightness', v)} />
            <details className="st-more">
              <summary>Fine adjustment</summary>
              <Slider label="Fine size" value={g.textScale} min={0.9} max={1.7} step={0.05} defaultValue={GLOBAL_DEFAULTS.textScale}
                      format={v => `${Math.round(v * 100)}%`} onChange={v => setGlobal('textScale', v)} />
              <Slider label="Smallest text" value={g.minTextPx} min={8} max={16} step={1} defaultValue={GLOBAL_DEFAULTS.minTextPx}
                      format={v => `${v}px`} onChange={v => setGlobal('minTextPx', v)} />
              <Slider label="Fine brightness" value={g.textBrightness} min={0} max={1} step={0.05} defaultValue={GLOBAL_DEFAULTS.textBrightness}
                      format={v => `${Math.round(v * 100)}%`} onChange={v => setGlobal('textBrightness', v)} />
            </details>

            <div className="st-section">Title plate · <b>{PLATE_LABEL[g.plate]}</b></div>
            <div className="fp-dots" role="radiogroup" aria-label="Title plate">
              {PLATES.map(f => (
                <button key={f} role="radio" aria-checked={g.plate === f} title={PLATE_LABEL[f]} className={`fp-dot ${g.plate === f ? 'active' : ''}`}
                        onClick={() => setGlobal('plate', f)}>
                  <span className="fp-swatch fp-swatch--plate" data-plate-swatch={f}><i>Aa</i></span>
                </button>
              ))}
            </div>

            <div className="st-section">Title bar · <b>{BAR_LABEL[g.bar]}</b></div>
            <div className="fp-dots" role="radiogroup" aria-label="Title bar color">
              {BAR_COLORS.map(f => (
                <button key={f} role="radio" aria-checked={g.bar === f} title={BAR_LABEL[f]} className={`fp-dot ${g.bar === f ? 'active' : ''}`}
                        onClick={() => setGlobal('bar', f)}>
                  <span className="fp-swatch" data-bar-swatch={f} />
                </button>
              ))}
            </div>

            <div className="st-section">Readouts</div>
            <Segmented label="Look" value={g.readout} options={[['hardware', 'Hardware'], ['standard', 'Standard']] as ['hardware' | 'standard', string][]} onChange={v => setGlobal('readout', v)} />
            <div className="st-note">Hardware draws numbers as glowing seven-segment digits and text as dot matrix. A module can use its own look from its ⚙ menu.</div>
          </>
        )}

        {tab === 'behavior' && (
          <>
            <div className="st-section st-section--first">Connecting</div>
            <Toggle label="Listen on connect" checked={g.listenOnConnect} onChange={v => setGlobal('listenOnConnect', v)}
                    hint="Start the audio as soon as a receiver connects, instead of waiting for you to press Listen" />
            <div className="st-note">Starts the audio as soon as a receiver connects, so you don't need to press Listen. Check your volume first.</div>

            <div className="st-section">Screen</div>
            <Toggle label="Keep screen on" checked={g.keepAwake} onChange={v => setGlobal('keepAwake', v)} />
            <div className="st-note">Stops the screen going to sleep while Radiance is open. Mostly useful on phones and tablets.</div>
          </>
        )}

        {tab === 'data' && (
          <>
            <div className="st-section st-section--first">Backup</div>
            <div className="st-note">Your settings, layouts and memories are saved in this browser. A backup file keeps a copy, or moves them to another device.</div>
            <BackupPanel />

            <div className="st-section">Start over</div>
            <div className="st-note">Put some or all of it back to how a new install starts.</div>
            <ResetPanel />
          </>
        )}

        {tab === 'account' && <AccountPanel />}

        {tab === 'server' && (
          <>
            <div className="st-section st-section--first">This server</div>
            <div className="st-note">Your radio, how it is shared, who may sign in and updates are set in the server window, on this computer.</div>
            <ServerSettingsButton label="Open server settings" />
          </>
        )}

        {tab === 'about' && (about ? (
          <>
            <button className="ab-back" onClick={() => setAbout(null)}>‹ About</button>
            <div className="st-section st-section--first">{ABOUT_TITLE[about]}</div>
            <AboutBody page={about} />
          </>
        ) : (
          <>
            <div className="ab-version">
              <div className="ab-name">Radiance</div>
              {APP_VERSION && <div className="ab-ver">{APP_VERSION}</div>}
            </div>
            <div className="ab-list">
              <AboutRow title="About Radiance" text="What it is, and how it works" onClick={() => setAbout('about')} />
              <AboutRow title="What's new" text="The changes in each version" onClick={() => setAbout('new')} />
              {!DEMO && <AboutRow title="Supported radios" text="What each kind of radio can use" onClick={() => setAbout('radios')} />}
              <AboutRow title="Getting started" text="The guide to finding your way around" onClick={onGuide} />
              {!DEMO && <AboutRow title="Welcome screen" text="Show the first-run screen again" onClick={() => { introReplay(); onClose() }} />}
            </div>
            <Toggle label="Show what's new after updates" checked={showNew} onChange={setWhatsNewEnabled}
                    hint="Shows the newest changes once on this device after Radiance updates" />
          </>
        ))}
      </div>
    </div>
  )
}
