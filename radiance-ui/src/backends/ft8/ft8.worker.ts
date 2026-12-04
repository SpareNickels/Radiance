// FT8 decoding runs here so the ~100 ms–1 s decode never blocks the UI thread.
// ft8js = ft8_lib compiled to WebAssembly. It takes exactly one 15 s slot of 12 kHz float audio.

import { decode } from 'ft8js'

const RATE = 12000
const SYM = 1920            // samples per FT8 symbol (0.16 s)
const SPACING = 6.25        // Hz between the 8 tones
// ft8_lib reports dt with a fixed 0.14 s bias; WSJT-X's DT is 0.0 for a signal that starts 0.5 s into the slot.
const DT_SHIFT = 0.14
const DT_NOMINAL = 0.64
// The strongest-tone method under-reads a little (energy lost in GFSK tone transitions);
// calibrated against synthetic slots at known SNR.
const SNR_CAL = 3

export interface WorkerRequest { id: number; samples: Float32Array }
export interface RawDecode { text: string; dt: number; df: number; snr: number | null }
export interface WorkerResult { id: number; decodes: RawDecode[]; ms: number; error?: string }

function tonePower(buf: Float32Array, start: number, freq: number): number {
  // Goertzel at one tone over one symbol (6.25 Hz bins ⇒ tones are orthogonal).
  const w = 2 * Math.PI * freq / RATE
  const coeff = 2 * Math.cos(w)
  let s1 = 0, s2 = 0
  for (let i = 0; i < SYM; i++) {
    const s0 = buf[start + i] + coeff * s1 - s2
    s2 = s1; s1 = s0
  }
  return s1 * s1 + s2 * s2 - coeff * s1 * s2
}

// Noise is read from bins well clear of the signal (GFSK transitions leak into neighboring tone
// bins, so the unused tones are not a clean noise reference). The median ignores other stations.
const NOISE_OFFSETS = [-22, -19, -16, -13, -10, 12, 15, 18, 21, 24, 27, 30]   // in 6.25 Hz bins from the lowest tone

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y)
  return s[s.length >> 1]
}

/** SNR in dB over a 2500 Hz reference bandwidth (the WSJT-X convention), approximate. */
function estimateSnr(buf: Float32Array, dtReported: number, df: number): number | null {
  const start0 = Math.round((dtReported - DT_SHIFT) * RATE)
  let sig = 0, nSig = 0, noise = 0, nNoise = 0
  for (let s = 0; s < 79; s++) {
    const st = start0 + s * SYM
    if (st < 0 || st + SYM > buf.length) continue
    let max = 0
    for (let k = 0; k < 8; k++) max = Math.max(max, tonePower(buf, st, df + k * SPACING))
    sig += max; nSig++
    if (s % 4 === 0) {
      const ps: number[] = []
      for (const o of NOISE_OFFSETS) {
        const f = df + o * SPACING
        if (f > 100 && f < 3300) ps.push(tonePower(buf, st, f))
      }
      if (ps.length >= 4) { noise += median(ps) / Math.LN2; nNoise++ }   // median of exp-distributed power = mean·ln2
    }
  }
  if (nSig < 20 || nNoise < 5) return null
  sig /= nSig; noise /= nNoise
  if (noise <= 0) return null
  const ratio = Math.max(sig - noise, noise * 1e-4) / (noise * (2500 / SPACING))
  return Math.max(-30, Math.min(40, 10 * Math.log10(ratio) + SNR_CAL))
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const { id, samples } = e.data
  const t0 = performance.now()
  try {
    // The decoder reads exactly 15 s; pad or trim defensively.
    const slot = new Float32Array(15 * RATE)
    slot.set(samples.subarray(0, slot.length))
    const rows = await decode(slot)
    const decodes: RawDecode[] = rows
      .filter(r => r.text && !r.text.startsWith('Error ['))
      .map(r => ({
        text: r.text,
        dt: Math.round((r.dt - DT_NOMINAL) * 10) / 10,
        df: Math.round(r.df),
        snr: estimateSnr(slot, r.dt, r.df),
      }))
    ;(self as unknown as Worker).postMessage({ id, decodes, ms: performance.now() - t0 } satisfies WorkerResult)
  } catch (err) {
    ;(self as unknown as Worker).postMessage({
      id, decodes: [], ms: performance.now() - t0, error: err instanceof Error ? err.message : String(err),
    } satisfies WorkerResult)
  }
}
