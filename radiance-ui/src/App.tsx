import { useEffect, useState } from 'react'
import { useLayoutStore } from './store/layoutStore'
import { useReceiverStore, selectStatus } from './store/receiverStore'
import RackFrame from './components/rack/RackFrame'
import { useViewport } from './lib/useIsMobile'
import TabBar from './components/rack/TabBar'
import LayoutEditor from './components/rack/LayoutEditor'
import SettingsPanel from './components/rack/SettingsPanel'
import { useKiwiDetails } from './backends/kiwi/kiwiDetails'
import { fs } from './lib/fs'
import { useUpdateAvailable } from './lib/updateCheck'
import { useTuneHistory } from './store/tuneHistory'

export default function App() {
  const isLocked     = useLayoutStore(s => s.isLocked)
  const startEditing = useLayoutStore(s => s.startEditing)
  const setViewport  = useLayoutStore(s => s.setViewport)
  const viewport     = useViewport()
  const updateReady  = useUpdateAvailable()
  const [showSettings, setShowSettings] = useState(false)
  // Phone, tablet and desktop each keep their own layout; follow the viewport.
  useEffect(() => { setViewport(viewport) }, [viewport, setViewport])
  const status = useReceiverStore(selectStatus)
  // Only name a radio we have confirmed: the connected web receiver, or the local device that is in use.
  const kiwiHost   = useReceiverStore(s => s.backend === 'kiwi' && s.connectionStatus === 'Receiving' ? s.kiwiHost : null)
  const kiwiName   = useKiwiDetails(s => s.details.name)
  const localName  = useReceiverStore(s => s.backend !== 'kiwi' && s.connectionStatus === 'Receiving' ? s.availableDevices.find(d => d.inUse)?.hwVer : undefined)
  const radioName  = kiwiHost ? (kiwiName || kiwiHost) : localName || null

  // Auto-connect on mount
  const start = useReceiverStore(s => s.start)
  useEffect(() => { start() }, [start])

  return (
    <div className="flex flex-col overflow-hidden app-root" style={{ background: 'var(--bg-base)' }}>

      {/* Top bar */}
      <header className="flex items-center gap-3 px-4 flex-shrink-0"
              style={{ minHeight: 42, paddingTop: 'env(safe-area-inset-top)', background: '#0b1215', borderBottom: '1px solid var(--border)', zIndex: 20 }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(13), letterSpacing: 4, color: 'var(--text-primary)', flexShrink: 0 }}>
          RADIANCE
        </span>
        {radioName && (
          <span className="hide-mobile" title="The radio you are listening to" style={{
            fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 2, maxWidth: 260,
            color: 'var(--accent-dim)', border: '1px solid var(--border)',
            padding: '2px 6px', borderRadius: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}>
            {radioName}
          </span>
        )}

        {/* Connection indicator */}
        {/* The word drops away first when the bar is crowded; the LED stays */}
        <div className="conn-status" title={status}>
          <div className={`faceplate-led ${
            status === 'Receiving'    ? '' :
            status === 'Connected'    ? 'warn' :
            status === 'Reconnecting' ? 'warn' : 'off'
          }`} />
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-dim)', letterSpacing: 1 }}>
            {status.toUpperCase()}
          </span>
        </div>

        <div className="flex items-center gap-2 ml-auto" style={{ flexShrink: 0 }}>
          {isLocked ? (
            <button className="rack-tool-btn" onClick={startEditing} title="Rearrange, add and remove modules">
              ⊞ Layout
            </button>
          ) : (
            // No toggle while editing: the layout is left only by choosing Save or Cancel in the editor.
            <span className="editing-badge">● Editing layout</span>
          )}
          <button className="rack-tool-btn" onClick={() => setShowSettings(true)} title="Settings: text size, brightness" aria-label="Settings">
            ⚙<span className="hide-mobile"> Settings</span>
          </button>
        </div>
      </header>

      {updateReady && (
        <button className="update-banner" onClick={() => location.reload()}>A new version is ready. Tap to reload</button>
      )}

      {/* Tabs sit under the header, or at the bottom on a phone (see .tabbar--bottom) */}
      {viewport !== 'phone' && <TabBar />}

      {/* Body: the rack and, while editing, the layout drawer docked beside it */}
      <div className="flex-1 min-h-0 flex app-body">
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          <RackFrame />
        </div>
        {!isLocked && <LayoutEditor />}
      </div>
      {viewport === 'phone' && <TabBar />}
      <UndoToast />
      {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} />}
    </div>
  )
}

/** A line that appears briefly after Undo / Redo so you can see what it did, even with the History module off screen. */
function UndoToast() {
  const toast = useTuneHistory(s => s.toast)
  const [shown, setShown] = useState<string | null>(null)
  useEffect(() => {
    if (!toast) return
    setShown(toast.text)
    const t = setTimeout(() => setShown(null), 2200)
    return () => clearTimeout(t)
  }, [toast])
  return shown ? <div className="undo-toast" role="status">{shown}</div> : null
}
