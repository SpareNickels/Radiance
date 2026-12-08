// "Seek": find the nearest likely signal above or below the tuned frequency in the spectrum we are
// already receiving. Rows are smoothed over time so noise spikes average out while steady carriers
// and voice channels build up, then anything clearly above the noise floor counts as a candidate.

export interface SeekRow { bins: ArrayLike<number>; loHz: number; hiHz: number }

const SMOOTH = 0.15          // weight of each new row in the running average
const MIN_ABOVE_DB = 6       // a candidate must stand at least this far over the noise floor
const MIN_ROWS = 6           // need a little history before trusting the average

export class SignalSeek {
  private avg: Float32Array | null = null
  private lo = 0
  private hi = 0
  private rows = 0

  /** Feed every waterfall row. A change of window or resolution starts the average over. */
  push(row: SeekRow) {
    const n = row.bins.length
    if (n === 0 || row.hiHz <= row.loHz) return
    if (!this.avg || this.avg.length !== n || row.loHz !== this.lo || row.hiHz !== this.hi) {
      this.avg = Float32Array.from(row.bins as ArrayLike<number>)
      this.lo = row.loHz; this.hi = row.hiHz; this.rows = 1
      return
    }
    const a = this.avg
    for (let i = 0; i < n; i++) {
      const v = row.bins[i]
      if (Number.isFinite(v)) a[i] += (v - a[i]) * SMOOTH
    }
    this.rows++
  }

  get ready() { return this.avg !== null && this.rows >= MIN_ROWS }

  /** Frequencies of the signals currently visible, left to right. */
  candidates(): { hz: number; db: number }[] {
    const a = this.avg
    if (!a || !this.ready) return []
    const n = a.length
    const binHz = (this.hi - this.lo) / n
    const sorted = Float32Array.from(a).sort()
    const floor = sorted[Math.floor(n * 0.4)]                       // the bulk of the band is noise
    const dev = new Float32Array(n)
    for (let i = 0; i < n; i++) dev[i] = Math.abs(a[i] - floor)
    dev.sort()
    const sigma = Math.max(1, dev[Math.floor(n * 0.4)] * 1.4826)
    const thr = floor + Math.max(MIN_ABOVE_DB, 3 * sigma)

    const out: { hz: number; db: number }[] = []
    let i = 0
    while (i < n) {
      if (a[i] < thr) { i++; continue }
      let peak = i, j = i
      while (j < n && a[j] >= thr) { if (a[j] > a[peak]) peak = j; j++ }
      // Center of the cluster's top, not just its single loudest bin: steadier on wide signals.
      const top = a[peak] - 3
      let l = peak, r = peak
      while (l > i && a[l - 1] >= top) l--
      while (r < j - 1 && a[r + 1] >= top) r++
      out.push({ hz: this.lo + ((l + r) / 2 + 0.5) * binHz, db: a[peak] - floor })
      i = j
    }
    return out
  }

  /** The nearest candidate beyond `minGapHz` from `fromHz` in the given direction, or null. */
  next(fromHz: number, dir: 1 | -1, minGapHz: number): number | null {
    const gap = Math.max(minGapHz, (this.hi - this.lo) / Math.max(this.avg?.length ?? 1, 1) * 2)
    let best: number | null = null
    for (const c of this.candidates()) {
      const d = (c.hz - fromHz) * dir
      if (d <= gap) continue
      if (best === null || d < (best - fromHz) * dir) best = c.hz
    }
    return best
  }
}
