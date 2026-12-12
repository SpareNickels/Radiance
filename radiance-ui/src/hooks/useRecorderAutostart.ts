import { useEffect } from 'react'
import { useModuleSetting } from '../store/settingsStore'
import { useRecorder, engine } from '../backends/recorder/recorder'

/** Wants the audio buffer running whenever a Recorder is in any tab, so "replay" works even from another tab. */
export function useRecorderAutostart(present: boolean) {
  const [armed] = useModuleSetting('RecorderPanel', 'armed', true)
  const [buffer] = useModuleSetting('RecorderPanel', 'buffer', '300')
  const setBufferSec = useRecorder(s => s.setBufferSec)
  useEffect(() => { setBufferSec(Number(buffer) || 300) }, [buffer, setBufferSec])
  useEffect(() => {
    if (present && armed) engine.start(); else engine.stop()
  }, [present, armed])
}

