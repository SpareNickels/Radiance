// Runs the signal classifier over a folder of recordings and prints how often it names the right mode.
//
//   node scripts/analysis-corpus.mts <folder> [--verbose]
//
// The folder holds 16-bit mono WAV files named "<kind>__<anything>.wav", where kind is one of the classifier's kinds
// (ft8, ft4, cw, rtty, psk, picture, fax, time, carrier, voice, noise). Any sample rate works. Short clips are repeated
// to fill 75 seconds, the way a real signal carries on. The classifier sees them exactly as it sees the tuner's audio.
//
// Scoring starts after the first 30 seconds of each clip. The thresholds were tuned on the recordings below, so treat
// the result as a regression check, not a measure of accuracy on the air.
//
// The recordings are not in the repository. To put a set together:
//   FT8, FT4:    WSJT-X sample files, https://sourceforge.net/projects/wsjt/files/samples/
//   CW, RTTY, PSK31, fax, SSTV, time signals:
//                Signal Identification Wiki, https://www.sigidwiki.com (converted to 12 kHz mono with ffmpeg)
//   Voice:       Windows text-to-speech, band-limited to 300-2700 Hz, with and without added noise
//   Noise:       white, pink and brown noise through SSB, AM and CW-width filters (made with ffmpeg)

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { FeatureExtractor } from '../src/backends/analysis/features.ts'
import { classify } from '../src/backends/analysis/classify.ts'
import { GuessSmoother } from '../src/backends/analysis/smooth.ts'

const dir = process.argv[2]
const verbose = process.argv.includes('--verbose')
if (!dir) { console.error('usage: node scripts/analysis-corpus.mts <folder> [--verbose]'); process.exit(1) }

function readWav(path: string): { x: Float32Array; rate: number } {
  const b = readFileSync(path), v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let at = 12, rate = 12000, data: [number, number] | null = null
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4), len = v.getUint32(at + 4, true)
    if (id === 'fmt ') rate = v.getUint32(at + 12, true)
    if (id === 'data') { data = [at + 8, Math.min(len, b.length - at - 8)]; break }
    at += 8 + len + (len & 1)
  }
  if (!data) throw new Error('no data chunk')
  const n = data[1] >> 1, x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = v.getInt16(data[0] + i * 2, true) / 32768
  return { x, rate }
}

const SECONDS = 75, WARM = 30   // seconds of audio, and when scoring starts (the classifier averages over 3 s and watches 60 s)
// Picture signals: SSTV and fax look alike to this (a steady band about a kilohertz wide), so either name counts.
const same = (guess: string | undefined, truth: string) => guess === truth || ((guess === 'picture' || guess === 'fax') && (truth === 'picture' || truth === 'fax'))
const rows: { kind: string; name: string; top1: number; top3: number; n: number; mix: string; first: number }[] = []

for (const f of readdirSync(dir).filter(n => n.endsWith('.wav')).sort()) {
  const kind = f.split('__')[0]
  const { x, rate } = readWav(join(dir, f))
  // A repeating mode has a fixed slot length, so cut the clip to whole slots before repeating it.
  const slot = kind === 'ft8' ? 15 : kind === 'ft4' ? 7.5 : 0
  const len = slot ? Math.floor(x.length / (slot * rate)) * Math.round(slot * rate) : x.length
  if (len < rate) { console.log(f.padEnd(60), 'too short'); continue }
  const fx = new FeatureExtractor(), sm = new GuessSmoother()
  const total = SECONDS * rate, chunk = Math.round(rate / 10)
  const t0 = Date.UTC(2026, 11, 11, 20, 0, 0)
  let top1 = 0, top3 = 0, n = 0, first = -1
  const mix: Record<string, number> = {}
  for (let i = 0, next = rate; i < total; i += chunk) {
    const c = new Float32Array(chunk)
    for (let j = 0; j < chunk; j++) c[j] = x[(i + j) % len]
    fx.push(c, rate, t0 + (i + chunk) / rate * 1000)
    if (i + chunk >= next) {
      next += rate
      const snap = fx.snapshot(); if (!snap) continue
      const g = sm.update(classify(snap).guesses), sec = (i + chunk) / rate
      if (same(g[0]?.kind, kind) && first < 0) first = sec
      if (sec < WARM) continue
      n++
      if (same(g[0]?.kind, kind)) top1++
      if (g.slice(0, 3).some(q => same(q.kind, kind))) top3++
      mix[g[0]?.kind ?? '-'] = (mix[g[0]?.kind ?? '-'] ?? 0) + 1
    }
  }
  const m = Object.entries(mix).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}${v}`).join(' ')
  rows.push({ kind, name: f.replace(/\.wav$/, '').slice(kind.length + 2), top1, top3, n, mix: m, first })
  if (verbose) console.log(f.padEnd(60), `${top1}/${n}`.padEnd(8), `top3 ${top3}/${n}`.padEnd(14), `first ${first < 0 ? '-' : first + 's'}`.padEnd(10), m)
}

console.log('\nBy kind (share of seconds after the first %ds where the top guess was right / right in the top three):', WARM)
const kinds = [...new Set(rows.map(r => r.kind))]
let T1 = 0, T3 = 0, N = 0
for (const k of kinds) {
  const rs = rows.filter(r => r.kind === k), t1 = rs.reduce((a, r) => a + r.top1, 0), t3 = rs.reduce((a, r) => a + r.top3, 0), n = rs.reduce((a, r) => a + r.n, 0)
  T1 += t1; T3 += t3; N += n
  const solid = rs.filter(r => r.top1 / r.n >= 0.8).length
  console.log(k.padEnd(8), `${rs.length} clips`.padEnd(9), `top1 ${(100 * t1 / n).toFixed(0)}%`.padEnd(10), `top3 ${(100 * t3 / n).toFixed(0)}%`.padEnd(10), `${solid}/${rs.length} clips right at least 80% of the time`)
}
console.log('all'.padEnd(8), `${rows.length} clips`.padEnd(9), `top1 ${(100 * T1 / N).toFixed(0)}%`.padEnd(10), `top3 ${(100 * T3 / N).toFixed(0)}%`)
