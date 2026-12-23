// Sound that writes on a waterfall. A waterfall plots frequency across and time down the screen, so lighting the right
// tones at the right moments draws a picture. The newest line is at the top, so the drawing is sent bottom row first.
// Letters are stacked, first at the top, and use the same 5×7 dots as the app's readouts.

import { FONT } from '../components/ui/DotMatrix'

export interface TextArtOptions {
  /** Audio frequency of the left and right edges of the letters, in Hz. */
  lowHz?: number
  highHz?: number
  /** How long each row of dots is held, in seconds. Longer makes taller letters. */
  rowSec?: number
}

export interface TextArt {
  durationSec: number
  /** The audio frequencies sounding `t` seconds in (none once it is over). */
  tonesAt: (t: number) => number[]
}

/** Each dot is filled by a few tones this far apart, so that it shows as a block and not as a thin line. */
const FILL_HZ = 60

export function textArt(text: string, { lowHz = 500, highHz = 2500, rowSec = 0.3 }: TextArtOptions = {}): TextArt {
  const column = (highHz - lowHz) / 5
  const rows: number[][] = []                                  // in the order they are sent
  for (const ch of [...text.toUpperCase()].reverse()) {
    const glyph = FONT[ch] ?? FONT['?']
    for (let y = 6; y >= 0; y--) {
      const tones: number[] = []
      glyph.forEach((bits, x) => {
        if (!((bits >> y) & 1)) return
        const left = lowHz + x * column
        for (let hz = left + FILL_HZ / 2; hz < left + column * 0.9; hz += FILL_HZ) tones.push(Math.round(hz))
      })
      rows.push(tones)
    }
    rows.push([], [])                                          // the space between two letters
  }
  return { durationSec: rows.length * rowSec, tonesAt: t => rows[Math.floor(t / rowSec)] ?? [] }
}
