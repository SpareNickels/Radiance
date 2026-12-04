// The tuning step is UI state shared by the tuner panel (VFO or Kiwi Tuner) and the
// waterfall, which snaps its hover cursor and clicks to it. Whichever panel owns the
// step buttons calls setSharedStep(); the waterfall subscribes.

export let sharedStepHz = 25_000
const listeners = new Set<(hz: number) => void>()

export function subscribeStep(fn: (hz: number) => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** Next frequency on the step grid in a direction (the grid the waterfall snaps to). */
export function stepOnGrid(hz: number, dir: 1 | -1, stepHz = sharedStepHz): number {
  const q = hz / stepHz
  const eps = 1e-6
  const n = dir > 0 ? Math.floor(q + eps) + 1 : Math.ceil(q - eps) - 1
  return n * stepHz
}

export function setSharedStep(hz: number) {
  sharedStepHz = hz
  listeners.forEach(fn => fn(hz))
}
