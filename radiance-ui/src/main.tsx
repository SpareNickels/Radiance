import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { useAuth } from './lib/auth'
import LoginScreen from './components/rack/LoginScreen'
import { initKeepAwake } from './lib/keepAwake'
import { initAudioFxBinding } from './lib/audioFxBinding'
import { initTuneHistory } from './store/tuneHistory'
import { initUpdateCheck } from './lib/updateCheck'
import { moveOldStorageKeys } from './lib/legacyNames'
import AdminApp, { ADMIN_HOST } from './admin/AdminApp'

function startRadio() {
  moveOldStorageKeys()
  initKeepAwake()
  initAudioFxBinding()
  initTuneHistory()
  initUpdateCheck()

  // Installable app: the service worker only keeps an offline copy of the page; it never serves stale code.
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => { /* insecure or unsupported: just a website */ }) })
  }

  /** Nothing of the radio loads until the server says who this is, so a signed-out page never opens a socket. */
  function Root() {
    const status = useAuth(s => s.status)
    useEffect(() => { void useAuth.getState().refresh() }, [])
    if (status === 'loading') return null
    return status === 'login' ? <LoginScreen /> : <App />
  }
  return <Root />
}

// The server's own settings live at a private name the tray serves in its own window: they need none of the radio.
const adminPage = location.hostname === ADMIN_HOST || (import.meta.env.DEV && new URLSearchParams(location.search).has('admin'))   // ?admin is for developing the page
const root = adminPage ? <AdminApp /> : startRadio()

createRoot(document.getElementById('root')!).render(<StrictMode>{root}</StrictMode>)
