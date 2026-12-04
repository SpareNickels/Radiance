import { RttyDecoder } from '../../src/backends/modes/rtty.ts'
import { addNoise, feed, rtty } from './synth.ts'

let failed = 0
function run(label: string, text: string, markHz: number, noise: number, reverse = false) {
  let out = ''
  const d = new RttyDecoder(s => { out += s })
  d.reverse = reverse
  const x = rtty(text, markHz)
  addNoise(x, noise)
  feed(d, x)
  const got = out.replace(/\r/g, '').trim()
  const ok = got.endsWith(text.replace(/^RY(RY)* /, ''))
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: "${got}"`)
}
run('clean', 'RYRYRY CQ CQ DE W1AW W1AW K', 2125, 0)
run('figures', 'DE K1ABC 599 NR 123 QTH 45', 1500, 0.02)
run('noisy', 'RYRY THE QUICK BROWN FOX', 2000, 0.06)
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
