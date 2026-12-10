// Per-protocol constants and the SNR estimate for decoded FT8 / FT4 signals.
// Pure functions (no worker or DOM), so the same code runs in tests under Node.

export type Ft8Mode = 'ft8' | 'ft4'

export const RATE = 12000

export interface Protocol {
  slotSec:    number     // length of one transmit slot
  sym:        number     // samples per symbol
  spacing:    number     // Hz between tones (= 1 / symbol time)
  tones:      number
  firstSym:   number     // first / last+1 symbol that carries signal (FT4 has a ramp symbol at each end)
  lastSym:    number
  // The decoder reports dt with a fixed bias; WSJT-X's DT is 0.0 for a signal that starts 0.5 s into the slot.
  dtShift:    number     // reported dt minus the true start of symbol 0
  dtNominal:  number     // reported dt of a signal starting 0.5 s into the slot
  snrCal:     number     // dB; the strongest-tone method under-reads a little (GFSK energy lost between tones);
                         // set against synthetic slots of known SNR (tools/ft8wasm/test.mjs checks it stays within 3 dB)
  noiseBins:  number[]   // places to read noise, in tone spacings from the lowest tone, well clear of the signal
}

export const PROTOCOLS: Record<Ft8Mode, Protocol> = {
  ft8: {
    slotSec: 15, sym: 1920, spacing: 6.25, tones: 8, firstSym: 0, lastSym: 79,
    dtShift: 0.14, dtNominal: 0.64, snrCal: 1,
    noiseBins: [-22, -19, -16, -13, -10, 12, 15, 18, 21, 24, 27, 30],
  },
  ft4: {
    slotSec: 7.5, sym: 576, spacing: 12000 / 576, tones: 4, firstSym: 1, lastSym: 104,
    dtShift: 0.04, dtNominal: 0.54, snrCal: 2.3,
    noiseBins: [-12, -10, -8, -6, -5, 6, 8, 10, 12, 14, 16, 18],
  },
}

function tonePower(buf: Float32Array, start: number, freq: number, sym: number): number {
  // Goertzel at one tone over one symbol (the tone spacing is 1 / symbol time, so tones are orthogonal).
  const w = 2 * Math.PI * freq / RATE
  const coeff = 2 * Math.cos(w)
  let s1 = 0, s2 = 0
  for (let i = 0; i < sym; i++) {
    const s0 = buf[start + i] + coeff * s1 - s2
    s2 = s1; s1 = s0
  }
  return s1 * s1 + s2 * s2 - coeff * s1 * s2
}

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y)
  return s[s.length >> 1]
}

/**
 * SNR in dB over a 2500 Hz reference bandwidth (the WSJT-X convention), approximate.
 * Noise is read from bins well clear of the signal (GFSK transitions leak into the neighboring
 * tone bins, so the unused tones are not a clean noise reference). The median ignores other stations.
 */
export function estimateSnr(p: Protocol, buf: Float32Array, dtReported: number, df: number): number | null {
  const start0 = Math.round((dtReported - p.dtShift) * RATE)
  let sig = 0, nSig = 0, noise = 0, nNoise = 0
  for (let s = p.firstSym; s < p.lastSym; s++) {
    const st = start0 + s * p.sym
    if (st < 0 || st + p.sym > buf.length) continue
    let max = 0
    for (let k = 0; k < p.tones; k++) max = Math.max(max, tonePower(buf, st, df + k * p.spacing, p.sym))
    sig += max; nSig++
    if (s % 4 === 0) {
      const ps: number[] = []
      for (const o of p.noiseBins) {
        const f = df + o * p.spacing
        if (f > 100 && f < 3300) ps.push(tonePower(buf, st, f, p.sym))
      }
      if (ps.length >= 4) { noise += median(ps) / Math.LN2; nNoise++ }   // median of exp-distributed power = mean·ln2
    }
  }
  if (nSig < 20 || nNoise < 5) return null
  sig /= nSig; noise /= nNoise
  if (noise <= 0) return null
  const ratio = Math.max(sig - noise, noise * 1e-4) / (noise * (2500 / p.spacing))
  return Math.max(-30, Math.min(40, 10 * Math.log10(ratio) + p.snrCal))
}
