import { CwDecoder } from '../../src/backends/modes/cw.ts'
import { RATE, addNoise, feed, morse } from './synth.ts'

let failed = 0
function run(label: string, text: string, wpm: number, tone: number, noise: number) {
  let out = ''
  const info: { wpm: number; toneHz: number } = { wpm: 0, toneHz: 0 }
  const d = new CwDecoder(s => { out += s }, i => { info.wpm = i.wpm; info.toneHz = i.toneHz })
  const x = morse(text, wpm, tone)
  addNoise(x, noise)
  feed(d, x)
  const ok = out.trim() === text
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: "${out.trim()}"  (tone ${info.toneHz} Hz, ${info.wpm} wpm)`)
}
run('18 wpm clean', 'CQ CQ DE K1ABC K', 18, 600, 0.0)
run('12 wpm noisy', 'CQ DE W9XYZ 599 TU', 12, 700, 0.05)
run('25 wpm noisy', 'TEST DE N0CALL', 25, 550, 0.05)
run('18 wpm low SNR', 'CQ CQ DE K1ABC', 18, 800, 0.15)
console.log(RATE, failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
