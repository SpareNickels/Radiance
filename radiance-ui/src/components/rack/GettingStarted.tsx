import { DEMO } from '../../lib/demo'
import { useEffect, useState, type ReactNode } from 'react'
import { LISTED_MODULES, MODULE_ROLES } from '../../types/radio'
import { introDone } from '../../lib/intro'
import RadioPicker from '../modules/RadioPicker'
import RadioSupport from './RadioSupport'
import Logo from '../ui/Logo'
import AboutPanel from './AboutPanel'
import radioImg from '../../assets/guide/radio.png'
import waterfallImg from '../../assets/guide/waterfall.png'
import moduleImg from '../../assets/guide/module.png'
import tabsImg from '../../assets/guide/tabs.png'
import layoutImg from '../../assets/guide/layout.png'
import decodeImg from '../../assets/guide/decode.png'
import shareImg from '../../assets/guide/share.png'
import listenImg from '../../assets/guide/listen.png'
import settingsImg from '../../assets/guide/settings.png'
import mapImg from '../../assets/guide/map.png'

// The guide is a short flip-through, most important first. Each page is one picture with the part to look at outlined, and two or
// three lines. Pictures are screenshots of the real interface (src/assets/guide); marks are percentages of the picture.

interface Mark { x: number; y: number; w: number; h: number; label?: string }
interface Section { image?: string; marks?: Mark[]; body: ReactNode }
interface Page extends Section { title: string; then?: Section; realRadios?: boolean }   // left out of the demo

const Kbd = ({ children }: { children: ReactNode }) => <kbd className="gs-kbd">{children}</kbd>

const PAGES = (openRadios: () => void): Page[] => [
  {
    title: 'Connect to a radio', realRadios: true, image: radioImg,
    marks: [{ x: 2, y: 42, w: 96, h: 14, label: 'Catalog, favorites, or your own address' }, { x: 26, y: 87, w: 48, h: 9 }],
    body: <>
      <p><b>Web receivers</b> are public radios worldwide, with nothing to install. Pick one from the <b>Catalog</b> or <b>Favorites</b>, or type an address under <b>Manual</b>.</p>
      <p><b>A radio plugged into this computer</b> (an SDRplay, for example) needs its maker's driver first. Plug it in, choose <b>Radio plugged into this computer?</b>, scan, then connect. For supported radios and setup help, <button className="gs-link" onClick={openRadios}>click here</button>.</p>
    </>,
  },
  {
    title: 'Tune', image: waterfallImg,
    marks: [{ x: 46, y: 24, w: 8, h: 48, label: 'Click or tap a signal' }],
    body: <>
      <p><b>Click or tap</b> a signal on the waterfall to tune to it. <b>Scroll</b> or <b>pinch</b> to zoom, and <b>drag</b> to move along the band.</p>
      <p>Next, the <b>Tuner</b> turns the sound on and lets you fine-tune.</p>
    </>,
  },
  {
    title: 'Listen and change the mode', image: listenImg,
    marks: [{ x: 1.5, y: 6, w: 12.5, h: 19, label: 'Listen' }, { x: 1.6, y: 42, w: 46, h: 14, label: 'Step' }, { x: 52, y: 10, w: 46, h: 17, label: 'Mode' }, { x: 52, y: 50, w: 46, h: 46, label: 'Presets' }],
    body: <>
      <p>Click <b>▶ Listen</b> to turn the sound on, and <b>■ Stop</b> to turn it off. The slider next to it is the volume.</p>
      <p><b>Step</b> is how far <b>Up</b>, <b>Down</b> and the arrow keys move the frequency: small to fine-tune, large to get around. <b>Seek</b> jumps to the next signal.</p>
      <p><b>Mode</b> (AM, USB, LSB, CW, NFM) is how the signal becomes sound, so match it to what you hear, and <b>Bandwidth</b> narrows or widens it. <b>Presets</b> such as Broadcast and Amateur jump to common parts of the spectrum.</p>
    </>,
  },
  {
    title: 'Modules', image: moduleImg,
    marks: [{ x: 2, y: 3, w: 80, h: 26, label: 'Click or tap the title bar, anywhere' }, { x: 87, y: 3, w: 5, h: 26, label: 'Settings' }],
    body: <>
      <p><b>Click or tap</b> anywhere on a module's title bar to fold it to one line, and again to open it. <b>Collapse all</b> at the bottom does every module on the tab.</p>
      <p>The <b>⚙</b> button opens that module's settings. Many modules also have a <b>condensed</b> view that keeps just the main controls.</p>
    </>,
  },
  {
    title: 'Tabs', image: tabsImg,
    marks: [{ x: 0, y: 50, w: 31, h: 50 }, { x: 87.5, y: 52, w: 12, h: 46, label: 'New tab' }, { x: 74, y: 7, w: 10.5, h: 33, label: 'Layout' }],
    body: <>
      <p>Each tab is a screen of your own. <b>New tab</b> starts a blank one, or brings back any ready-made one (Listen, Decode, Reference) if you closed it.</p>
      <p><b>Layout</b> changes what is on the screen you are looking at.</p>
    </>,
  },
  {
    title: 'Arrange your screen', image: layoutImg,
    marks: [{ x: 35, y: 1, w: 5, h: 14, label: 'Drag' }, { x: 51, y: 60, w: 47, h: 14, label: 'Columns' }, { x: 50.5, y: 86, w: 45, h: 12, label: 'Scroll or fit' }],
    body: <>
      <p>In <b>Layout</b>, set how many <b>columns</b> you want, then drag a module by its handle to move it within a column or to another one. ✕ removes it, and the list adds more. <b>Save</b> keeps it.</p>
      <p>Each column is either <b>Scroll</b> (as tall as its modules, and it scrolls) or <b>Fit screen</b> (it fills the screen, and the waterfall takes the space left).</p>
      <p>A module's settings are shared by every tab it is on, and removing a module never erases what it saved, such as your memories.</p>
    </>,
  },
  {
    title: 'Radios differ', realRadios: true,
    body: <>
      <p>Radios can do different things. A module the connected radio can't support is hidden, and comes back when you connect one that can. Pick a kind of radio to see.</p>
      <RadioSupport />
    </>,
  },
  {
    title: 'Decode and identify', image: decodeImg,
    marks: [{ x: 2.7, y: 37, w: 94, h: 17, label: 'Decoders' }],
    body: <>
      <p>The Decode tab turns signals into text or pictures (FT8, Morse, weather faxes and more), and <b>Signal analysis</b> guesses what kind of signal you are hearing and why.</p>
    </>,
    then: {
      image: mapImg,
      marks: [{ x: 23, y: 28, w: 52, h: 52, label: 'Callsigns heard in FT8' }],
      body: <>
        <p>Modules talk to each other. Each callsign decoded in FT8 appears on the <b>Map</b>, and <b>clicking</b> one shows it in the <b>Callsign</b> module and highlights its line on the map.</p>
      </>,
    },
  },
  {
    title: 'Save and share', realRadios: true, image: shareImg,
    marks: [{ x: 81, y: 22, w: 15, h: 58, label: 'Copy a link' }],
    body: <>
      <p><b>Memory</b> keeps frequencies you want to come back to, and can tie one to a radio with its zoom and view.</p>
      <p><b>Share</b> copies a link to this receiver and frequency. The link only opens where Radiance can be reached: on this computer it works as it is, but for someone else you need to give access to your Radiance first (remote access). Who may sign in is set from the Radiance icon in the system tray.</p>
    </>,
  },
  {
    title: 'Settings', image: settingsImg,
    marks: [{ x: 1, y: 2, w: 98, h: 20, label: 'Settings tabs' }, { x: 35, y: 43, w: 64, h: 42, label: 'Look of the app' }],
    body: <>
      <p>A module's <b>⚙</b> changes just that module. The <b>Settings</b> button at the top is for the whole app.</p>
      <p><b>Appearance</b> sets text size and brightness, and the look of the title plates and bars. <b>Behavior</b> has options such as playing audio as soon as you connect. <b>Data</b> holds <b>Backup</b>, which saves your layouts and memories to a file you can restore on another device, and <b>Reset</b>. <b>About</b> has what's new, supported radios and this guide.</p>
    </>,
  },
  {
    title: 'Shortcuts',
    body: <ul className="gs-keys">
      <li><span><Kbd>←</Kbd> <Kbd>→</Kbd></span>tune down or up (<Kbd>Shift</Kbd> for bigger steps)</li>
      <li><span><Kbd>↑</Kbd> <Kbd>↓</Kbd></span>narrower or wider bandwidth</li>
      <li><span><Kbd>Ctrl</Kbd> <Kbd>Z</Kbd></span>back to where you tuned before (<Kbd>Shift</Kbd> to go forward)</li>
      <li><span>Scroll</span>on the waterfall zooms, on the tuner steps the frequency</li>
      <li><span>Double-click</span>a slider or its label to reset it</li>
      <li><span><Kbd>Ctrl</Kbd> + scroll</span>zooms the whole window (in the Radiance app window)</li>
    </ul>,
  },
]

const LAST_TITLE = 'All modules'

function ModuleList() {
  return <div className="gs-modules">{MODULE_ROLES.map(role => {
    const mods = LISTED_MODULES.filter(m => m.role === role)
    return mods.length === 0 ? null : (
      <div key={role} className="gs-role">
        <div className="gs-role-name">{role}</div>
        {mods.map(m => <div key={m.id} className="gs-mod"><b>{m.displayName}</b><span>{m.blurb}</span></div>)}
      </div>
    )
  })}</div>
}

function Sec({ sec, small }: { sec: Section; small?: boolean }) {
  return (
    <>
      {sec.image && (
        <figure className={`gs-shot${small ? ' sm' : ''}`}>
          <img src={sec.image} alt="" draggable={false} />
          {sec.marks?.map((m, k) => (
            <span key={k} className="gs-mark" style={{ left: `${m.x}%`, top: `${m.y}%`, width: `${m.w}%`, height: `${m.h}%` }}>
              {m.label && <span className="gs-mark-label">{m.label}</span>}
            </span>
          ))}
        </figure>
      )}
      <div className="gs-text">{sec.body}</div>
    </>
  )
}

/** The flip-through. Inline on the start screen, or in a dialog when opened later. */
export function GuideFlip({ onDone, doneLabel = 'Done' }: { onDone?: () => void; doneLabel?: string }) {
  const [i, setI] = useState(0)
  const pages = PAGES(() => setRadios(true)).filter(p => !DEMO || !p.realRadios)
  const total = pages.length + 1
  const last = i === total - 1
  const [radios, setRadios] = useState(false)
  const page = pages[i]
  const go = (n: number) => setI(Math.max(0, Math.min(total - 1, n)))

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.key === 'ArrowRight') setI(n => Math.min(total - 1, n + 1))
      else if (e.key === 'ArrowLeft') setI(n => Math.max(0, n - 1))
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [total])

  return (
    <div className="gs-flip">
      {radios && <AboutPanel start="radios" onClose={() => setRadios(false)} />}
      <div className="gs-title"><span className="gs-count">{i + 1} / {total}</span>{page ? page.title : LAST_TITLE}</div>
      {page ? <Sec sec={page} small={!!page.then} /> : <div className="gs-text"><ModuleList /></div>}
      {page?.then && <Sec sec={page.then} small />}
      <div className="gs-nav">
        <button className="rack-tool-btn" disabled={i === 0} onClick={() => go(i - 1)}>Back</button>
        <span className="gs-dots" role="tablist" aria-label="Pages">
          {Array.from({ length: total }, (_, n) => <button key={n} role="tab" aria-selected={n === i} aria-label={`Page ${n + 1}`} className={n === i ? 'on' : ''} onClick={() => go(n)} />)}
        </span>
        {last
          ? <button className="rack-tool-btn" onClick={onDone}>{doneLabel}</button>
          : <button className="rack-tool-btn" onClick={() => go(i + 1)} autoFocus>Next</button>}
      </div>
    </div>
  )
}

/** What a new install shows until it is connected: the guide and the Radio module, nothing else. */
export function IntroScreen() {
  return (
    <div className="gs-screen">
      <div className="gs-welcome">
        <div className="st-head"><span className="gs-welcome-title"><Logo size={96} animate="loop" />Welcome to Radiance</span><button className="gs-skip" onClick={introDone} title="Close this welcome screen and open Radiance">Skip intro <span aria-hidden="true">✕</span></button></div>
      </div>
      <div className="gs-cols">
        <div className="gs-card"><GuideFlip onDone={introDone} doneLabel="Done, show me everything" /></div>
        <div className="gs-radio"><RadioPicker /></div>
      </div>
    </div>
  )
}

/** The same guide, opened on request. */
export function GuideDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="wn-backdrop" onClick={onClose}>
      <div className="wn-card gs-dialog" role="dialog" aria-label="Getting started" onClick={e => e.stopPropagation()}>
        <div className="st-head"><span>Getting started</span><button className="rack-tool-btn" onClick={onClose}>Close</button></div>
        <GuideFlip onDone={onClose} />
      </div>
    </div>
  )
}
