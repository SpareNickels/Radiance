import { VARICODE_ENCODE, VARICODE_DECODE } from '../../src/backends/modes/varicode.ts'
const codes = [...VARICODE_ENCODE.values()]
let bad = 0
for (const c of codes) if (c.includes('00') || !c.startsWith('1') || !c.endsWith('1')) { bad++; console.log('bad shape', c) }
if (VARICODE_DECODE.size !== codes.length) { bad++; console.log('duplicate codes') }
// Round trip a string through the "00"-separated stream.
const msg = 'The quick brown fox, 599 de W1AW?\r\n'
let bits = ''
for (const ch of msg) bits += VARICODE_ENCODE.get(ch.charCodeAt(0)) + '00'
let out = '', buf = ''
for (const b of bits) { buf += b; if (buf.endsWith('00')) { out += VARICODE_DECODE.get(buf.slice(0, -2)) ?? '?'; buf = '' } }
if (out !== msg) { bad++; console.log('roundtrip failed', JSON.stringify(out)) }
console.log(codes.length, 'codes', bad ? `${bad} problems` : 'unique, well-formed, round-trips')
process.exit(bad ? 1 : 0)
