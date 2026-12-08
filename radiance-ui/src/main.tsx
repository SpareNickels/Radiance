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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
