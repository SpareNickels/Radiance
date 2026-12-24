// FT8 transmit: turns a standard message ("CQ Q1ABC FN30") into the 79 tones that carry it. Only for the demo radio.
// Follows ft8_lib (https://github.com/kgoba/ft8_lib, MIT, credited in THIRD-PARTY-NOTICES.md): packing, CRC-14, LDPC(174,91)
// and the Gray-coded symbols framed by three Costas arrays. Each tone lasts 0.16 s and they are 6.25 Hz apart.

export const FT8_SYMBOL_SEC = 0.16
export const FT8_TONE_HZ = 6.25

const COSTAS = [3, 1, 4, 0, 6, 5, 2]
const GRAY = [0, 1, 3, 2, 5, 6, 4, 7]
const NTOKENS = 2063592, MAX22 = 4194304

// The LDPC generator: one row of 91 bits (as 12 bytes) for each of the 83 parity bits.
const GENERATOR = [
  '8329ce11bf31eaf509f27fc0', '761c264e25c2593354931320', 'dc265902fb277c6410a1bdc0',
  '1b3f417858cd2dd33ec7f620', '09fda4fee04195fd034783a0', '077cccc11b8873ed5c3d48a0',
  '29b62afe3ca036f4fe1a9da0', '6054faf5f35d96d3b0c8c3e0', 'e20798e4310eed27884ae900',
  '775c9c08e80e26ddae563180', 'b0b811028c2bf997213487c0', '18a0c9231fc60adf5c5ea320',
  '76471e8302a0721e01b12b80', 'ffbccb80ca8341fafb47b2e0', '66a72a158f9325a2bf671700',
  'c4243689fe85b1c51363a180', '0dff739414d1a1b34b1c2700', '15b48830636c8b99894972e0',
  '29a89c0d3de81d665489b0e0', '4f126f37fa51cbe61bd6b940', '99c47239d0d97d3c84e09400',
  '1919b75119765621bb4f1e80', '09db12d731faee0b86df6b80', '488fc33df43fbdeea4eafb40',
  '827423ee40b675f756eb5fe0', 'abe197c484cb74757144a9a0', '2b500e4bc0ec5a6d2bdbdd00',
  'c474aa53d702187616693600', '8eba1a13db3390bd6718cec0', '753844673a27782cc42012e0',
  '06ff83a145c37035a5c12680', '3b37417858cc2dd33ec3f620', '9a4a5a28ee17ca9c324842c0',
  'bc29f465309c977e89610a40', '2663ae6ddf8b5ce2bb294880', '46f231efe457034c18144180',
  '3fb2ce85abe9b0c72e06fbe0', 'de87481f282c153971a0a2e0', 'fcd7ccf23c69fa99bba14120',
  'f0261447e9490ca8e474cec0', '4410115818196f95cdd70120', '088fc31df4bfbde2a4eafb40',
  'b8fef1b6307729fb0a078c00', '5afea7acccb77bbc9d99a900', '49a7016ac653f65ecdc90760',
  '1944d085be4e7da8d6cc7d00', '251f62adc4032f0ee7140020', '56471f8702a0721e00b12b80',
  '2b8e4923f2dd51e2d537fa00', '6b550a40a66f4755de95c260', 'a18ad28d4e27fe92a4f6c840',
  '10c2e586388cb82a3d807580', 'ef34a41817ee02133db2eb00', '7e9c0c54325a9c15836e0000',
  '3693e572d1fde4cdf079e860', 'bfb2cec5abe1b0c72e07fbe0', '7ee18230c583cccc57d4b080',
  'a066cb2fedafc9f526641260', 'bb23725abc47cc5f4cc4cd20', 'ded9dba3bee40c59b5609b40',
  'd9a7016ac653e6decdc90360', '9ad46aed5f707f280ab5fc40', 'e5921c77822587316d7d3c20',
  '4f14da8242a8b86dca733520', '8b8b507ad467d4441df770e0', '22831c9cf1169467ad04b680',
  '213b838fe2ae54c38ee71800', '5d926b6dd71f085181a4e120', '66ab79d4b29ee6e69509e560',
  '958148682d748a38dd68baa0', 'b8ce020cf069c32a723ab140', 'f4331d6d461607e957527460',
  '6da23ba424b9596133cf9c80', 'a636bcbc7b30c5fbeae67fe0', '5cb0d86a07df654a9089a200',
  'f11f106848780fc9ecdd80a0', '1fbb5364fb8d2c9d730d5ba0', 'fcb86bc70a50c9d02a5d0340',
  'a534433029eac15f322e34c0', 'c989d9c7c3d3b8c55d751300', '7bb38b2f0186d46643ae9620',
  '2644ebadeb44b9467d1f42c0', '608cc857594bfbb55d696000',
].map(row => Uint8Array.from({ length: 12 }, (_, i) => parseInt(row.slice(2 * i, 2 * i + 2), 16)))

/** A callsign as 28 bits. Handles "CQ" and ordinary calls, which is all the demo sends. */
function pack28(call: string): number {
  if (call === 'CQ') return 2
  const c = /^.[0-9]/.test(call) ? ' ' + call : call      // the digit always sits third
  const s = c.padEnd(6, ' ')
  const at = (set: string, ch: string) => {
    const i = set.indexOf(ch)
    if (i < 0) throw new Error(`cannot send callsign ${call}`)
    return i
  }
  const digits = '0123456789', letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  let n = at(' ' + digits + letters, s[0])
  n = n * 36 + at(digits + letters, s[1])
  n = n * 10 + at(digits, s[2])
  for (let i = 3; i < 6; i++) n = n * 27 + at(' ' + letters, s[i])
  return NTOKENS + MAX22 + n
}

function packGrid(g: string): number {
  const n = (ch: string, from: string) => ch.charCodeAt(0) - from.charCodeAt(0)
  return ((n(g[0], 'A') * 18 + n(g[1], 'A')) * 10 + n(g[2], '0')) * 10 + n(g[3], '0')
}

/** `message` is "to from GRID4", for example "CQ Q1ABC FN30". */
export function ft8Tones(message: string): number[] {
  const [to, from, grid] = message.split(' ')
  // 29 bits, 29 bits, 16 bits and the 3-bit type (1: a standard message): 77 in all, then CRC room up to 96.
  const bits: number[] = []
  const put = (value: number, width: number) => { for (let i = width - 1; i >= 0; i--) bits.push(Math.floor(value / 2 ** i) % 2) }
  put(pack28(to) * 2, 29)
  put(pack28(from) * 2, 29)
  put(packGrid(grid), 16)
  put(1, 3)

  // CRC-14 over the message extended with zeros to 82 bits.
  let crc = 0
  for (let i = 0; i < 82; i++) {
    crc ^= (bits[i] ?? 0) << 13
    crc = (crc & 0x2000 ? (crc << 1) ^ 0x2757 : crc << 1) & 0x3fff
  }
  put(crc, 14)

  const parity = GENERATOR.map(row => bits.reduce((sum, b, i) => sum ^ (b & (row[i >> 3] >> (7 - (i & 7)))), 0))
  const code = [...bits, ...parity]
  const data: number[] = []
  for (let i = 0; i < 174; i += 3) data.push(GRAY[code[i] * 4 + code[i + 1] * 2 + code[i + 2]])
  return [...COSTAS, ...data.slice(0, 29), ...COSTAS, ...data.slice(29), ...COSTAS]
}
