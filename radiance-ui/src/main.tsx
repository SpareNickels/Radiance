import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { initKeepAwake } from './lib/keepAwake'
import { initAudioFxBinding } from './lib/audioFxBinding'
import { initTuneHistory } from './store/tuneHistory'
import { initUpdateCheck } from './lib/updateCheck'

initKeepAwake()
initAudioFxBinding()
initTuneHistory()
initUpdateCheck()

// Installable app: the service worker only keeps an offline copy of the page; it never serves stale code.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => { /* insecure or unsupported: just a website */ }) })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
