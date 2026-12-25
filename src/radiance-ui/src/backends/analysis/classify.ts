// Works out what kind of signal is being heard, from a few seconds of audio features.
//
// It is rule based: each kind of signal has a few things that give it away (how wide it is, whether it is keyed on and
// off, whether two tones swap places, whether it repeats every 15 seconds on the UTC clock...). Each rule gives a score
// from 0 to 1 and a short reason. The scores are guesses, not probabilities, and the module says so.
//
// Pure functions on plain arrays, so they can be tested without a browser.

export type Kind =
  | 'ft8' | 'ft4' | 'cw' | 'rtty' | 'psk' | 'picture' | 'fax' | 'time' | 'carrier' | 'voice' | 'music' | 'noise'

export interface Guess { kind: Kind; label: string; score: number; why: string; decoder?: 'FT8' | 'FT4' | 'CW' | 'RTTY' | 'PSK31' | 'SSTV' | 'WEFAX' }

export interface NarrowPeak { hz: number; db: number; w6: number; w20: number }

export interface Features {
  binHz: number
  frameRate: number
  /** Average power spectrum (bins 0..N/2) over about a second. */
  avg: Float32Array
  /** Total 300–3000 Hz energy per frame, oldest first, about 3 s. */
  env: Float32Array
  /** Power at the strongest narrow peak's bins per frame, and at the second peak's. */
  peakEnv: Float32Array
  peak2Env: Float32Array | null
  /** Dominant tone (Hz) per frame in 300–3000 Hz, or 0 when there is none. About 4 s. */
  tone: Float32Array
  /** Total energy per 0.1 s over up to 60 s (oldest first), and the UTC time in ms when the newest ended. */
  slow: Float32Array
  slowEndMs: number
  peaks: NarrowPeak[]
}

export interface Measures {
  floorDb: number
  snrDb: number           // signal plus noise over noise, in the 300–3000 Hz band
  bw90: number            // Hz holding 90% of the energy that stands above the noise
  toneHz: number          // the strongest narrow tone, 0 if none
  toneSigmaHz: number     // how much it wandered over a few seconds
  shiftHz: number         // between the two tones of a two-tone signal, 0 if not one
  wpm: number             // morse speed, 0 if not keyed
  syllabic: number        // 0..1, how much the level rises and falls at the rate of speech
  passbandHz: number      // width of the audio the receiver's filter lets through (a CW filter is much narrower than SSB)
}

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x))
const mean = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return a.length ? s / a.length : 0 }
const std = (a: ArrayLike<number>) => { const m = mean(a); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2; return a.length ? Math.sqrt(s / a.length) : 0 }
const pct = (a: ArrayLike<number>, p: number) => { const b = Float32Array.from(a as ArrayLike<number>).sort(); return b.length ? b[Math.min(b.length - 1, Math.floor(p * b.length))] : 0 }
const db = (x: number) => 10 * Math.log10(Math.max(1e-30, x))

function correlation(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length), ma = mean(a), mb = mean(b)
  let sab = 0, saa = 0, sbb = 0
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0
}

function autocorr(a: ArrayLike<number>, lag: number): number {
  const n = a.length - lag
  if (n < 8) return 0
  const m = mean(a); let s = 0, v = 0
  for (let i = 0; i < a.length; i++) v += (a[i] - m) ** 2
  for (let i = 0; i < n; i++) s += (a[i] - m) * (a[i + lag] - m)
  return v > 0 ? s / v * (a.length / n) : 0
}

/** The part of the audio spectrum the receiver actually passes. A narrow filter (CW is 400–800 Hz wide) leaves the rest of
 *  the band empty, and an empty band would pass for a very quiet noise floor, so the noise is measured inside this part only. */
export function passband(avg: Float32Array, binHz: number): { loHz: number; hiHz: number } {
  const lo = Math.max(2, Math.floor(200 / binHz)), hi = Math.min(avg.length - 3, Math.ceil(3600 / binHz))
  const thr = pct(avg.subarray(lo, hi), 0.95) * 1e-3
  let a = lo, b = hi
  while (a < hi && avg[a] < thr) a++
  while (b > a && avg[b] < thr) b--
  if (b - a < 6) { a = lo; b = hi }
  return { loHz: a * binHz, hiHz: b * binHz }
}

/** Narrow peaks of a power spectrum between loHz and hiHz that stand 10 dB or more over the median. */
export function findNarrowPeaks(avg: Float32Array, binHz: number, loHz = 200, hiHz = 3600): { peaks: NarrowPeak[]; floor: number } {
  const lo = Math.max(2, Math.floor(loHz / binHz)), hi = Math.min(avg.length - 3, Math.ceil(hiHz / binHz))
  const floor = pct(avg.subarray(lo, hi), 0.5) || 1e-20
  const found: NarrowPeak[] = []
  for (let i = lo; i <= hi; i++) {
    const v = avg[i]
    if (v < floor * 10 || v < avg[i - 1] || v <= avg[i + 1] || v < avg[i - 2] || v <= avg[i + 2]) continue
    const width = (frac: number) => {
      const t = v * frac
      let l = i, r = i
      while (l > lo && avg[l] > t) l--
      while (r < hi && avg[r] > t) r++
      return (r - l + 1) * binHz
    }
    const a = Math.log(avg[i - 1] + 1e-30), b = Math.log(v + 1e-30), c = Math.log(avg[i + 1] + 1e-30), d = a - 2 * b + c
    const off = d === 0 ? 0 : clamp(0.5 * (a - c) / d, -0.5, 0.5)
    found.push({ hz: (i + off) * binHz, db: db(v / floor), w6: width(0.25), w20: width(0.01) })
  }
  found.sort((x, y) => y.db - x.db)
  const out: NarrowPeak[] = []
  for (const p of found) if (!out.some(q => Math.abs(q.hz - p.hz) < 4 * binHz)) out.push(p)
  return { peaks: out.slice(0, 8), floor }
}

/** Bandwidth holding the middle 90% of what stands above the noise, and how much stands there. */
function occupied(avg: Float32Array, binHz: number, floor: number, loHz = 200, hiHz = 3800): { bw90: number; excess: number } {
  const lo = Math.floor(loHz / binHz), hi = Math.min(avg.length - 1, Math.ceil(hiHz / binHz))
  let total = 0
  const ex = new Float64Array(hi - lo + 1)
  for (let i = lo; i <= hi; i++) { ex[i - lo] = Math.max(0, avg[i] - floor * 3); total += ex[i - lo] }
  if (total <= 0) return { bw90: 0, excess: 0 }
  let acc = 0, a = 0, b = hi - lo
  for (let i = 0; i < ex.length; i++) { acc += ex[i]; if (acc >= 0.05 * total) { a = i; break } }
  acc = 0
  for (let i = ex.length - 1; i >= 0; i--) { acc += ex[i]; if (acc >= 0.05 * total) { b = i; break } }
  return { bw90: Math.max(binHz, (b - a) * binHz), excess: total }
}

/** How "plateau-shaped" the energy above the noise is: a band of fairly even level with steep sides, like a picture signal
 *  (SSTV or fax), where the tone dwells on every gray level so the spectrum fills in evenly. Speech and music slope and wander. */
export function plateau(avg: Float32Array, binHz: number, floor: number, loHz: number, hiHz: number): { loHz: number; hiHz: number; cv: number; share: number; edgeDb: number } {
  const lo = Math.floor(loHz / binHz), hi = Math.min(avg.length - 3, Math.ceil(hiHz / binHz))
  const ex = new Float64Array(hi - lo + 1)
  for (let i = lo; i <= hi; i++) ex[i - lo] = Math.max(0, (avg[i - 1] + avg[i] + avg[i + 1]) / 3 - floor * 3)
  let total = 0; for (const v of ex) total += v
  if (total <= 0) return { loHz: 0, hiHz: 0, cv: 9, share: 0, edgeDb: 0 }
  let acc = 0, a = 0, b = ex.length - 1
  for (let i = 0; i < ex.length; i++) { acc += ex[i]; if (acc >= 0.04 * total) { a = i; break } }
  acc = 0
  for (let i = ex.length - 1; i >= 0; i--) { acc += ex[i]; if (acc >= 0.04 * total) { b = i; break } }
  const inner = ex.subarray(a, b + 1), m = mean(inner)
  let inShare = 0; for (const v of inner) inShare += v
  // How sharply it ends: the level just outside each side against the level inside. Filtered noise slopes away instead.
  let inMean = 0; for (let i = lo + a; i <= lo + b; i++) inMean += avg[i]; inMean /= Math.max(1, b - a + 1)
  const side = (from: number, to: number) => { let t = 0, c = 0; for (let i = Math.max(2, from); i <= Math.min(avg.length - 3, to); i++) { t += avg[i]; c++ } return c > 2 ? t / c : 0 }
  const l = lo + a, r = lo + b, w = Math.round(150 / binHz), g = Math.round(60 / binHz)
  const sides = [side(l - g - w, l - g), side(r + g, r + g + w)].filter(v => v > 0)
  const edgeDb = sides.length ? Math.min(...sides.map(v => 10 * Math.log10(inMean / v))) : 0
  return { loHz: (lo + a) * binHz, hiHz: (lo + b) * binHz, cv: m > 0 ? std(inner) / m : 9, share: inShare / total, edgeDb }
}

/** Share of the level's movement that happens at the pace of speech (3–8 Hz). */
function syllabicShare(env: Float32Array, frameRate: number): number {
  const n = env.length
  if (n < frameRate * 1.5) return 0
  let hi = 0; for (let i = 0; i < n; i++) if (env[i] > hi) hi = env[i]
  const e = Float32Array.from(env, v => Math.log(Math.max(v, hi * 1e-3) + 1e-20)), m = mean(e)       // pauses with no noise at all must not dominate the swings
  let band = 0, all = 0
  for (let f = 0.7; f <= 20; f += 0.35) {
    let re = 0, im = 0
    for (let i = 0; i < n; i++) { const ph = 2 * Math.PI * f * i / frameRate, x = e[i] - m; re += x * Math.cos(ph); im += x * Math.sin(ph) }
    const p = re * re + im * im
    all += p
    if (f >= 3 && f <= 8) band += p
  }
  return all > 0 ? band / all : 0
}

interface Keying { score: number; wpm: number; duty: number }

/** Is a power series switched on and off the way morse is? */
function keying(series: Float32Array, frameRate: number): Keying {
  const lo = pct(series, 0.1), hi = pct(series, 0.9)
  if (!(hi > lo * 6)) return { score: 0, wpm: 0, duty: 1 }          // never really off: not keyed
  const thr = 0.3 * hi, on: boolean[] = []      // about halfway up in amplitude, so the analysis window doesn't stretch the marks
  let state = false
  for (const v of series) { if (!state && v > thr * 1.2) state = true; else if (state && v < thr / 1.2) state = false; on.push(state) }
  const ons: number[] = [], offs: number[] = []
  let run = 1
  for (let i = 1; i < on.length; i++) {
    if (on[i] === on[i - 1]) run++
    else { (on[i - 1] ? ons : offs).push(run / frameRate); run = 1 }
  }
  const duty = on.filter(Boolean).length / on.length
  if (ons.length < 4) return { score: 0, wpm: 0, duty }
  const s = Float32Array.from(ons).sort()
  const q = Math.max(1, Math.floor(s.length / 3))
  const dot = mean(s.subarray(0, q)), dash = mean(s.subarray(s.length - q))
  const ratio = dash / Math.max(1e-3, dot)
  // Morse: dashes about three dots long, dots between 30 and 200 ms (6 to 40 wpm), on part of the time.
  let score = clamp(1 - Math.abs(ratio - 3) / 2.2) * (dot >= 0.025 && dot <= 0.25 ? 1 : 0.3) * (duty > 0.08 && duty < 0.8 ? 1 : 0.3)
  if (ratio < 1.6) score *= 0.4                                       // all the same length: more like on-off keyed data
  return { score, wpm: Math.round(1.2 / Math.max(0.02, dot)), duty }
}

/** Average energy by position inside a repeating period; how deep the dip is, and where (seconds into the period). */
function periodicDip(slow: Float32Array, endMs: number, periodSec: number): { depth: number; dipAt: number; covered: number } {
  const per = Math.round(periodSec * 10), bins = new Float64Array(per), cnt = new Float64Array(per)
  const startMs = endMs - slow.length * 100
  for (let i = 0; i < slow.length; i++) {
    const t = (startMs + i * 100 + 50) / 1000
    const k = Math.floor(((t % periodSec) + periodSec) % periodSec * 10) % per
    bins[k] += slow[i]; cnt[k]++
  }
  let mn = Infinity, mx = 0, at = 0
  const sm = new Float64Array(per)
  for (let k = 0; k < per; k++) if (cnt[k] > 0) sm[k] = bins[k] / cnt[k]
  for (let k = 0; k < per; k++) {                                     // a short smoothing window: the gap is a second or two wide
    let s = 0, c = 0
    for (let d = -5; d <= 5; d++) { const j = (k + d + per) % per; if (cnt[j] > 0) { s += sm[j]; c++ } }
    if (c >= 8) { const v = s / c; if (v < mn) { mn = v; at = k } if (v > mx) mx = v }
  }
  return { depth: mx > 0 && mn < Infinity ? (mx - mn) / (mx + mn) : 0, dipAt: at / 10, covered: slow.length / (periodSec * 10) }
}

/** The strongest repeat period in the slow level trace (0.5 to 30 s), if there is a convincing one. */
export function findPeriod(slow: Float32Array): { sec: number; strength: number } | null {
  if (slow.length < 80) return null
  const x = Float32Array.from(slow, v => Math.log(v + 1e-20))
  const m = mean(x)
  for (let i = 0; i < x.length; i++) x[i] -= m
  let v0 = 0
  for (let i = 0; i < x.length; i++) v0 += x[i] * x[i]
  if (v0 <= 0) return null
  const maxLag = Math.min(300, Math.floor(x.length / 2))
  const ac = new Float32Array(maxLag + 1)
  for (let lag = 3; lag <= maxLag; lag++) { let s = 0; for (let i = 0; i + lag < x.length; i++) s += x[i] * x[i + lag]; ac[lag] = s / v0 * (x.length / (x.length - lag)) }
  let best = 0
  for (let lag = 5; lag < maxLag; lag++) if (ac[lag] > ac[lag - 1] && ac[lag] >= ac[lag + 1] && ac[lag] > (ac[best] || 0.25)) best = lag
  return best ? { sec: best / 10, strength: clamp(ac[best]) } : null
}

export function classify(f: Features): { guesses: Guess[]; measures: Measures } {
  const { binHz, frameRate, peaks } = f
  // The quiet fifth of the band is the noise floor (the median would be inflated by a wide signal like speech).
  // ...measured inside the part of the audio the receiver passes: a narrow CW filter leaves the rest of the band empty.
  const pb = passband(f.avg, binHz)
  const b0 = Math.floor(Math.max(300, pb.loHz) / binHz), b1 = Math.max(b0 + 4, Math.ceil(Math.min(3000, pb.hiHz) / binHz))
  const floor = (pct(f.avg.subarray(b0, b1), 0.2) || 1e-20) * 1.1
  const occ = occupied(f.avg, binHz, floor, pb.loHz, pb.hiHz)
  const nBand = b1 - b0
  let sum = 0
  for (let i = b0; i < b1; i++) sum += f.avg[i]
  const wide = pb.hiHz - pb.loHz >= 1500                // a narrow filter cannot pass voice, music or pictures
  const snr = db(Math.max(1e-3, sum / (floor * nBand) - 1))
  const syl = syllabicShare(f.env, frameRate)
  const top = peaks[0]
  const tonePart = Array.from(f.tone).filter(x => x > 0)
  const toneFrac = f.tone.length ? tonePart.length / f.tone.length : 0
  const measures: Measures = {
    floorDb: db(floor), snrDb: snr, bw90: occ.bw90, toneHz: top?.hz ?? 0, toneSigmaHz: tonePart.length > 8 ? std(tonePart) : 0,
    shiftHz: 0, wpm: 0, syllabic: syl, passbandHz: Math.round(pb.hiHz - pb.loHz),
  }
  // How much of the audio energy sits in the strongest narrow peak: high for a lone tone, low for speech or music with a loud harmonic.
  const share = f.peakEnv.length ? mean(f.peakEnv) / Math.max(1e-20, mean(f.env)) : 0
  const lone = share > 0.3
  const out: Guess[] = []
  const add = (g: Guess) => { if (g.score > 0.12) out.push({ ...g, score: clamp(g.score) }) }

  const quiet = snr < 3 && peaks.length === 0
  if (quiet) { return { guesses: [{ kind: 'noise', label: 'Nothing but noise', score: 0.9, why: 'No signal standing out of the noise in the audio.' }], measures } }

  // CW: one narrow tone, switched on and off like morse.
  if (top && top.w6 <= 80 && lone) {
    const k = keying(f.peakEnv, frameRate)
    if (k.score > 0.3) measures.wpm = k.wpm
    add({ kind: 'cw', label: 'Morse code (CW)', decoder: 'CW', score: k.score * clamp(top.db / 15, 0.4, 1),
          why: `One narrow tone at ${Math.round(top.hz)} Hz switched on and off${k.wpm ? `, about ${k.wpm} wpm` : ''}.` })
  }

  // RTTY: two tones a standard shift apart that swap places.
  if (peaks.length >= 2) {
    const [a, b] = peaks, shift = Math.abs(a.hz - b.hz)
    const std_ = [170, 425, 450, 850].find(s => Math.abs(shift - s) <= Math.max(14, s * 0.06))
    if (std_ && Math.abs(a.db - b.db) < 14 && a.w6 < 90 && b.w6 < 90) {
      const c = f.peak2Env ? correlation(f.peakEnv, f.peak2Env) : 0
      measures.shiftHz = Math.round(shift)
      add({ kind: 'rtty', label: 'Radioteletype (RTTY)', decoder: 'RTTY', score: 0.35 + clamp(-c * 1.2, 0, 0.6),
            why: `Two tones ${Math.round(shift)} Hz apart${c < -0.2 ? ' that take turns' : ''}: a standard RTTY shift.` })
    }
  }

  // FT8 / FT4: several narrow signals that all stop and start on the clock.
  const narrow = peaks.filter(p => p.w6 >= 15 && p.w6 <= 130 && p.w20 <= 220)
  if (narrow.length >= 1 && f.slow.length >= 150) {
    const dips = { ft8: periodicDip(f.slow, f.slowEndMs, 15), ft4: periodicDip(f.slow, f.slowEndMs, 7.5) }
    // An FT4 trace repeats every 7.5 s, so it also repeats every 15 s; an FT8 trace folded at 7.5 s shows only half the dip.
    const fourish = dips.ft4.depth > 0.2 && dips.ft4.depth >= 0.75 * dips.ft8.depth
    for (const [kind, label, period, decoder] of [['ft8', 'FT8', 15, 'FT8'], ['ft4', 'FT4', 7.5, 'FT4']] as const) {
      const d = dips[kind]
      const phase = ((d.dipAt % period) + period) % period
      const nearEdge = Math.min(phase, period - phase) <= 1.8 || Math.abs(phase - period / 2) <= 0.01      // gap sits on a slot boundary
      const need = Math.min(1, d.covered * 0.6 + 0.4)
      const mode = (kind === 'ft8') === fourish ? 0.3 : 1                                                   // the one the folding favours
      add({ kind, label, decoder, score: clamp((d.depth - 0.2) * 3) * (nearEdge ? 1 : 0.25) * need * clamp(narrow.length / 3, 0.5, 1) * mode,
            why: `Narrow signals${narrow.length > 1 ? ` (${narrow.length} of them)` : ''} that pause together on the ${period} s UTC slots.` })
    }
  } else if (narrow.length >= 2) {
    add({ kind: 'ft8', label: 'FT8 or FT4', decoder: 'FT8', score: 0.2, why: 'Several narrow signals. Need about 30 seconds of audio to check the timing.' })
  }

  // PSK31: a steady, narrow carrier with close sidebands, not keyed.
  if (top && top.w20 > 90 && top.w20 <= 220 && top.w6 <= 110 && !(peaks[1] && peaks[1].db > top.db - 12 && peaks[1].w6 < 90)) {
    const k = keying(f.peakEnv, frameRate)
    if (k.score < 0.2) add({ kind: 'psk', label: 'PSK31 (or similar narrow digital)', decoder: 'PSK31',
                              score: 0.3 + clamp((top.db - 12) / 40, 0, 0.3), why: `A steady narrow signal about ${Math.round(top.w20)} Hz wide.` })
  }

  // Pictures: one tone that keeps sweeping across 1100–2300 Hz.
  if (toneFrac > 0.7 && measures.toneSigmaHz > 150 && tonePart.filter(x => x >= 1000 && x <= 2500).length > tonePart.length * 0.7) {
    const ac = Math.max(...[0.45, 0.5, 0.55].map(s => autocorr(f.tone, Math.round(s * frameRate))))
    add({ kind: 'fax', label: 'Weather fax (radiofax)', decoder: 'WEFAX', score: 0.3 + clamp(ac, 0, 0.5), why: 'A tone sweeping between 1500 and 2300 Hz about twice a second.' })
    add({ kind: 'picture', label: 'Slow-scan TV (SSTV)', decoder: 'SSTV', score: 0.35 + clamp(measures.toneSigmaHz / 1500, 0, 0.3), why: 'One tone sweeping across 1100–2300 Hz.' })
  }

  // Time signal: a tick, or a pulse of a tone, once a second.
  {
    const lag = Math.round(frameRate)
    const acEnv = Math.max(...[-2, -1, 0, 1, 2].map(d => autocorr(f.env, lag + d)))
    const slowLog = f.slow.length >= 200 ? Float32Array.from(f.slow, v => Math.log(v + 1e-20)) : null     // a minute of it: steadier than four seconds
    // Only counts when the one-second lag stands out from its neighbors: keyed data repeats at every lag, a clock does not.
    const acSlow = slowLog ? Math.max(0, Math.max(autocorr(slowLog, 9), autocorr(slowLog, 10), autocorr(slowLog, 11)) - Math.max(autocorr(slowLog, 5), autocorr(slowLog, 15), 0)) * 1.4 : 0
    const ac = Math.max(acEnv, acSlow * 0.9)
    let hi = 0, hot = 0
    for (const v of f.env) if (v > hi) hi = v
    for (const v of f.env) if (v > hi * 0.3) hot++
    const gatedTone = !!top && top.w6 <= 80 && lone       // a carrier or tone that is keyed once a second (DCF77, JJY, WWVB style)
    if (ac > 0.35 && syl < 0.5 && (hot / f.env.length < 0.3 || gatedTone)) add({ kind: 'time', label: 'Time signal', score: clamp(ac * 1.2), why: 'Short ticks or pulses once a second.' })
  }

  // Pictures (SSTV, fax): a band of even level about a kilohertz wide that stays put, because the tone visits every gray level.
  if (wide && snr >= 6 && !(lone && top && top.w6 <= 80)) {
    const pl = plateau(f.avg, binHz, floor, pb.loHz, pb.hiHz), bw = pl.hiHz - pl.loHz
    const envCv = std(f.env) / Math.max(1e-20, mean(f.env))
    const twoTone = peaks.length >= 2 && peaks[1].db > peaks[0].db - 14 && peaks[0].w6 < 90 && peaks[1].w6 < 90   // RTTY-like, handled above
    if (bw >= 500 && bw <= 1300 && pl.share > 0.85 && pl.edgeDb >= 8 && envCv < 0.3 && !twoTone) {
      const fit = 0.5 + 0.2 * clamp((0.3 - envCv) / 0.3) + 0.1 * clamp(1 - Math.abs(bw - 850) / 450)
      add({ kind: 'picture', label: 'Picture signal (SSTV)', decoder: 'SSTV', score: fit,
            why: `A steady band ${Math.round(pl.loHz)}–${Math.round(pl.hiHz)} Hz of even level, like a picture being sent.` })
      add({ kind: 'fax', label: 'Weather fax (radiofax)', decoder: 'WEFAX', score: fit * 0.85,
            why: `A steady band ${Math.round(pl.loHz)}–${Math.round(pl.hiHz)} Hz of even level. Fax uses 1500–2300 Hz.` })
    }
  }

  // A steady tone with nothing else.
  if (top && top.w6 <= 55 && top.w20 <= 90 && toneFrac > 0.8 && measures.toneSigmaHz < 12 && std(f.env) / Math.max(1e-20, mean(f.env)) < 0.25)
    add({ kind: 'carrier', label: 'Steady tone or carrier', score: 0.55 + clamp(top.db / 80, 0, 0.3), why: `An unchanging tone at ${Math.round(top.hz)} Hz.` })

  // Voice and music: wide, and changing at the pace of speech or not.
  if (wide && occ.bw90 >= 900 && snr >= 3) {
    const keyed = (top && top.w6 <= 80 && lone ? keying(f.peakEnv, frameRate).score : 0) > 0.4
    if (!keyed) {
      add({ kind: 'voice', label: 'Voice', score: clamp(syl * 2.4) * clamp(occ.bw90 / 1800, 0.5, 1) * (narrow.length >= 3 ? 0.5 : 1),
            why: `Level rises and falls at the pace of speech, ${Math.round(occ.bw90 / 100) * 100} Hz wide.` })
      add({ kind: 'music', label: 'Music or other broadband audio', score: occ.bw90 >= 2200 ? clamp(0.7 - syl * 1.6) * 0.8 : 0,
            why: `Wide (${Math.round(occ.bw90 / 100) * 100} Hz) and steady rather than speech-like.` })
    }
  }

  out.sort((a, b) => b.score - a.score)
  if (out.length === 0) out.push({ kind: 'noise', label: 'Not sure', score: 0.3, why: 'There is a signal, but it does not match anything this knows.' })
  return { guesses: out.slice(0, 4), measures }
}
