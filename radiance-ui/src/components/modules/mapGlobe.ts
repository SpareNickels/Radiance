// The globe view of the Map module: an orthographic projection drawn straight onto a canvas, no 3D library.
// Everything goes through one function, project(lat, lon, altitude), so contact lines can lift off the surface
// as arcs and still be hidden correctly when they pass behind the planet.

import { distanceKm, greatCircle, type LatLon } from '../../lib/geo'
import { subsolarPoint } from '../../lib/sun'
import type { Hit, Station } from './MapPanel'
import { ionoColor, type IonoLine } from '../../lib/ionosphere'

export interface GlobeView { lon: number; lat: number; z: number }   // the point facing you, and zoom
export const GLOBE_MAX_ZOOM = 4
const DEG = 180 / Math.PI
const rad = (d: number) => d * Math.PI / 180

export interface GlobeScene {
  view: GlobeView; w: number; h: number; dpr: number
  night: boolean; grid: boolean; arc: boolean; spokes: boolean; arcs: boolean
  maxAgeMs: number; stations: Station[]; iono: IonoLine[]
  rx: LatLon | null; home: LatLon | null; when: Date
  land: [number, number][][] | null
  colors: { you: string; rx: string; heard: string; sun: string }
  theme: { accent: string; dim: string; bg: string; border: string }
}

/** Radius of the globe in pixels. */
export const globeRadius = (w: number, h: number, z: number) => Math.min(w, h) / 2 * 0.9 * z

interface P { x: number; y: number; vis: boolean; ux: number; uy: number }

function projector(v: GlobeView, cx: number, cy: number, R: number) {
  const l0 = rad(v.lon), sp0 = Math.sin(rad(v.lat)), cp0 = Math.cos(rad(v.lat))
  return (lat: number, lon: number, alt = 0): P => {
    const p = rad(lat), dl = rad(lon) - l0
    const cp = Math.cos(p), sp = Math.sin(p)
    const x = cp * Math.sin(dl), y = cp0 * sp - sp0 * cp * Math.cos(dl), zc = sp0 * sp + cp0 * cp * Math.cos(dl)
    const r = 1 + alt
    // Visible if it faces us, or it is high enough to clear the planet's outline.
    return { x: cx + R * r * x, y: cy - R * r * y, vis: zc >= 0 || r * Math.hypot(x, y) > 1, ux: x, uy: y }
  }
}

function strokeVisible(ctx: CanvasRenderingContext2D, pts: P[]) {
  ctx.beginPath()
  pts.forEach((p, i) => { if (i > 0 && p.vis && pts[i - 1].vis) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y) })
  ctx.stroke()
}

/** Light and dark on the sphere, from the sun's elevation at each pixel (a dot product with the sun direction). */
function nightDisc(v: GlobeView, when: Date): HTMLCanvasElement {
  const S = 128
  const c = document.createElement('canvas'); c.width = S; c.height = S
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(S, S)
  const sun = subsolarPoint(when)
  const l0 = rad(v.lon), sp0 = Math.sin(rad(v.lat)), cp0 = Math.cos(rad(v.lat))
  const ps = rad(sun.lat), dl = rad(sun.lon) - l0
  // The sun's direction in screen space (x right, y up, z toward the viewer).
  const sx = Math.cos(ps) * Math.sin(dl), sy = cp0 * Math.sin(ps) - sp0 * Math.cos(ps) * Math.cos(dl), sz = sp0 * Math.sin(ps) + cp0 * Math.cos(ps) * Math.cos(dl)
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const x = (i + 0.5) / S * 2 - 1, y = 1 - (j + 0.5) / S * 2, rr = x * x + y * y
    if (rr > 1) continue
    const z = Math.sqrt(1 - rr)
    const e = Math.asin(Math.max(-1, Math.min(1, x * sx + y * sy + z * sz))) * DEG
    const o = (j * S + i) * 4
    if (e >= 0) { img.data[o] = 0; img.data[o + 1] = 160; img.data[o + 2] = 200; img.data[o + 3] = Math.round(Math.min(1, e / 30) * 0.11 * 255) }
    else { const k = Math.min(1, -e / 18); img.data[o] = 0; img.data[o + 1] = 2; img.data[o + 2] = 5; img.data[o + 3] = Math.round(k * 0.8 * 255) }
  }
  ctx.putImageData(img, 0, 0)
  return c
}

export function drawGlobe(canvas: HTMLCanvasElement, s: GlobeScene): Hit[] {
  const hits: Hit[] = []
  const { w, h, dpr, colors: C, theme } = s
  // Resizing a canvas throws away and reallocates its pixels, so only do it when the size really changed.
  const W = Math.round(w * dpr), H = Math.round(h * dpr)
  const ctx = canvas.getContext('2d')!
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H }
  else if (typeof ctx.reset === 'function') ctx.reset()                  // fresh state and a clear canvas, as after a resize
  else { canvas.width = W }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const cx = w / 2, cy = h / 2, R = globeRadius(w, h, s.view.z)
  const project = projector(s.view, cx, cy, R)
  const addHit = (hit: Hit) => { if (hit.x > -hit.r && hit.x < w + hit.r && hit.y > -hit.r && hit.y < h + hit.r) hits.push(hit) }

  ctx.fillStyle = theme.bg; ctx.fillRect(0, 0, w, h)

  // The planet.
  ctx.save()
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip()
  const body = ctx.createRadialGradient(cx - R * 0.25, cy - R * 0.3, R * 0.1, cx, cy, R)
  body.addColorStop(0, '#0a1319'); body.addColorStop(1, '#050709')
  ctx.fillStyle = body; ctx.fillRect(cx - R, cy - R, R * 2, R * 2)

  if (s.grid) {
    ctx.strokeStyle = 'rgba(0,212,255,0.10)'; ctx.lineWidth = 1
    for (let lon = -180; lon < 180; lon += 30) strokeVisible(ctx, Array.from({ length: 61 }, (_, i) => project(-90 + i * 3, lon)))
    for (let lat = -60; lat <= 60; lat += 30) strokeVisible(ctx, Array.from({ length: 121 }, (_, i) => project(lat, -180 + i * 3)))
  }

  if (s.land) {
    const fill = new Path2D(), line = new Path2D()
    for (const ring of s.land) {
      const pts = ring.map(([lon, lat]) => project(lat, lon))
      if (!pts.some(p => p.vis)) continue
      let prevQ: { x: number; y: number } | null = null, prevVis = true
      pts.forEach((p, i) => {
        // Points behind the planet are pinned to its edge (following the edge between them), so the land fill stays tidy.
        const hx = Math.hypot(p.ux, p.uy) || 1
        const q = p.vis ? { x: p.x, y: p.y } : { x: cx + R * p.ux / hx, y: cy - R * p.uy / hx }
        if (i === 0) { fill.moveTo(q.x, q.y); line.moveTo(q.x, q.y) }
        else {
          if (!p.vis && !prevVis && prevQ) {
            const a1 = Math.atan2(prevQ.y - cy, prevQ.x - cx), a2 = Math.atan2(q.y - cy, q.x - cx)
            let d = a2 - a1; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI
            for (let k = 1; k < Math.abs(d) / 0.1; k++) fill.lineTo(cx + R * Math.cos(a1 + Math.sign(d) * k * 0.1), cy + R * Math.sin(a1 + Math.sign(d) * k * 0.1))
          }
          fill.lineTo(q.x, q.y)
          if (p.vis && prevVis) line.lineTo(q.x, q.y); else line.moveTo(q.x, q.y)
        }
        prevQ = q; prevVis = p.vis
      })
      fill.closePath()
    }
    ctx.fillStyle = 'rgba(0,212,255,0.08)'; ctx.fill(fill, 'evenodd')
    ctx.strokeStyle = 'rgba(0,212,255,0.65)'; ctx.lineWidth = 0.9; ctx.lineJoin = 'round'
    ctx.shadowColor = 'rgba(0,212,255,0.55)'; ctx.shadowBlur = 3
    ctx.stroke(line)
    ctx.shadowBlur = 0
  }

  const sun = subsolarPoint(s.when)
  if (s.night) {
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(nightDisc(s.view, s.when), cx - R, cy - R, R * 2, R * 2)
    const tanD = Math.tan(rad(sun.lat)) || 1e-6
    ctx.strokeStyle = theme.dim; ctx.lineWidth = 1; ctx.setLineDash([3, 3])
    strokeVisible(ctx, Array.from({ length: 181 }, (_, i) => {
      const lon = -180 + i * 2
      return project(Math.atan(-Math.cos(rad(lon - sun.lon)) / tanD) * DEG, lon)
    }))
    ctx.setLineDash([])
  }
  ctx.restore()

  // The edge of the planet, with a faint atmosphere.
  ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(0,212,255,0.55)'; ctx.shadowColor = 'rgba(0,212,255,0.6)'; ctx.shadowBlur = 8
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke(); ctx.shadowBlur = 0
  ctx.strokeStyle = 'rgba(0,212,255,0.12)'; ctx.lineWidth = 3
  ctx.beginPath(); ctx.arc(cx, cy, R + 3, 0, Math.PI * 2); ctx.stroke()

  // Sub-solar point.
  const sp = project(sun.lat, sun.lon)
  if (s.night && sp.vis) { ctx.fillStyle = C.sun; ctx.shadowColor = C.sun; ctx.shadowBlur = 6; ctx.beginPath(); ctx.arc(sp.x, sp.y, 3, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0 }

  // Ionosphere contours (MUF or foF2), with the value at the middle of each line.
  if (s.iono.length) {
    ctx.lineWidth = 1.5; ctx.globalAlpha = 0.85; ctx.font = '9px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    for (const l of s.iono) {
      const pts = l.pts.map(([lon, lat]) => project(lat, lon))
      ctx.strokeStyle = ionoColor(l.value)
      ctx.beginPath()
      pts.forEach((p, i) => { if (i > 0 && p.vis && pts[i - 1].vis && Math.abs(l.pts[i][0] - l.pts[i - 1][0]) < 180) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y) })
      ctx.stroke()
      const mid = pts[pts.length >> 1]
      if (pts.length > 12 && mid.vis && Math.hypot(mid.ux, mid.uy) < 0.97) {
        ctx.globalAlpha = 1; ctx.fillStyle = 'rgba(6,8,9,0.8)'; ctx.fillRect(mid.x - 9, mid.y - 6, 18, 12)
        ctx.fillStyle = ionoColor(l.value); ctx.fillText(String(l.value), mid.x, mid.y + 0.5); ctx.globalAlpha = 0.85
      }
    }
    ctx.globalAlpha = 1; ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic'
  }

  // Contact lines: straight along the surface, or arcs that lift off it (higher for longer paths).
  const line = (a: LatLon, b: LatLon): P[] => {
    const km = distanceKm(a, b), peak = s.arcs ? 0.03 + 0.2 * Math.min(1, km / 15000) : 0
    const n = Math.max(24, Math.min(72, Math.round(km / 250)))
    return greatCircle(a, b, n).map((p, i) => project(p.lat, p.lon, peak * Math.sin(Math.PI * i / n)))
  }
  const fade = (st: Station) => Math.max(0.25, 1 - 0.75 * st.ageMs / s.maxAgeMs)
  const ordered = [...s.stations].sort((a, b) => b.ageMs - a.ageMs)

  if (s.arc && s.rx && s.home) {
    ctx.strokeStyle = theme.accent; ctx.lineWidth = 1.4; ctx.shadowColor = theme.accent; ctx.shadowBlur = 6
    strokeVisible(ctx, line(s.home, s.rx)); ctx.shadowBlur = 0
  }
  if (s.spokes && s.rx) {
    ctx.lineWidth = 1
    for (const st of ordered) {
      const pts = line(s.rx, st), a = fade(st)
      const g = ctx.createLinearGradient(pts[0].x, pts[0].y, pts[pts.length - 1].x, pts[pts.length - 1].y)
      g.addColorStop(0, `rgba(0,212,255,${(0.55 * a).toFixed(3)})`); g.addColorStop(1, `rgba(95,211,141,${(0.65 * a).toFixed(3)})`)
      ctx.strokeStyle = g; strokeVisible(ctx, pts)
    }
  }

  for (const st of ordered) {
    const p = project(st.lat, st.lon)
    if (!p.vis) continue
    ctx.globalAlpha = fade(st); ctx.fillStyle = C.heard; ctx.strokeStyle = C.heard; ctx.shadowColor = C.heard; ctx.shadowBlur = 5; ctx.lineWidth = 1.2
    ctx.beginPath()
    if (st.precise) { ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2); ctx.fill() } else { ctx.arc(p.x, p.y, 3.6, 0, Math.PI * 2); ctx.stroke() }
    ctx.shadowBlur = 0; ctx.globalAlpha = 1
    addHit({ x: p.x, y: p.y, r: 8, label: `${st.call}${st.country ? ' · ' + st.country : ''}${st.precise ? ' · ' + st.grid : ' · country only'}${st.snr !== null ? ` · ${st.snr} dB` : ''} · ${Math.max(0, Math.round(st.ageMs / 60000))} min ago` })
  }
  if (s.rx) {
    const p = project(s.rx.lat, s.rx.lon)
    if (p.vis) {
      ctx.strokeStyle = C.rx; ctx.fillStyle = C.rx; ctx.lineWidth = 1.4; ctx.shadowColor = C.rx; ctx.shadowBlur = 8
      addHit({ x: p.x, y: p.y, r: 9, label: 'Receiver' })
      ctx.beginPath(); ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath(); ctx.arc(p.x, p.y, 2, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0
    }
  }
  if (s.home) {
    const p = project(s.home.lat, s.home.lon)
    if (p.vis) {
      ctx.fillStyle = C.you; ctx.shadowColor = C.you; ctx.shadowBlur = 6
      addHit({ x: p.x, y: p.y, r: 9, label: 'You' })
      ctx.beginPath(); ctx.moveTo(p.x, p.y - 4); ctx.lineTo(p.x + 4, p.y); ctx.lineTo(p.x, p.y + 4); ctx.lineTo(p.x - 4, p.y); ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0
    }
  }

  ctx.strokeStyle = theme.border; ctx.lineWidth = 1
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1)
  return hits
}
