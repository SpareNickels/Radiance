// What is "on the air" in demo mode. Every signal is a handful of tones that change with time, described at its real radio
// frequency, so tuning, sideband and filter width behave as they should without any signal processing.

import { ft8Tones, FT8_SYMBOL_SEC, FT8_TONE_HZ } from './ft8tx'
import { textArt } from '../../lib/waterfallText'

/** One tone: radio frequency in Hz and loudness (0 to 1). */
export interface Tone { hz: number; amp: number }

export interface Station {
  /** Where to tune, and how, to hear it at its best. */
  dialHz: number
  mode: 'AM' | 'USB' | 'CW'
  name: string
  hint: string
  /** For waterfall and meter: strength in dBm while sending. */
  dbm: number
  /** Waterfall zoom that shows it well, if not the usual one. */
  zoom?: number
  /** The tones being sent at `t` (seconds since 1970, so that FT8 keeps to its 15 second slots). */
  tones: (t: number) => Tone[]
  /** An AM station: a steady carrier here, and the tones above are what it carries. */
  carrierHz?: number
}

/** Made-up callsigns. No country issues the letter Q, so they belong to nobody. */
export const DEMO_CALLS = [
  { call: 'Q1ABC', grid: 'FN30', lat: 40.5, lon: -73.0 },
  { call: 'Q2XYZ', grid: 'IO91', lat: 51.5, lon: -1.0 },
  { call: 'Q3SUN', grid: 'PM95', lat: 35.5, lon: 139.0 },
  { call: 'Q4SEA', grid: 'QF56', lat: -33.5, lon: 151.0 },
  { call: 'Q5AIR', grid: 'GG66', lat: -23.5, lon: -47.0 },
]

// ── Morse ──
const MORSE: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..',
  M: '--', N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-',
  Y: '-.--', Z: '--..', '0': '-----', '1': '.----', '2': '..---', '3': '...--', '4': '....-', '5': '.....', '6': '-....',
  '7': '--...', '8': '---..', '9': '----.',
}

/** The text keyed as on/off units of one dit each, ending in a pause, ready to repeat. */
function keying(text: string): boolean[] {
  const units: boolean[] = []
  const put = (on: boolean, n: number) => { for (let i = 0; i < n; i++) units.push(on) }
  for (const word of text.split(' ')) {
    for (const ch of word) {
      for (const e of MORSE[ch] ?? '') { put(true, e === '.' ? 1 : 3); put(false, 1) }
      put(false, 2)
    }
    put(false, 4)
  }
  put(false, 20)
  return units
}

function morse(rfHz: number, wpm: number, text: string) {
  const units = keying(text), dit = 1.2 / wpm
  return (t: number): Tone[] => units[Math.floor(t / dit) % units.length] ? [{ hz: rfHz, amp: 0.5 }] : []
}

// ── FT8 ──
function ft8(rfHz: number, message: string, slot: 0 | 1) {
  const tones = ft8Tones(message)
  return (t: number): Tone[] => {
    if (Math.floor(t / 15) % 2 !== slot) return []
    const i = Math.floor(((t % 15) - 0.5) / FT8_SYMBOL_SEC)      // starts half a second into its slot
    return i >= 0 && i < tones.length ? [{ hz: rfHz + tones[i] * FT8_TONE_HZ, amp: 0.22 }] : []
  }
}

// ── RTTY: 45.45 baud, 170 Hz shift, 5-bit Baudot with one start and one and a half stop bits ──
const LTRS = ['', 'E', '\n', 'A', ' ', 'S', 'I', 'U', '\r', 'D', 'R', 'J', 'N', 'F', 'C', 'K', 'T', 'Z', 'L', 'W', 'H', 'Y', 'P', 'Q', 'O', 'B', 'G', '', 'M', 'X', 'V', '']
const FIGS_SHIFT = 27, LTRS_SHIFT = 31
const DIGITS: Record<string, number> = { '1': 23, '2': 19, '3': 1, '4': 10, '5': 16, '6': 21, '7': 7, '8': 6, '9': 24, '0': 22 }

function rtty(lowHz: number, text: string) {
  const bits: boolean[] = []                                   // true is mark (the higher tone); in half-bit steps
  const put = (mark: boolean, halves: number) => { for (let i = 0; i < halves; i++) bits.push(mark) }
  const send = (code: number) => { put(false, 2); for (let i = 0; i < 5; i++) put(((code >> i) & 1) === 1, 2); put(true, 3) }
  put(true, 60)
  send(LTRS_SHIFT)
  let figs = false
  for (const ch of text) {
    const digit = DIGITS[ch]
    if ((digit !== undefined) !== figs && ch !== ' ') { figs = digit !== undefined; send(figs ? FIGS_SHIFT : LTRS_SHIFT) }
    const code = digit ?? LTRS.indexOf(ch)
    if (code > 0) send(code)
  }
  put(true, 60)
  const half = 1 / 45.45 / 2
  return (t: number): Tone[] => [{ hz: lowHz + (bits[Math.floor(t / half) % bits.length] ? 170 : 0), amp: 0.3 }]
}

// ── Broadcast and time signal ──
// Cmaj7 to A♭maj7, a bar each, with the chord picked out in eighth notes over the top: 1 3 5 3 7 5 3 5. The held voices
// move down only a step or two between the chords, and stay above 300 Hz so that they come through a sideband filter too.
const CHORDS = [
  { bass: 130.81, voices: [329.63, 392.0, 493.88, 587.33],       // C  · E G B D
    arp: [523.25, 659.26, 783.99, 659.26, 987.77, 783.99, 659.26, 783.99] },
  { bass: 103.83, voices: [311.13, 392.0, 466.16, 523.25],       // A♭ · E♭ G B♭ C
    arp: [415.3, 523.25, 622.25, 523.25, 783.99, 622.25, 523.25, 622.25] },
]
const BAR_SEC = 2.8
const STEP_SEC = BAR_SEC / 8
const MUSIC_SEC = BAR_SEC * CHORDS.length
const ramp = (x: number) => Math.max(0, Math.min(1, x))

/** The same list of tones every time (silent ones included), so each keeps its own phase from one moment to the next. */
const music = (t: number): Tone[] => {
  const { bass, voices, arp } = CHORDS[Math.floor(t / BAR_SEC) % CHORDS.length]
  const into = t % BAR_SEC, release = ramp((BAR_SEC - into) / 0.25)
  const swell = (from: number, attack: number) => ramp((into - from) / attack) * release
  return [
    { hz: bass, amp: 0.11 * swell(0, 0.15) },
    // The chord is rolled from the bottom up; a second, slightly sharp copy of each note makes it shimmer.
    ...voices.flatMap((hz, i) => {
      const amp = 0.055 * swell(i * 0.09, 0.3) * (1 - 0.25 * into / BAR_SEC)
      return [{ hz, amp }, { hz: hz * 1.004, amp: amp * 0.6 }]
    }),
    ...lead(arp[Math.floor(into / STEP_SEC) % arp.length], into % STEP_SEC),
  ]
}

/** The arpeggio's voice: plucked, with a little of the octave above. */
function lead(hz: number, into: number): Tone[] {
  const amp = 0.11 * ramp(into / 0.015) * ramp((STEP_SEC - into) / 0.04) * (0.4 + 0.6 * Math.exp(-into * 7))
  return [{ hz, amp }, { hz: hz * 2, amp: amp * 0.15 }]
}

const ticks = (t: number): Tone[] => {
  const s = t % 60, into = s % 1
  if (s >= 59) return []
  return into < (Math.floor(s) === 0 ? 0.8 : 0.03) ? [{ hz: 1000, amp: 0.45 }] : []
}

// ── A picture in sound: two bars of the tune, then the name, written up the waterfall ──
const NAME = textArt('RADIANCE')
const PAUSE_SEC = 1
const art = (dialHz: number) => (t: number): Tone[] => {
  const at = t % (MUSIC_SEC + PAUSE_SEC + NAME.durationSec + PAUSE_SEC)
  if (at < MUSIC_SEC) return music(at).map(x => ({ hz: dialHz + x.hz, amp: x.amp }))
  return NAME.tonesAt(at - MUSIC_SEC - PAUSE_SEC).map(hz => ({ hz: dialHz + hz, amp: 0.06 }))
}

export const STATIONS: Station[] = [
  { dialHz: 14_074_000, mode: 'USB', name: 'FT8', hint: 'Open the FT8 decoder', dbm: -78, tones: ft8(14_074_700, 'CQ Q1ABC FN30', 0) },
  { dialHz: 14_074_000, mode: 'USB', name: 'FT8', hint: '', dbm: -86, tones: ft8(14_075_350, 'CQ Q3SUN PM95', 0) },
  { dialHz: 14_074_000, mode: 'USB', name: 'FT8', hint: '', dbm: -82, tones: ft8(14_075_900, 'CQ Q2XYZ IO91', 1) },
  { dialHz: 14_074_000, mode: 'USB', name: 'FT8', hint: '', dbm: -90, tones: ft8(14_074_300, 'Q1ABC Q4SEA QF56', 1) },
  { dialHz: 7_030_000, mode: 'CW', name: 'Morse', hint: 'Open the CW decoder', dbm: -74, tones: morse(7_030_500, 18, 'CQ CQ DE Q5AIR Q5AIR K') },
  { dialHz: 14_085_000, mode: 'USB', name: 'RTTY', hint: 'Open the RTTY decoder', dbm: -76,
    tones: rtty(14_086_500, 'CQ CQ DE Q2XYZ Q2XYZ\r\nTHIS IS THE RADIANCE DEMO RADIO 73\r\n') },
  { dialHz: 9_700_000, mode: 'AM', name: 'Music', hint: 'An AM broadcast', dbm: -62, carrierHz: 9_700_000, tones: music },
  { dialHz: 9_720_000, mode: 'USB', name: 'Waterfall art', hint: 'Watch the waterfall', dbm: -64, zoom: 11, tones: art(9_720_000) },
  { dialHz: 10_000_000, mode: 'AM', name: 'Time signal', hint: 'A tick each second', dbm: -68, carrierHz: 10_000_000, tones: ticks },
]
