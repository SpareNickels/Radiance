import { useViewport } from '../../lib/useIsMobile'
import { useAnyOpen, setAllFolded } from '../../lib/moduleSize'
import { useLayoutStore } from '../../store/layoutStore'
import ZoomChip from './ZoomChip'

/** A slim bar along the bottom for things that act on the whole screen: fold or open every module, and (in the app window) zoom. */
export default function BottomBar({ onGuide }: { onGuide: () => void }) {
  const viewport = useViewport()
  const isLocked = useLayoutStore(s => s.isLocked)
  const anyOpen = useAnyOpen()
  return (
    <div className="bottombar" role="toolbar" aria-label="Screen controls">
      <button className="bb-btn" onClick={onGuide} title="How Radiance works: a short flip-through">Getting started</button>
      <span className="bottombar-spacer" />
      <ZoomChip />
      {isLocked && (
        <button className="bb-btn" onClick={() => setAllFolded(anyOpen, viewport)}
                title={anyOpen ? 'Fold every module on this tab to its title bar' : 'Open every module on this tab again'}>
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {anyOpen ? <path d="M2 6.5 5 3.5 8 6.5" /> : <path d="M2 3.5 5 6.5 8 3.5" />}
          </svg>
          {anyOpen ? 'Collapse all' : 'Expand all'}
        </button>
      )}
    </div>
  )
}
