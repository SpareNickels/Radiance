import { SstvDecoder } from '../../src/backends/modes/sstv.ts'
import { addNoise, feed, sstv, type Rgb } from './synth.ts'

// Color bars that also vary down the picture, so a wrong line/column shows up.
const img = (x: number, y: number): Rgb => {
  const bar = Math.floor(x / 40)
  const base: Rgb[] = [[1, 1, 1], [1, 1, 0], [0, 1, 1], [0, 1, 0], [1, 0, 1], [1, 0, 0], [0, 0, 1], [0.2, 0.2, 0.2]]
  const c = base[bar % 8]
  const k = 0.6 + 0.4 * ((y % 4) / 3)
  return [c[0] * k, c[1] * k, c[2] * k]
}

let failed = 0
function run(mode: 'M1' | 'M2' | 'S1' | 'S2' | 'R36', lines: number, noise: number, gray = false) {
  const rows: Uint8ClampedArray[] = []
  let started = ''
  const d = new SstvDecoder((name) => { started = name }, (px, y) => { rows[y] = px })
  const pic = gray ? (x: number, y: number): Rgb => { const v = img(x, y); const g = 0.3 * v[0] + 0.6 * v[1] + 0.1 * v[2]; return [g, g, g] } : img
  const x = sstv(mode, pic, lines)
  addNoise(x, noise)
  feed(d, x)
  let err = 0, n = 0
  for (let y = 0; y < Math.min(rows.length, lines); y++) {
    if (!rows[y]) continue
    for (let px = 8; px < 312; px += 2) {
      const e = pic(px, y)
      for (let c = 0; c < 3; c++) { err += Math.abs(rows[y][px * 4 + c] / 255 - e[c]); n++ }
    }
  }
  const mae = n ? err / n : 1
  const ok = started !== '' && rows.length >= lines - 2 && mae < 0.1
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${mode}${noise ? ' noisy' : ''}: "${started}" ${rows.length}/${lines} lines, mean abs error ${mae.toFixed(3)}`)
}
run('M2', 10, 0)
run('M1', 6, 0)
run('S2', 10, 0)
run('S1', 6, 0)
run('R36', 12, 0, true)
run('M2', 10, 0.05)
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
