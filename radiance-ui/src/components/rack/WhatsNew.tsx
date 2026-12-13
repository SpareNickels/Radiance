import { useState } from 'react'
import Markdown from '../ui/Markdown'
import { LATEST_TITLE, LATEST_HIGHLIGHTS, LATEST_REST, dismissWhatsNew } from '../../lib/whatsNew'

/** Shown once per device after an update: the newest changelog entry in a scroll box. */
export default function WhatsNew({ onAll }: { onAll: () => void }) {
  const [off, setOff] = useState(false)
  const [details, setDetails] = useState(false)
  const close = () => dismissWhatsNew(off)
  return (
    <div className="wn-backdrop" onClick={close}>
      <div className="wn-card" role="dialog" aria-label="What's new" onClick={e => e.stopPropagation()}>
        <div className="st-head"><span>What's new</span></div>
        <div className="wn-version">{LATEST_TITLE}</div>
        {LATEST_HIGHLIGHTS && <div className="wn-high"><Markdown source={LATEST_HIGHLIGHTS} /></div>}
        <div className="wn-more">
          <span>Changes in this version</span>
          <button className="rack-tool-btn" aria-pressed={details} onClick={() => setDetails(d => !d)}>{details ? 'Hide details' : 'Show details'}</button>
        </div>
        <div className={`wn-scroll ${details ? '' : 'wn-brief'}`}><Markdown source={LATEST_REST} /></div>
        <label className="wn-off">
          <input type="checkbox" checked={off} onChange={e => setOff(e.target.checked)} />
          Don't show this after updates on this device
        </label>
        <div className="wn-row">
          <button className="rack-tool-btn" onClick={() => { close(); onAll() }}>All changes</button>
          <button className="rack-tool-btn" onClick={close} autoFocus>Got it</button>
        </div>
        <div className="st-note">You can find this again in Settings → About → What's new.</div>
      </div>
    </div>
  )
}
