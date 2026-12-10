import { useEffect, useState, type RefObject } from 'react'

// "Can the user see this right now?" for things that only draw, such as animation loops and canvases.
// Not visible means: the browser tab is hidden, the element is scrolled out of view, or its module is
// folded to its title bar (the body then has no height, so nothing intersects).
//
// Use it to skip DRAWING only. Anything that gathers or decodes data (the FT8 engine, the other decoders,
// the audio, the rows a waterfall keeps) must keep running, because other modules show its results.

/** Calls `onChange` whenever visibility of any of the elements changes (and once on the first reading). */
export function watchVisible(els: Element[], onChange: (visible: boolean) => void): () => void {
  const seen = new Set<Element>()
  let last: boolean | null = null
  const update = () => {
    const v = document.visibilityState === 'visible' && seen.size > 0
    if (v !== last) { last = v; onChange(v) }
  }
  const io = new IntersectionObserver(entries => {
    // A folded module clips its body to nothing, which the browser still reports as "intersecting" (an empty overlap
    // touching the edge), so also require that some area is really showing.
    for (const e of entries) {
      if (e.isIntersecting && e.intersectionRect.width > 0 && e.intersectionRect.height > 0) seen.add(e.target)
      else seen.delete(e.target)
    }
    update()
  }, { threshold: [0, 0.0001] })   // the extra threshold makes "fully clipped away" a change worth reporting
  els.forEach(el => io.observe(el))
  document.addEventListener('visibilitychange', update)
  return () => { io.disconnect(); document.removeEventListener('visibilitychange', update) }
}

/** True while the element is on screen. Assumed visible until the first reading arrives. */
export function useVisible(ref: RefObject<Element | null>): boolean {
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    return watchVisible([el], setVisible)
  }, [ref])
  return visible
}
