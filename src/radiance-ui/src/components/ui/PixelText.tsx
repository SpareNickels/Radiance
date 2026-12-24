import { useEffect, useRef } from 'react'
import { FONT } from './DotMatrix'
import { useSettings } from '../../store/settingsStore'

// Inline text drawn as 5x7 dots on a canvas, for long runs of text where an SVG per dot would be too heavy.
// It follows the user's text size, and takes its color from the CSS `color` of the element it sits in.
// Like a real display the grid of dots is fixed; scrolling moves the lit pattern across it a column at a time.

/** Distance between dots in CSS px, following the text-size setting. */
export function usePitch(cell = 2): number {
  const scale = useSettings(s => s.global.textScale)
  return Math.max(1.5, cell * scale)
}

/** How many dot columns a piece of text takes. */
export const textCols = (text: string) => Math.max(1, Array.from(text).length * 6 - 1)

interface Props {
  text: string
  /** Dot pitch in CSS px at 100% text size. */
  cell?: number
  /** Width of the display in dot columns. Default: exactly the text. Longer text is cut off. */
  cols?: number
  /** Columns the text has been shifted left (scrolling). */
  offset?: number
  /** With `offset`: the text repeats after this many columns, so it can scroll round. */
  period?: number
}

export default function PixelText({ text, cell = 2, cols, offset = 0, period }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const pitch = usePitch(cell)
  const chars = Array.from(text.toUpperCase())
  const grid = cols ?? textCols(text)
  const w = grid * pitch, h = 7 * pitch

  useEffect(() => {
    const cv = ref.current; if (!cv) return
    const dpr = window.devicePixelRatio || 1
    cv.width = Math.ceil(w * dpr); cv.height = Math.ceil(h * dpr)
    const ctx = cv.getContext('2d'); if (!ctx) return
    const color = getComputedStyle(cv).color
    const p = pitch * dpr
    ctx.clearRect(0, 0, cv.width, cv.height)
    const dot = (cx: number, cy: number) => { ctx.beginPath(); ctx.arc(cx, cy, p * 0.4, 0, Math.PI * 2); ctx.fill() }
    ctx.fillStyle = color
    ctx.globalAlpha = 0.07                                   // the unlit dots of the glass
    for (let x = 0; x < grid; x++) for (let y = 0; y < 7; y++) dot((x + 0.5) * p, (y + 0.5) * p)
    ctx.globalAlpha = 1; ctx.shadowColor = color; ctx.shadowBlur = p * 1.4
    const shifts = period ? [0, period] : [0]
    chars.forEach((c, i) => (FONT[c] ?? FONT['?']).forEach((bits, x) => {
      for (const s of shifts) {
        const col = i * 6 + x - offset + s
        if (col < 0 || col >= grid) continue
        for (let y = 0; y < 7; y++) if ((bits >> y) & 1) dot((col + 0.5) * p, (y + 0.5) * p)
      }
    }))
  })

  return <canvas ref={ref} aria-label={text} role="img" style={{ display: 'block', width: w, height: h }} />
}
