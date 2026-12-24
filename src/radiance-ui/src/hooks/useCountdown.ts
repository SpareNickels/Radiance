import { useEffect, useState } from 'react'

/** Seconds left of `from`, which was true at time `at` (ms). Ticks once a second; null when there is nothing to count. */
export function useCountdown(from: number | null, at: number): number | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (from === null) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [from, at])
  return from === null ? null : Math.max(0, Math.round(from - Math.max(0, now - at) / 1000))
}

export const clock = (sec: number | null) => sec === null ? '' : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
