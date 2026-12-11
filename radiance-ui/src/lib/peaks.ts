// Finds the signals standing out of the noise in a stream of spectrum rows.
//
// Rows are smoothed over time, the noise floor is estimated from the quietest part of each stretch of the spectrum,
// and anything standing well above it is a peak. A peak counts once it has been seen for about a second, so a
// passing burst doesn't flicker in and out of the list.

export interface Peak {
  hz:      number
  snrDb:   number     // above the local noise floor
  levelDb: number     // the row's own units (dBm on a Kiwi)
  widthHz: number     // width 6 dB down from the top
  seconds: number     // how long it has been there
}

interface Track { hz: number; snr: number; level: number; width: number; hits: number; first: number; seen: number }

const median = (a: Float32Array) => { const b = Float32Array.from(a).sort(); return b[b.length >> 1] }

export class PeakTracker {
  /** How far above the floor a signal must stand, in dB. */
  threshold = 8
  private avg: Float32Array | null = null
  private lo = 0
  private hi = 0
  private tracks: Track[] = []

  reset() { this.avg = null; this.tracks = [] }

  /** Add one spectrum row covering [lo, hi] Hz. */
  feed(bins: ArrayLike<number>, lo: number, hi: number, reset = false) {
    const n = bins.length
    if (reset || !this.avg || this.avg.length !== n || lo !== this.lo || hi !== this.hi) {
      this.avg = Float32Array.from(bins as ArrayLike<number>); this.lo = lo; this.hi = hi; this.tracks = []
      return
    }
    const a = this.avg, k = 0.2
    for (let i = 0; i < n; i++) { const v = bins[i]; if (Number.isFinite(v)) a[i] += (v - a[i]) * k }
  }

  /** Noise floor per bin: the median of each block, joined by straight lines. */
  private floor(a: Float32Array): Float32Array {
    const n = a.length, w = Math.max(16, n >> 4), blocks = Math.ceil(n / w)
    const centers: number[] = [], vals: number[] = []
    for (let b = 0; b < blocks; b++) {
      const s = b * w, e = Math.min(n, s + w)
      centers.push((s + e - 1) / 2); vals.push(median(a.subarray(s, e)))
    }
    const out = new Float32Array(n)
    let j = 0
    for (let i = 0; i < n; i++) {
      while (j < blocks - 2 && i > centers[j + 1]) j++
      const c0 = centers[j], c1 = centers[Math.min(j + 1, blocks - 1)]
      const t = c1 === c0 ? 0 : Math.max(0, Math.min(1, (i - c0) / (c1 - c0)))
      out[i] = vals[j] + (vals[Math.min(j + 1, blocks - 1)] - vals[j]) * t
    }
    return out
  }

  /** Look at the smoothed spectrum now; returns the steady peaks, strongest first. */
  analyze(now = performance.now()): Peak[] {
    const a = this.avg
    if (!a || a.length < 32 || !(this.hi > this.lo)) return []
    const n = a.length, binHz = (this.hi - this.lo) / (n - 1), fl = this.floor(a)
    const half = Math.max(2, Math.round(n / 512))
    const found: { hz: number; snr: number; level: number; width: number }[] = []
    for (let i = half; i < n - half; i++) {
      const v = a[i], snr = v - fl[i]
      if (snr < this.threshold) continue
      let top = true
      for (let d = 1; d <= half && top; d++) if (a[i - d] > v || a[i + d] >= v) top = false
      if (!top) continue
      let l = i, r = i
      while (l > 0 && a[l] > v - 6) l--
      while (r < n - 1 && a[r] > v - 6) r++
      const den = a[i - 1] - 2 * v + a[i + 1], off = den < 0 ? 0.5 * (a[i - 1] - a[i + 1]) / den : 0   // parabola through the top
      found.push({ hz: this.lo + (i + off) * binHz, snr, level: v, width: Math.max(binHz, (r - l) * binHz) })
    }
    // Merge neighbors: one wide signal can have several tops.
    const merged: typeof found = []
    for (const p of found.sort((x, y) => y.snr - x.snr))
      if (!merged.some(m => Math.abs(m.hz - p.hz) < Math.max(m.width, p.width) * 0.6)) merged.push(p)

    for (const p of merged) {
      const tol = Math.max(binHz * 2, p.width * 0.5)
      const t = this.tracks.find(x => Math.abs(x.hz - p.hz) <= tol)
      if (t) { t.hz += (p.hz - t.hz) * 0.5; t.snr += (p.snr - t.snr) * 0.5; t.level = p.level; t.width = p.width; t.hits++; t.seen = now }
      else this.tracks.push({ hz: p.hz, snr: p.snr, level: p.level, width: p.width, hits: 1, first: now, seen: now })
    }
    this.tracks = this.tracks.filter(t => now - t.seen < 4000)
    return this.tracks
      .filter(t => t.hits >= 4 && now - t.seen < 1500)
      .sort((x, y) => y.snr - x.snr).slice(0, 60)
      .map(t => ({ hz: t.hz, snrDb: t.snr, levelDb: t.level, widthHz: t.width, seconds: (now - t.first) / 1000 }))
  }
}

import { bandAt } from './bands'
import type { DemodMode } from '../types/radio'

/** A mode to listen to a signal in, from the band's habit and how wide it is; undefined means keep the current mode. */
export function suggestMode(hz: number, widthHz: number): DemodMode | undefined {
  const band = bandAt(hz / 1000)
  if (band?.kind === 'bcast' || band?.kind === 'time') return 'AM'
  if (band?.kind === 'ham') return widthHz < 400 ? 'CW' : hz < 10e6 ? 'LSB' : 'USB'
  return widthHz > 6000 ? 'AM' : undefined
}

export function describeWidth(widthHz: number): string {
  if (widthHz < 150) return 'carrier'
  if (widthHz < 600) return 'narrow'
  if (widthHz < 4500) return 'voice-width'
  if (widthHz < 12000) return 'broadcast-width'
  return 'wide'
}
