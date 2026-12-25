import { useState } from 'react'
import { MODULE_REGISTRY, MODULE_ROLES } from '../../types/radio'
import { capabilitiesOf, meets, type RadioKind } from '../../backends/capabilities'

// What each kind of radio can do, worked out from the same capability rules that hide modules, so it can't drift from the app.

const KINDS: { id: RadioKind; label: string; about: React.ReactNode }[] = [
  { id: 'kiwi', label: 'KiwiSDR', about: <>A public receiver on the internet. Nothing to install: pick one in the Radio module's <b>Catalog</b>. The receiver does the tuning and sends back audio and a picture of the spectrum.</> },
  { id: 'openwebrx', label: 'OpenWebRX', about: <>Also a public receiver, from the same Catalog. It shows one fixed slice of spectrum at a time, so there is no zooming along the band and it manages its own gain.</> },
  { id: 'local', label: 'On this computer', about: <>A radio plugged into the computer running Radiance. You get its full controls. <b>SDRplay</b> radios (RSP1A, RSP1B, RSP2, RSPdx, RSPdx-R2, RSPduo) work today; install SDRplay's free API from sdrplay.com first, then plug in, choose <b>Radio plugged into this computer?</b> in the Radio module and scan. <b>RTL-SDR</b> support is experimental and being tested now. The dongles need the WinUSB driver and your own copy of librtlsdr in the server's <code>drivers</code> folder.</> },
]

/** Which modules each kind of radio can use, and which stay hidden. Reused in the guide and in About. */
export default function RadioSupport() {
  const [kind, setKind] = useState<RadioKind>('kiwi')
  const [tab, setTab] = useState<'can' | 'cannot'>('can')
  const have = capabilitiesOf(kind)
  const can = MODULE_REGISTRY.filter(m => meets(m.requires, have))
  const cannot = MODULE_REGISTRY.filter(m => !meets(m.requires, have))
  const shown = tab === 'can' ? can : cannot
  const info = KINDS.find(k => k.id === kind)!
  return (
    <div className="rs">
      <div className="rs-kinds" role="tablist" aria-label="Kind of radio">
        {KINDS.map(k => <button key={k.id} role="tab" aria-selected={kind === k.id} className={kind === k.id ? 'on' : ''} onClick={() => setKind(k.id)}>{k.label}</button>)}
      </div>
      <p className="rs-about">{info.about}</p>
      <div className="rs-kinds rs-sub" role="tablist" aria-label="Modules">
        <button role="tab" aria-selected={tab === 'can'} className={tab === 'can' ? 'on' : ''} onClick={() => setTab('can')}>Can use ({can.length})</button>
        <button role="tab" aria-selected={tab === 'cannot'} className={tab === 'cannot' ? 'on' : ''} onClick={() => setTab('cannot')}>Unavailable ({cannot.length})</button>
      </div>
      <div className="rs-list">
        {shown.length === 0 && <div className="rs-none">Nothing here: this radio can use every module.</div>}
        {MODULE_ROLES.map(role => {
          const mods = shown.filter(m => m.role === role)
          return mods.length === 0 ? null : mods.map(m => <div key={m.id} className="gs-mod"><b>{m.displayName}</b><span>{m.blurb}</span></div>)
        })}
      </div>
    </div>
  )
}
