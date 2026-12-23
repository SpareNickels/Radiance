import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import * as demodAudio from '../backends/hub/demodAudio'
import { useReceiverStore, selectOnWeb } from '../store/receiverStore'
import { webAudio } from '../backends/web/webAudio'

/**
 * Listen and Stop for one demodulator. The sound itself is not owned by the component using this, so it carries on when
 * that component goes away. A web receiver has one player of its own.
 */
export function useDemodAudio(demodId: string) {
  const webMode = useReceiverStore(selectOnWeb)
  const [webPlaying, setWebPlaying] = useState(webAudio.playing)
  useEffect(() => {
    if (!webMode) return
    setWebPlaying(webAudio.playing)
    return webAudio.onPlayingChange(setWebPlaying)
  }, [webMode])
  const hubPlaying = useSyncExternalStore(demodAudio.subscribe, () => demodAudio.isPlaying(demodId))

  const start = useCallback(async () => {
    if (webMode) await webAudio.setEnabled(true)
    else await demodAudio.start(demodId)
  }, [demodId, webMode])

  const stop = useCallback(() => {
    if (webMode) void webAudio.setEnabled(false)
    else demodAudio.stop(demodId)
  }, [demodId, webMode])

  return { playing: webMode ? webPlaying : hubPlaying, start, stop }
}
