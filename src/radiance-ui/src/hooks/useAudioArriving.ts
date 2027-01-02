import { useEffect, useState } from 'react'
import { webAudio } from '../backends/web/webAudio'

/** Whether audio is reaching the decoders, checked twice a second so a panel does not claim to listen to silence. */
export function useAudioArriving() {
  const [arriving, setArriving] = useState(() => webAudio.arriving)
  useEffect(() => {
    const timer = setInterval(() => setArriving(webAudio.arriving), 500)
    return () => clearInterval(timer)
  }, [])
  return arriving
}
