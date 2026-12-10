import { useState } from 'react'
import Markdown from '../ui/Markdown'
import { ABOUT, CHANGELOG, APP_VERSION } from '../../lib/appInfo'

type Page = 'about' | 'new'
const PAGES: [Page, string][] = [['about', 'About'], ['new', "What's new"]]

/** About the app and the version-by-version "What's new". Text comes from src/content/*.md. */
export default function AboutPanel({ onClose, start = 'about' }: { onClose: () => void; start?: Page }) {
  const [page, setPage] = useState<Page>(start)
  return (
    <div className="settings-backdrop about-backdrop" onClick={onClose}>
      <div className="settings-panel about-panel" role="dialog" aria-label="About Radiance" onClick={e => e.stopPropagation()}>
        <div className="st-head">
          <span>Radiance {APP_VERSION}</span>
          <button className="rack-tool-btn" onClick={onClose}>Close</button>
        </div>
        <div className="st-tabs" role="tablist">
          {PAGES.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={page === id} className={`st-tab ${page === id ? 'active' : ''}`} onClick={() => setPage(id)}>{label}</button>
          ))}
        </div>
        <Markdown source={page === 'about' ? ABOUT : CHANGELOG} />
      </div>
    </div>
  )
}
