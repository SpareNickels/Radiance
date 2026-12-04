// Synthetic signal generators for exercising the decoders without a radio.
export const RATE = 12000

let seed = 12345
export function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 }
export function gauss() { return Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()) }

export function addNoise(x: Float32Array, sigma: number) { for (let i = 0; i < x.length; i++) x[i] += gauss() * sigma }

export function feed(dec: { push(s: Float32Array, r: number): void }, x: Float32Array, chunk = 480) {
  for (let i = 0; i < x.length; i += chunk) dec.push(x.subarray(i, Math.min(x.length, i + chunk)), RATE)
}

const MORSE: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..',
  M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-',
  Y: '-.--', Z: '--..', '0': '-----', '1': '.----', '2': '..---', '3': '...--', '4': '....-', '5': '.....', '6': '-....',
  '7': '--...', '8': '---..', '9': '----.', '/': '-..-.', '?': '..--..', '.': '.-.-.-', ',': '--..--',
}

/** Keyed tone with raised-cosine edges (5 ms) so it doesn't click. */
export function morse(text: string, wpm: number, toneHz: number, amp = 0.3, lead = 1.0): Float32Array {
  const dit = Math.round(RATE * 1.2 / wpm)
  const on: [boolean, number][] = []
  on.push([false, Math.round(RATE * lead)])
  const words = text.toUpperCase().split(' ')
  words.forEach((w, wi) => {
    [...w].forEach((ch, ci) => {
      [...(MORSE[ch] ?? '')].forEach((e, ei) => {
        on.push([true, e === '.' ? dit : 3 * dit])
        if (ei < MORSE[ch].length - 1) on.push([false, dit])
      })
      if (ci < w.length - 1) on.push([false, 3 * dit])
    })
    if (wi < words.length - 1) on.push([false, 7 * dit])
  })
  on.push([false, Math.round(RATE * 1.5)])
  const total = on.reduce((a, [, n]) => a + n, 0)
  const env = new Float32Array(total)
  let p = 0
  for (const [k, n] of on) { if (k) for (let i = 0; i < n; i++) env[p + i] = 1; p += n }
  // smooth edges
  const sm = new Float32Array(total), L = Math.round(RATE * 0.005)
  let acc = 0
  for (let i = 0; i < total; i++) { acc += env[i] - (i >= L ? env[i - L] : 0); sm[i] = acc / L }
  const out = new Float32Array(total)
  for (let i = 0; i < total; i++) out[i] = amp * sm[i] * Math.sin(2 * Math.PI * toneHz * i / RATE)
  return out
}

// ---- RTTY ----
const LT = ['', 'E', '\n', 'A', ' ', 'S', 'I', 'U', '\r', 'D', 'R', 'J', 'N', 'F', 'C', 'K', 'T', 'Z', 'L', 'W', 'H', 'Y', 'P', 'Q', 'O', 'B', 'G', '', 'M', 'X', 'V', '']
const FG = ['', '3', '\n', '-', ' ', '', '8', '7', '\r', '$', '4', "'", ',', '!', ':', '(', '5', '"', ')', '2', '#', '6', '0', '1', '9', '?', '&', '', '.', '/', ';', '']

export function rtty(text: string, markHz: number, shift = 170, amp = 0.3, baud = 45.45, lead = 1.0): Float32Array {
  const bit = RATE / baud
  const seq: number[] = []           // 1 = mark, 0 = space, one entry per bit period (may be 1.5 stop bits ⇒ expanded below)
  const frames: number[][] = []
  let figs = false
  const sendCode = (c: number) => frames.push([0, ...[0, 1, 2, 3, 4].map(k => (c >> k) & 1), 1])
  sendCode(31)
  for (const ch of text.toUpperCase()) {
    const li = LT.indexOf(ch), fi = FG.indexOf(ch)
    if (li > 0 && !(figs && fi > 0)) { if (figs) { sendCode(31); figs = false } sendCode(li) }
    else if (fi > 0) { if (!figs) { sendCode(27); figs = true } sendCode(fi) }
  }
  const leadN = Math.round(RATE * lead)
  const total = leadN + Math.ceil(frames.length * 7.5 * bit) + Math.round(RATE * 3.0)
  const f = new Float32Array(total)
  f.fill(1)                                     // mark (idle)
  let pos = leadN
  for (const fr of frames) {
    for (let k = 0; k < 7; k++) {
      const a = Math.round(pos + k * bit), b = Math.round(pos + (k + 1) * bit)
      for (let i = a; i < b; i++) f[i] = fr[k]
    }
    pos += 7.5 * bit                            // 1.5 stop bits
  }
  void seq
  const out = new Float32Array(total)
  let ph = 0
  for (let i = 0; i < total; i++) {
    ph += 2 * Math.PI * (f[i] ? markHz : markHz - shift) / RATE
    out[i] = amp * Math.sin(ph)
  }
  return out
}

// ---- PSK31 ----
import { VARICODE_ENCODE } from '../../src/backends/modes/varicode.ts'

export function psk31(text: string, carrierHz: number, amp = 0.3, lead = 1.5): Float32Array {
  const T = RATE / 31.25
  let bits = '0'.repeat(96)
  for (const ch of text) bits += (VARICODE_ENCODE.get(ch.charCodeAt(0)) ?? '') + '00'
  bits += '0'.repeat(64)
  const leadN = Math.round(RATE * lead)
  const total = leadN + Math.ceil(bits.length * T) + Math.round(RATE * 1.0)
  const out = new Float32Array(total)
  let sign = 1
  for (let i = 0; i < total; i++) {
    const t = i - leadN
    if (t < 0) continue
    const n = Math.floor(t / T)
    if (n >= bits.length) { out[i] = amp * sign * Math.sin(2 * Math.PI * carrierHz * i / RATE); continue }
    const frac = (t - n * T) / T
    const flip = bits[n] === '0'
    const next = flip ? -sign : sign
    const a = flip ? sign * (1 + Math.cos(Math.PI * frac)) / 2 + next * (1 - Math.cos(Math.PI * frac)) / 2 : sign
    out[i] = amp * a * Math.sin(2 * Math.PI * carrierHz * i / RATE)
    if (t + 1 >= (n + 1) * T) sign = next
  }
  return out
}

// ---- FM-subcarrier image modes ----
/** Continuous-phase FM from a per-sample frequency array. */
export function fmFromFreq(freq: Float32Array, amp = 0.3): Float32Array {
  const out = new Float32Array(freq.length)
  let ph = 0
  for (let i = 0; i < freq.length; i++) { ph += 2 * Math.PI * freq[i] / RATE; out[i] = amp * Math.sin(ph) }
  return out
}

/** WEFAX: start tone, phasing lines (white pulse 2.5 %), then `img(x01, y)` luminance 0..1 for `lines` lines. */
export function wefax(img: (x: number, y: number) => number, lines: number, pulseAt = 0.37, lpm = 120): Float32Array {
  const ls = Math.round(RATE * 60 / lpm)
  const phasing = 12
  const lead = Math.round(RATE * 1.0)
  const startTone = Math.round(RATE * 3)
  const total = lead + startTone + (phasing + lines) * ls + Math.round(RATE * 1)
  const f = new Float32Array(total).fill(1500)
  f.fill(300 + 1500, lead, lead + startTone)                       // (start tone is 300 Hz AM in reality; irrelevant here)
  let p = lead + startTone
  const off = Math.round(pulseAt * ls)                              // phasing pulses sit at a fixed, unknown column
  for (let l = 0; l < phasing; l++) {
    for (let i = 0; i < ls; i++) f[p + i] = (i - off + ls) % ls < ls * 0.025 ? 2300 : 1500
    p += ls
  }
  for (let l = 0; l < lines; l++) {
    for (let i = 0; i < ls; i++) {
      const x = ((i - off + ls) % ls) / ls
      f[p + i] = 1500 + 800 * img(x, l)
    }
    p += ls
  }
  return fmFromFreq(f)
}

// ---- SSTV ----
export type Rgb = [number, number, number]

export function sstv(mode: 'M1' | 'M2' | 'S1' | 'S2' | 'R36', img: (x: number, y: number) => Rgb, lines: number, w = 320): Float32Array {
  const parts: Float32Array[] = []
  const seg = (hz: number, ms: number) => parts.push(new Float32Array(Math.round(RATE * ms / 1000)).fill(hz))
  const scan = (ms: number, n: number, v: (x: number) => number) => {
    const len = Math.round(RATE * ms / 1000), a = new Float32Array(len)
    for (let i = 0; i < len; i++) a[i] = 1500 + 800 * v(Math.min(n - 1, Math.floor(i / len * n)))
    parts.push(a)
  }
  const vis = { M1: 44, M2: 40, S1: 60, S2: 56, R36: 8 }[mode]
  seg(1500, 500)
  seg(1900, 300); seg(1200, 10); seg(1900, 300); seg(1200, 30)
  let ones = 0
  for (let k = 0; k < 7; k++) { const b = (vis >> k) & 1; ones += b; seg(b ? 1100 : 1300, 30) }
  seg(ones % 2 ? 1100 : 1300, 30)       // even parity
  seg(1200, 30)
  for (let y = 0; y < lines; y++) {
    const px = (c: 0 | 1 | 2) => (x: number) => img(x, y)[c]
    if (mode === 'M1' || mode === 'M2') {
      const sc = mode === 'M1' ? 146.432 : 73.216
      seg(1200, 4.862); seg(1500, 0.572)
      scan(sc, w, px(1)); seg(1500, 0.572)
      scan(sc, w, px(2)); seg(1500, 0.572)
      scan(sc, w, px(0)); seg(1500, 0.572)
    } else if (mode === 'S1' || mode === 'S2') {
      const sc = mode === 'S1' ? 138.24 : 88.064
      seg(1500, 1.5); scan(sc, w, px(1)); seg(1500, 1.5); scan(sc, w, px(2))
      seg(1200, 9); seg(1500, 1.5); scan(sc, w, px(0))
    } else {
      seg(1200, 9); seg(1500, 3)
      scan(88, w, x => { const [r, g, b] = img(x, y); return 0.299 * r + 0.587 * g + 0.114 * b })
      const odd = y % 2 === 1
      seg(odd ? 2300 : 1500, 4.5); seg(1900, 1.5)
      scan(44, w / 2, x => { const [r, g, b] = img(x * 2, y); const Y = 0.299 * r + 0.587 * g + 0.114 * b; return odd ? 0.5 + (b - Y) * 0.564 : 0.5 + (r - Y) * 0.713 })
    }
  }
  seg(1500, 1500)
  const total = parts.reduce((a, p) => a + p.length, 0)
  const freq = new Float32Array(total)
  let o = 0
  for (const p of parts) { freq.set(p, o); o += p.length }
  return fmFromFreq(freq)
}
