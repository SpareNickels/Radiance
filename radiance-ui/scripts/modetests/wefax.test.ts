import { WefaxDecoder, WEFAX_WIDTH } from '../../src/backends/modes/wefax.ts'
import { addNoise, feed, wefax } from './synth.ts'

// Test picture: vertical bars + a horizontal ramp, so both axes show up.
const img = (x: number, y: number) => (Math.floor(x * 8 + y / 6) % 2 === 0 ? 0.15 + 0.7 * x : 0.9 - 0.7 * x)

let failed = 0
function run(label: string, noise: number) {
  const rows: Uint8ClampedArray[] = []
  const d = new WefaxDecoder((g, y) => { rows[y] = g })
  d.start()
  const x = wefax(img, 24)
  addNoise(x, noise)
  feed(d, x)
  let err = 0, n = 0
  for (let y = 1; y < Math.min(rows.length, 23); y++) {
    for (let px = 20; px < WEFAX_WIDTH - 20; px += 3) {
      err += Math.abs(rows[y][px] / 255 - img(px / WEFAX_WIDTH, y + 1)); n++
    }
  }
  const mae = n ? err / n : 1
  const ok = rows.length >= 22 && mae < 0.1
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: ${rows.length} lines, mean abs error ${mae.toFixed(3)}`)
}
run('clean', 0)
run('noisy', 0.05)
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
