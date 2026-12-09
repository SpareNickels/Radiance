// A vacuum-fluorescent style readout: seven-segment digits drawn as SVG, with the unlit segments left
// faintly visible like the real glass, and the lit ones glowing. No font to load, scales to any size.

const SEGS: Record<string, string> = {
  '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg',
  '5': 'acdfg', '6': 'acdefg', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg', '-': 'g', '—': 'g', ' ': '',
}

const W = 10, H = 18, ADV = 12.5, T = 0.8   // glyph box, advance between digits, half segment thickness

const hz = (x1: number, x2: number, y: number) =>
  `${x1},${y} ${x1 + T},${y - T} ${x2 - T},${y - T} ${x2},${y} ${x2 - T},${y + T} ${x1 + T},${y + T}`
const vt = (x: number, y1: number, y2: number) =>
  `${x},${y1} ${x + T},${y1 + T} ${x + T},${y2 - T} ${x},${y2} ${x - T},${y2 - T} ${x - T},${y1 + T}`

const POLY: Record<string, string> = {
  a: hz(1.6, 8.4, 1), g: hz(1.6, 8.4, 9), d: hz(1.6, 8.4, 17),
  f: vt(1, 1.6, 8.4), b: vt(9, 1.6, 8.4), e: vt(1, 9.6, 16.4), c: vt(9, 9.6, 16.4),
}

interface Props {
  text: string
  /** Height of the digits: a CSS length, or pixels. */
  height: number | string
  color?: string
  /** Lean the digits like a classic display. */
  slant?: boolean
}

export default function SegDisplay({ text, height, color = 'var(--accent)', slant = true }: Props) {
  const chars = Array.from(text)
  const widths = chars.map(c => (c === ':' || c === '.' ? 4.5 : ADV))
  const total = widths.reduce((a, b) => a + b, 0) - (ADV - W)
  let x = 0
  const glyphs = chars.map((c, i) => {
    const ox = x; x += widths[i]
    if (c === ':') return (
      <g key={i} transform={`translate(${ox},0)`}>
        <rect x={0.6} y={5} width={1.8} height={1.8} className="seg-on" /><rect x={0.6} y={11.2} width={1.8} height={1.8} className="seg-on" />
      </g>
    )
    if (c === '.') return <rect key={i} x={ox + 0.6} y={15.4} width={1.8} height={1.8} className="seg-on" />
    const lit = SEGS[c] ?? ''
    return (
      <g key={i} transform={`translate(${ox},0)`}>
        {Object.entries(POLY).map(([k, pts]) => <polygon key={k} points={pts} className={lit.includes(k) ? 'seg-on' : 'seg-off'} />)}
      </g>
    )
  })
  return (
    <svg viewBox={`-1 -1 ${total + 2} ${H + 2}`} aria-label={text} role="img"
         style={{ display: 'block', height, width: 'auto', overflow: 'visible', color, transform: slant ? 'skewX(-7deg)' : undefined }}>
      <style>{`.seg-off{fill:currentColor;opacity:.07}.seg-on{fill:currentColor;filter:drop-shadow(0 0 1.2px currentColor) drop-shadow(0 0 3px currentColor)}`}</style>
      {glyphs}
    </svg>
  )
}
