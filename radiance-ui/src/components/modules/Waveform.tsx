import { useEffect, useRef } from 'react'
import { webAudio } from '../../backends/web/webAudio'
import RackModule from '../rack/RackModule'
import { fs } from '../../lib/fs'
import { useModuleSize } from '../../lib/moduleSize'
import { useSettings } from '../../store/settingsStore'
import { watchVisible } from '../../lib/visibility'

// Streaming audio waveform: new audio enters at the right edge and scrolls left,
// drawn as per-column min/max envelopes (like a hardware scope in roll mode).
// Taps the decoded audio directly, so it runs whether or not you are listening.

const WINDOWS = [2, 4, 8] as const   // seconds across the screen
const GAINS   = [1, 2, 4, 8] as const

export default function Waveform() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // Saved with the other module settings, so the choice survives a reload.
  const mod = useSettings(s => s.modules.Waveform)
  const setModule = useSettings(s => s.setModule)
  const windowSec = (WINDOWS as readonly unknown[]).includes(mod?.windowSec) ? mod!.windowSec as number : 4
  const gain = (GAINS as readonly unknown[]).includes(mod?.gain) ? mod!.gain as number : 2
  const setWindowSec = (v: number) => setModule('Waveform', 'windowSec', v)
  const setGain = (v: number) => setModule('Waveform', 'gain', v)
  const cfg = useRef({ windowSec: 4, gain: 2 })
  useEffect(() => { cfg.current = { windowSec, gain } }, [windowSec, gain])

  useEffect(() => {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!

    // Pending samples collected between animation frames.
    let pending: Float32Array[] = []
    let rate = 12000
    // Partial column accumulator.
    let colMin = 1, colMax = -1, colCount = 0
    let rafId = 0

    // Only the drawing stops while the scope can't be seen (folded, scrolled away, tab hidden).
    let visible = true
    const unsub = webAudio.subscribe((samples, r) => {
      rate = r
      if (!visible) return
      pending.push(samples)
      if (pending.length > 200) pending = pending.slice(-100)   // tab hidden: don't grow forever
    })

    function resize() {
      if (!canvas.clientWidth || !canvas.clientHeight) return   // off screen: keep the size it had
      const dpr = window.devicePixelRatio || 1
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr))
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr))
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    }
    // Measure on resize, not every frame (reading the size each frame forces a layout).
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    resize()

    function frame() {
      rafId = requestAnimationFrame(frame)
      const W = canvas.width, H = canvas.height, mid = H / 2
      const { windowSec: win, gain: g } = cfg.current
      const spc = (rate * win) / W            // samples per pixel column

      // Build the new columns from everything received this frame.
      const cols: Array<[number, number]> = []
      for (const chunk of pending) {
        for (let i = 0; i < chunk.length; i++) {
          const v = chunk[i]
          if (v < colMin) colMin = v
          if (v > colMax) colMax = v
          if (++colCount >= spc) {
            cols.push([colMin, colMax])
            colMin = 1; colMax = -1; colCount = 0
          }
        }
      }
      pending = []
      if (cols.length === 0) return
      const n = Math.min(cols.length, W)

      // Scroll left by n columns, then draw the new ones at the right edge.
      ctx.globalCompositeOperation = 'copy'
      ctx.drawImage(canvas, -n, 0)
      ctx.globalCompositeOperation = 'source-over'
      ctx.clearRect(W - n, 0, n, H)

      const start = cols.length - n
      for (let k = 0; k < n; k++) {
        const [lo, hi] = cols[start + k]
        const x = W - n + k
        const y1 = mid - Math.max(-1, Math.min(1, hi * g)) * mid * 0.95
        const y2 = mid - Math.max(-1, Math.min(1, lo * g)) * mid * 0.95
        const h = Math.max(1, y2 - y1)
        ctx.fillStyle = 'rgba(0, 212, 255, 0.28)'          // glow
        ctx.fillRect(x, y1 - 1, 1, h + 2)
        ctx.fillStyle = '#7ff0ff'                           // trace
        ctx.fillRect(x, y1, 1, h)
      }
    }
    rafId = requestAnimationFrame(frame)
    const stopWatching = watchVisible([canvas], v => {
      if (v === visible) return
      visible = v
      if (v) { pending = []; resize(); if (!rafId) rafId = requestAnimationFrame(frame) }
      else { cancelAnimationFrame(rafId); rafId = 0 }
    })

    return () => { cancelAnimationFrame(rafId); stopWatching(); ro.disconnect(); unsub() }
  }, [])

  const chip = (on: boolean): React.CSSProperties => ({
    fontFamily: 'var(--font-mono)', fontSize: fs(9), padding: '2px 6px', cursor: 'pointer',
    background: on ? 'var(--accent-glow)' : '#0a0d0f',
    border: `1px solid ${on ? 'var(--accent-dim)' : 'var(--border)'}`,
    color: on ? 'var(--accent)' : 'var(--text-dim)',
  })

  const cond = useModuleSize('Waveform').size === 'condensed'

  return (
    <RackModule moduleId="Waveform" title="Waveform" isDisplay condensed
                meta={<span>{windowSec}s · ×{gain}</span>}>
      {/* CRT bezel: graticule is CSS so the canvas can stay transparent while scrolling */}
      <div className="wave-wrap" style={{
        position: 'relative', background: '#04080a',
        backgroundImage: [
          'linear-gradient(to right, rgba(0,212,255,0.07) 1px, transparent 1px)',
          'linear-gradient(to bottom, rgba(0,212,255,0.07) 1px, transparent 1px)',
          'linear-gradient(to bottom, transparent calc(50% - 0.5px), rgba(0,212,255,0.22) calc(50% - 0.5px), rgba(0,212,255,0.22) calc(50% + 0.5px), transparent calc(50% + 0.5px))',
        ].join(','),
        backgroundSize: '10% 100%, 100% 25%, 100% 100%',
        border: '1px solid var(--border)',
        boxShadow: 'inset 0 0 24px rgba(0,0,0,0.9)',
      }}>
        <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
      </div>

      {!cond && <div style={{ display: 'flex', gap: '4px 10px', paddingTop: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
          <span className="ctrl-label">Time</span>
          {WINDOWS.map(w => <button key={w} style={chip(w === windowSec)} onClick={() => setWindowSec(w)}>{w}s</button>)}
        </div>
        <div style={{ display: 'flex', gap: 2, alignItems: 'center' }}>
          <span className="ctrl-label">Gain</span>
          {GAINS.map(v => <button key={v} style={chip(v === gain)} onClick={() => setGain(v)}>×{v}</button>)}
        </div>
      </div>}
    </RackModule>
  )
}
