import { Psk31Decoder } from '../../src/backends/modes/psk31.ts'
import { addNoise, feed, psk31 } from './synth.ts'

let failed = 0
function run(label: string, text: string, hz: number, noise: number) {
  let out = ''
  const d = new Psk31Decoder(s => { out += s })
  const x = psk31(text, hz)
  addNoise(x, noise)
  feed(d, x)
  const ok = out.includes(text.slice(1))   // the very first character after a fresh lock can be garbled
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: "${out.replace(/\r/g, '').trim()}"`)
}
run('clean', 'CQ CQ CQ de W1AW W1AW pse k', 1000, 0)
run('offset carrier', 'Hello from the radio: 73!', 1503.7, 0.02)
run('noisy', 'the quick brown fox', 1800, 0.08)
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
