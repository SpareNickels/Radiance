import { useState } from 'react'
import RadioSupport from './RadioSupport'
import Markdown from '../ui/Markdown'
import { ABOUT, CHANGELOG, APP_VERSION } from '../../lib/appInfo'

export type AboutPage = 'about' | 'new' | 'radios'
type Page = AboutPage
export const ABOUT_TITLE: Record<AboutPage, string> = { about: 'About Radiance', new: "What's new", radios: 'Supported radios' }
const PAGES: [Page, string][] = [['about', 'About'], ['new', "What's new"], ['radios', 'Radios']]

/** The text of one About page. Used by the drawer below and, inline, by the Settings panel. */
export function AboutBody({ page }: { page: AboutPage }) {
  return page === 'radios' ? <RadioSupport /> : <Markdown source={page === 'about' ? ABOUT : CHANGELOG} />
}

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
        <AboutBody page={page} />
      </div>
    </div>
  )
}
