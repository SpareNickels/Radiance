import { useId, useState, type CSSProperties } from 'react'
import { GAPS, HEIGHT, MARK, SOLID, WIDTH } from './logoPaths'

/** The Radiance mark: an "R" whose bowl radiates three waves, in the app accent (--accent).
 *
 *  Plain, it is one path. To animate the three cutouts between the waves (.logo-hole-1 is the outermost) it
 *  instead paints the solid silhouette (cutouts filled in) once and masks the cutouts out of it. Each cutout
 *  is a black shape in the mask whose opacity is how open it is, so nothing is ever drawn twice at an edge:
 *  no seam can show while a cutout fades.
 *
 *  animate="once"  starts filled in and opens the cutouts outward (innermost first), then stays open.
 *  animate="loop"  does that on repeat (opens, holds, fills back in, again).
 *  animate="spin"  a continuous, smooth ripple outward with no pause: a loading indicator.
 *  pulse           (for hover) at rest the cutouts are open; while true, a ripple runs outward over and over.
 *                  When it turns false the ripple in progress finishes first, so it never snaps.
 *  gaps=[a,b,c]    sets how filled each cutout is, outermost first (0 = open, 1 = solid); without animate.
 *  Change the component's `key` to replay an animation. Respects prefers-reduced-motion (stays open). */
interface Props {
  /** Rendered height in px; width follows the artwork's proportions. */
  size?: number
  animate?: boolean | 'once' | 'loop' | 'spin'
  pulse?: boolean
  gaps?: readonly [number, number, number]
  className?: string
  title?: string
}




export default function Logo({ size = 24, animate = false, pulse, gaps, className, title }: Props) {
  const id = useId()
  const mode = animate === true ? 'once' : animate
  // Hover ripple: `rippling` stays on until a ripple finishes while `pulse` is off; `cycle` restarts it.
  const [rippling, setRippling] = useState(false)
  const [cycle, setCycle] = useState(0)
  if (pulse && !rippling) setRippling(true)
  const filled = !mode && gaps?.some(g => g > 0)
  const masked = !!mode || !!filled || pulse !== undefined
  const onRippleEnd = () => { if (pulse) setCycle(c => c + 1); else setRippling(false) }
  const cls = ['logo', mode && `logo-${mode}`, rippling && !mode && 'logo-ripple', className].filter(Boolean).join(' ')
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} height={size} width={(size * WIDTH) / HEIGHT} fill="var(--accent)" className={cls}
         role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      {title && <title>{title}</title>}
      {masked ? (
        <>
          <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width={WIDTH} height={HEIGHT}>
            <rect width={WIDTH} height={HEIGHT} fill="#fff" />
            {GAPS.map((d, i) => (
              <path key={`${i}-${cycle}`} d={d} fill="#000" className={`logo-hole logo-hole-${i + 1}`}
                    // The outermost cutout is the last to finish a ripple, which ends it.
                    onAnimationEnd={i === 0 ? onRippleEnd : undefined}
                    style={mode ? undefined : ({ opacity: 1 - (gaps?.[i] ?? 0) } as CSSProperties)} />
            ))}
          </mask>
          <path d={SOLID} mask={`url(#${id})`} />
        </>
      ) : (
        <path d={MARK} />
      )}
    </svg>
  )
}
