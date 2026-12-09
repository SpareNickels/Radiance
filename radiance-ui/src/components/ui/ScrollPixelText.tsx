import { useEffect, useRef, useState } from 'react'
import PixelText, { textCols, usePitch } from './PixelText'

const STEP_MS = 110      // one dot column per step, like a real ticker
const HOLD_MS = 1600     // rest at the start so the beginning can be read
const GAP = 8            // blank columns between the end of the text and its next pass

/** Dot-matrix text that fills the width it is given. If it does not fit, it scrolls round a column at a time
 *  while the dots stay where they are. Holds still for people who prefer reduced motion. */
export default function ScrollPixelText({ text, cell = 2 }: { text: string; cell?: number }) {
  const box = useRef<HTMLSpanElement>(null)
  const pitch = usePitch(cell)
  const [width, setWidth] = useState(0)
  const [offset, setOffset] = useState(0)
  const total = textCols(text)
  const visible = Math.max(1, Math.floor(width / pitch))
  const scrolls = width > 0 && total > visible && !window.matchMedia('(prefers-reduced-motion: reduce)').matches

  useEffect(() => {
    const el = box.current; if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    setWidth(el.clientWidth)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    setOffset(0)
    if (!scrolls) return
    const period = total + GAP
    let t: number, o = 0
    const tick = () => {
      o = (o + 1) % period
      setOffset(o)
      t = window.setTimeout(tick, o === 0 ? HOLD_MS : STEP_MS)
    }
    t = window.setTimeout(tick, HOLD_MS)
    return () => clearTimeout(t)
  }, [scrolls, total, text])

  return (
    <span ref={box} style={{ flex: 1, minWidth: 0, overflow: 'hidden', display: 'block' }}>
      {width > 0 && <PixelText text={text} cell={cell} cols={Math.min(visible, scrolls ? visible : total)} offset={offset} period={scrolls ? total + GAP : undefined} />}
    </span>
  )
}
