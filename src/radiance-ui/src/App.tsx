import { useEffect, useState } from 'react'
import { useLayoutStore } from './store/layoutStore'
import { useReceiverStore, selectOnWeb } from './store/receiverStore'
import RackFrame from './components/rack/RackFrame'
import { useViewport } from './lib/useIsMobile'
import TabBar from './components/rack/TabBar'
import LayoutEditor from './components/rack/LayoutEditor'
import SettingsPanel from './components/rack/SettingsPanel'
import { useWebDetails } from './backends/web/webDetails'
import { fs } from './lib/fs'
import { useUpdateAvailable } from './lib/updateCheck'
import UpdateBadge from './components/rack/UpdateBadge'
import ControlsBar from './components/rack/ControlsBar'
import AccountButton from './components/rack/AccountButton'
import { usePresence } from './lib/presence'
import { initAppUpdate } from './lib/appUpdate'
import { useTuneHistory } from './store/tuneHistory'
import { useOpenedLink, useShareHashSync } from './lib/shareLink'
import { useRecorderAutostart } from './hooks/useRecorderAutostart'
import { formatHz } from './types/radio'
import WhatsNew from './components/rack/WhatsNew'
import AboutPanel from './components/rack/AboutPanel'
import { useWhatsNewDue } from './lib/whatsNew'
import BottomBar from './components/rack/BottomBar'
import Logo from './components/ui/Logo'
import { useIntro, introConnected, introDone } from './lib/intro'
import { IntroScreen, GuideDialog } from './components/rack/GettingStarted'
import { dismissWhatsNew } from './lib/whatsNew'

export default function App() {
  const isLocked     = useLayoutStore(s => s.isLocked)
  const startEditing = useLayoutStore(s => s.startEditing)
  const setViewport  = useLayoutStore(s => s.setViewport)
  const viewport     = useViewport()
  const updateReady  = useUpdateAvailable()
  const removed      = usePresence(s => s.removed)
  const [showSettings, setShowSettings] = useState(false)
  const [logoHover, setLogoHover] = useState(false)
  // Phone, tablet and desktop each keep their own layout; follow the viewport.
  useEffect(() => { setViewport(viewport) }, [viewport, setViewport])
  // Only name a radio we have confirmed: the connected web receiver, or the local device that is in use.
  const webHost   = useReceiverStore(s => selectOnWeb(s) && s.connectionStatus === 'Receiving' ? s.webHost : null)
  const webName   = useWebDetails(s => s.details.name)
  const localName  = useReceiverStore(s => {
    const d = !selectOnWeb(s) && s.connectionStatus === 'Receiving' ? s.availableDevices.find(x => x.inUse) : undefined
    return d?.label || d?.name
  })
  const radioName  = webHost ? (webName || webHost) : localName || null

  useShareHashSync()
  const hasRecorder = useLayoutStore(s => s.tabs.some(t => t.layout.columns.some(c => c.slots.some(x => x.moduleId === 'RecorderPanel'))))
  useRecorderAutostart(hasRecorder)
  const opened = useOpenedLink()
  const newDue = useWhatsNewDue()
  const intro = useIntro()
  const [guide, setGuide] = useState(false)
  const connected = useReceiverStore(s => s.connectionStatus === 'Receiving')
  // A brand-new device has nothing to be told is new.
  useEffect(() => { if (intro === 'welcome') dismissWhatsNew(false) }, [intro])
  useEffect(() => { if (connected) introConnected() }, [connected])
  const [allChanges, setAllChanges] = useState(false)

  // Auto-connect on mount
  const start = useReceiverStore(s => s.start)
  useEffect(() => { start() }, [start])
  useEffect(() => { initAppUpdate() }, [])

  return (
    <div className="flex flex-col overflow-hidden app-root" style={{ background: 'var(--bg-base)' }}>

      {/* Top bar */}
      <header className="flex items-center gap-3 px-4 flex-shrink-0"
              style={{ minHeight: 42, paddingTop: 'env(safe-area-inset-top)', background: '#0b1215', borderBottom: '1px solid var(--border)', zIndex: 20 }}>
        <span className="flex items-center gap-2" onPointerEnter={() => setLogoHover(true)} onPointerLeave={() => setLogoHover(false)}
              style={{ fontFamily: 'var(--font-mono)', fontSize: fs(13), letterSpacing: 4, color: 'var(--text-primary)', flexShrink: 0 }}>
          <Logo size={24} pulse={logoHover} />
          RADIANCE
        </span>
        <UpdateBadge />
        {radioName && (
          <span className="hide-mobile" title="The radio you are listening to" style={{
            fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 2, maxWidth: 260,
            color: 'var(--accent-dim)', border: '1px solid var(--border)',
            padding: '2px 6px', borderRadius: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}>
            {radioName}
          </span>
        )}

        <div className="flex items-center gap-2 ml-auto" style={{ flexShrink: 0 }}>
          {intro !== 'welcome' && (isLocked ? (
            <button className="rack-tool-btn" onClick={startEditing} title="Rearrange, add and remove modules">
              ⊞ Layout
            </button>
          ) : (
            // No toggle while editing: the layout is left only by choosing Save or Cancel in the editor.
            <span className="editing-badge">● Editing layout</span>
          ))}
          <button className="rack-tool-btn" onClick={() => setShowSettings(true)} title="Settings: text size, brightness" aria-label="Settings">
            ⚙<span className="hide-mobile"> Settings</span>
          </button>
          <AccountButton />
        </div>
      </header>

      {updateReady && (
        <button className="update-banner" onClick={() => location.reload()}>New interface changes are ready. Tap to refresh and use them</button>
      )}

      {removed && (
        <button className="update-banner" onClick={() => location.reload()}>The owner disconnected this device. Tap to reconnect</button>
      )}

      {intro !== 'welcome' && <ControlsBar />}

      {intro === 'hint' && (
        <div className="intro-hint" role="status">
          <span>Connected. Click the waterfall to tune, or use Seek in the Tuner to jump to the next signal.</span>
          <button className="rack-tool-btn" onClick={() => setGuide(true)}>Guide</button>
          <button className="rack-tool-btn" onClick={introDone} aria-label="Dismiss">✕</button>
        </div>
      )}

      {intro === 'welcome' ? <IntroScreen /> : <>
        {/* Tabs sit under the header, or at the bottom on a phone (see .tabbar--bottom) */}
        {viewport !== 'phone' && <TabBar />}

        {/* Body: the rack and, while editing, the layout drawer docked beside it */}
        <div className="flex-1 min-h-0 flex app-body">
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            <RackFrame />
          </div>
          {!isLocked && <LayoutEditor />}
        </div>
        <BottomBar onGuide={() => setGuide(true)} />
        {viewport === 'phone' && <TabBar />}
      </>}
      <UndoToast />
      {opened.link && (
        <div className="share-prompt" role="dialog" aria-label="Open shared link">
          <div className="share-prompt__title">Open this shared link?</div>
          <div>Listen on <b>{opened.link.radioKey === 'local' ? "this Radiance's radio" : opened.link.radioKey}</b></div>
          <div>and tune {formatHz(opened.link.hz)} {opened.link.mode}</div>
          <div className="share-prompt__row">
            <button className="rack-tool-btn" onClick={opened.accept}>{opened.link.radioKey === 'local' ? 'Tune' : 'Connect'}</button>
            <button className="rack-tool-btn" onClick={opened.dismiss}>Not now</button>
          </div>
        </div>
      )}
      {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} onGuide={() => { setShowSettings(false); setGuide(true) }} />}
      {/* Not over a shared link's prompt or the settings panel: wait until the person has what they came for. */}
      {newDue && !opened.link && !showSettings && <WhatsNew onAll={() => setAllChanges(true)} />}
      {guide && <GuideDialog onClose={() => setGuide(false)} />}
      {allChanges && <AboutPanel start="new" onClose={() => setAllChanges(false)} />}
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
