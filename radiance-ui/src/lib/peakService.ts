// One shared peak finder for everything that wants to know what is on the band (the Peaks list, station labels).
// It listens to the spectrum rows only while at least one user has asked for it, and publishes the steady peaks.

import { create } from 'zustand'
import { useReceiverStore } from '../store/receiverStore'
import { PeakTracker, type Peak } from './peaks'

interface PeakState { peaks: Peak[] }
export const usePeakStore = create<PeakState>(() => ({ peaks: [] }))

const tracker = new PeakTracker()
let users = 0
let stop: (() => void) | null = null

export function setPeakThreshold(db: number) { tracker.threshold = db }

function begin() {
  const unsubRows = useReceiverStore.getState().subscribeWaterfall(line => {
    const hw = useReceiverStore.getState().state.hardware
    const lo = Number.isFinite(line.loHz) ? line.loHz! : hw.hwCenterHz - hw.sampleRateHz / 2
    const hi = Number.isFinite(line.hiHz) ? line.hiHz! : hw.hwCenterHz + hw.sampleRateHz / 2
    tracker.feed(line.dbmBins, lo, hi, line.reset)
  })
  // A different receiver is a different spectrum.
  let host = useReceiverStore.getState().kiwiHost
  const unsubHost = useReceiverStore.subscribe(s => { if (s.kiwiHost !== host) { host = s.kiwiHost; tracker.reset(); usePeakStore.setState({ peaks: [] }) } })
  const timer = setInterval(() => usePeakStore.setState({ peaks: tracker.analyze() }), 250)
  return () => { unsubRows(); unsubHost(); clearInterval(timer); tracker.reset(); usePeakStore.setState({ peaks: [] }) }
}

/** Ask for peaks to be tracked; call the result when you no longer need them. */
export function retainPeaks(): () => void {
  if (users++ === 0) stop = begin()
  let released = false
  return () => { if (released) return; released = true; if (--users === 0) { stop?.(); stop = null } }
}
