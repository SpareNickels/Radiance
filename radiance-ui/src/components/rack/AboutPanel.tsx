import { useState } from 'react'
import Markdown from '../ui/Markdown'
import { Segmented } from '../ui/Controls'
import { ABOUT, CHANGELOG, APP_VERSION } from '../../lib/appInfo'

type Page = 'about' | 'new'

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
        <Segmented<Page> value={page} options={[['about', 'About'], ['new', "What's new"]]} onChange={setPage} />
        <Markdown source={page === 'about' ? ABOUT : CHANGELOG} />
      </div>
    </div>
  )
}
