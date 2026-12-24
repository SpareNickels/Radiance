// Round-trip check for the FT8/FT4 WebAssembly decoder: synthesize slots, add noise, decode.
//   node eng/ft8wasm/test.mjs
import createFt8x from '../../src/radiance-ui/src/backends/ft8/wasm/ft8x.js'
import { readFile } from 'node:fs/promises'
import { PROTOCOLS, estimateSnr } from '../../src/radiance-ui/src/backends/ft8/snr.ts'

const wasmBinary = await readFile(new URL('../../src/radiance-ui/src/backends/ft8/wasm/ft8x.wasm', import.meta.url))
const M = await createFt8x({ wasmBinary })
const RATE = 12000
const decoders = [M._init_decode(0), M._init_decode(1)]
const resPtr = M._malloc(M._result_size())

function putString(s) {
  const b = new TextEncoder().encode(s + '\0'); const p = M._malloc(b.length); M.HEAPU8.set(b, p); return p
}
function encode(ft4, text, hz) {
  const n = M._encode_samples(ft4), p = M._malloc(n * 4), sp = putString(text)
  const rc = M._exec_encode(sp, hz, ft4, p)
  const out = rc === 0 ? new Float32Array(M.HEAPF32.buffer, p, n).slice() : null
  M._free(p); M._free(sp)
  return out
}
function gauss() { return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()) }

function slot(ft4, signals, snrDb, startSec) {
  const len = M._slot_samples(ft4), buf = new Float32Array(len)
  // SNR in 2500 Hz reference bandwidth: noise sigma per sample so total noise in 2.5 kHz = sig power / 10^(snr/10)
  const sigPow = 0.5                                  // sin amplitude 1 => power 0.5
  const noisePow2500 = sigPow / Math.pow(10, snrDb / 10)
  const sigma = Math.sqrt(noisePow2500 * (RATE / 2) / 2500)
  for (let i = 0; i < len; i++) buf[i] = sigma * gauss()
  for (const [text, hz] of signals) {
    const w = encode(ft4, text, hz); if (!w) throw new Error('cannot encode ' + text)
    const off = Math.round(startSec * RATE)
    for (let i = 0; i < w.length && off + i < len; i++) buf[off + i] += w[i]
  }
  // Scale so the loudest peak is sane for the decoder.
  const g = 0.1 / sigma * 1; for (let i = 0; i < len; i++) buf[i] *= g
  return buf
}
function decode(ft4, buf) {
  const p = M._malloc(buf.length * 4); M.HEAPF32.set(buf, p / 4)
  const t0 = performance.now()
  M._exec_decode(decoders[ft4], p, resPtr)
  const ms = performance.now() - t0
  const raw = new TextDecoder().decode(M.HEAPU8.subarray(resPtr, resPtr + M._result_size())).replaceAll('\0', '').trim()
  M._free(p)
  const rows = raw ? raw.split('\n').map(r => { const [s, dt, df, ...t] = r.split(','); return { dt: +dt, df: +df, text: t.join(',') } }) : []
  return { rows, ms }
}

let fail = 0
function check(name, ft4, signals, snr, start) {
  const { rows, ms } = decode(ft4, slot(ft4, signals, snr, start))
  const got = new Set(rows.map(r => r.text))
  const missing = signals.filter(([t]) => !got.has(t)).map(([t]) => t)
  const ok = missing.length === 0
  if (!ok) fail++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${rows.length}/${signals.length} decoded in ${ms.toFixed(0)} ms` +
    (ok ? '' : `  missing: ${missing.join(' | ')}`) + `  ${rows.map(r => `${r.df.toFixed(0)}Hz dt${r.dt.toFixed(2)}`).join(', ')}`)
}

const msgs = [['CQ K1ABC FN42', 1000], ['K1ABC W9XYZ -07', 1400], ['W9XYZ K1ABC RR73', 1900], ['CQ DX JA1XYZ PM95', 2400], ['N0CALL <...> 73', 700]]
check('FT8 clean, 4 signals', 0, msgs.slice(0, 4), 10, 0.5)
check('FT8 weak -12 dB',      0, msgs.slice(0, 2), -12, 0.5)
check('FT4 clean, 4 signals', 1, msgs.slice(0, 4), 10, 0.3)
check('FT4 weak -8 dB',       1, msgs.slice(0, 2), -8, 0.3)
check('FT4 early start 0 s',  1, [msgs[0]], 5, 0.0)
// Two decodes in a row prove the monitor resets between slots.
check('FT4 again (reset)',    1, [msgs[1]], 10, 0.3)
check('FT8 again (reset)',    0, [msgs[2]], 10, 0.5)

// The SNR estimate and DT convention (snr.ts) against signals of known SNR, start 0.5 s into the slot.
function checkSnr(name, ft4, snr) {
  const P = PROTOCOLS[ft4 ? 'ft4' : 'ft8'], errs = [], dts = []
  for (let k = 0; k < 8; k++) {
    const buf = slot(ft4, [['CQ K1ABC FN42', 1500]], snr, 0.5)
    const { rows } = decode(ft4, buf)
    if (!rows.length) continue
    const est = estimateSnr(P, buf, rows[0].dt, rows[0].df)
    if (est !== null) errs.push(est - snr)
    dts.push(Math.round((rows[0].dt - P.dtNominal) * 10) / 10)
  }
  const mean = errs.reduce((a, b) => a + b, 0) / (errs.length || 1)
  const ok = errs.length >= 6 && Math.abs(mean) <= 3 && dts.every(d => Math.abs(d) <= 0.1)
  if (!ok) fail++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: SNR estimate off by ${mean.toFixed(1)} dB on average (${errs.length}/8 decoded), DT ${[...new Set(dts)].join(',')}`)
}
checkSnr('FT8 SNR/DT at -8 dB', 0, -8)
checkSnr('FT4 SNR/DT at -5 dB', 1, -5)
process.exit(fail ? 1 : 0)
