import { useEffect, useState } from 'react'
import { hasHost, host, onHostEvent } from '../../lib/host'

const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]

/** In the Radiance app window only: the page zoom (also changed with Ctrl + scroll) with − and +, and a reset to 100% that appears
 *  once it is not 100%. Renders nothing in a browser, which has its own zoom. */
export default function ZoomChip() {
  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    if (!hasHost) return
    let live = true
    host<number>('zoom').then(z => { if (live && typeof z === 'number') setZoom(z) }, () => { })
    const off = onHostEvent((e, v) => { if (e === 'zoom' && typeof v === 'number') setZoom(v) })
    return () => { live = false; off() }
  }, [])
  if (!hasHost) return null
  const set = (v: number) => void host('setZoom', { value: v }).catch(() => { })
  const step = (dir: 1 | -1) => {
    const next = dir > 0 ? STEPS.find(s => s > zoom + 0.005) : [...STEPS].reverse().find(s => s < zoom - 0.005)
    if (next) set(next)
  }
  return (
    <>
      {Math.abs(zoom - 1) >= 0.005 && <button className="bb-btn" title="Back to 100%" onClick={() => void host('resetZoom').catch(() => { })}>Reset</button>}
      <span className="bb-zoom" title="Zoom (Ctrl + scroll also works)">
        <button className="bb-btn bb-icon" aria-label="Zoom out" onClick={() => step(-1)}>−</button>
        <span className="bb-zoom-val">{Math.round(zoom * 100)}%</span>
        <button className="bb-btn bb-icon" aria-label="Zoom in" onClick={() => step(1)}>+</button>
      </span>
    </>
  )
}
