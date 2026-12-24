import { useEffect, useMemo, useRef, useState } from 'react'
import { feature } from 'topojson-client'
import type { Topology } from 'topojson-specification'
import RackModule, { type ModuleOption } from '../rack/RackModule'
import { fs } from '../../lib/fs'
import { useRadioLocation, parseLocationInput, latLonToGrid, gridToLatLon } from '../../lib/location'
import { showCallsign, useCallsign } from '../../store/callsignStore'
import { lookupCall, loadPrefixTable, onPrefixTableReady } from '../../lib/callsign'
import { useFt8Store } from '../../backends/ft8/ft8Engine'
import { useSettings, useModuleSetting } from '../../store/settingsStore'
import { useVisible } from '../../lib/visibility'
import { bearingDeg, distanceKm, greatCircle, type LatLon } from '../../lib/geo'
import { sunElevation, subsolarPoint } from '../../lib/sun'
import { useIono, retainIono, ionoColor, type IonoLine } from '../../lib/ionosphere'
import { drawGlobe, globeRadius, GLOBE_MAX_ZOOM, type GlobeView } from './mapGlobe'

const ID = 'MapPanel'
const HOME_MODULE = 'Location'
const HOME_KEY = 'home'      // the user's own position, shared by every radio
const mono = { fontFamily: 'var(--font-mono)' } as const

const OPTIONS: ModuleOption[] = [
  { key: 'view',  label: 'Display',            type: 'choice', default: 'map', choices: [['map', '2D'], ['globe', '3D']] },
  { key: 'spin',  label: 'Enable rotation (3D)', type: 'toggle', default: false },
  { key: 'lines', label: 'Line style',         type: 'choice', default: 'arcs', choices: [['arcs', 'Arcs'], ['straight', 'Straight']] },
  { key: 'night', label: 'Day / night',        type: 'toggle', default: true },
  { key: 'iono',  label: 'Ionosphere overlay', type: 'choice', default: 'off', choices: [['off', 'Off'], ['muf', 'MUF'], ['fof2', 'foF2']] },
  { key: 'grid',  label: 'Grid lines',         type: 'toggle', default: true },
  { key: 'arc',   label: 'Path to receiver',   type: 'toggle', default: false },
  { key: 'calls', label: 'Callsigns heard (FT8)', type: 'toggle', default: true },
  { key: 'age',   label: 'Keep callsigns for', type: 'choice', default: '15', choices: [['5', '5 min'], ['15', '15 min'], ['60', '1 hour']] },
  { key: 'spokes', label: 'Lines to callsigns', type: 'toggle', default: true },
  { key: 'pan',    label: 'Pan and zoom',       type: 'toggle', default: true },
  { key: 'legend', label: 'Legend',            type: 'toggle', default: true },
]

// One color per kind of thing, so the map reads at a glance.
const C_YOU = '#eaf6fb', C_RX = '#00d4ff', C_HEARD = '#5fd38d', C_SUN = '#ffb020'

export interface Station {
  call: string; lat: number; lon: number; precise: boolean   // precise: from a grid square in the message; else the country's reference point
  ageMs: number; text: string; snr: number | null; freqHz: number; country?: string; grid?: string
}
const NO_LINES: IonoLine[] = []
export interface Hit { x: number; y: number; r: number; label: string; call?: string }

// ── Coastlines ─────────────────────────────────────────────────────────────
// Natural Earth 110 m land, bundled (world-atlas), loaded on first use. Rings are cut at ±180°.

type Ring = [number, number][]
let landRings: Ring[] | null = null
let landLoad: Promise<Ring[]> | null = null

function loadLand(): Promise<Ring[]> {
  return landLoad ??= import('world-atlas/land-110m.json').then(m => {
    const topo = (m.default ?? m) as unknown as Topology
    const fc = feature(topo, topo.objects.land as never) as unknown as { features?: { geometry: { type: string; coordinates: unknown } }[]; geometry?: { type: string; coordinates: unknown } }
    const geoms = fc.features ? fc.features.map(f => f.geometry) : fc.geometry ? [fc.geometry] : []
    const rings: Ring[] = []
    for (const g of geoms) {
      if (g.type === 'Polygon') for (const r of g.coordinates as Ring[]) rings.push(r)
      else if (g.type === 'MultiPolygon') for (const p of g.coordinates as Ring[][]) for (const r of p) rings.push(r)
    }
    return (landRings = rings)
  })
}

// ── Drawing ────────────────────────────────────────────────────────────────

const css = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

function nightLayer(when: Date): HTMLCanvasElement {
  // One cell per 2°: the sun's elevation sets how dark it is, so twilight and the gray line fade in smoothly.
  const W = 180, H = 90
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(W, H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const e = sunElevation(90 - (y + 0.5) * 2, -180 + (x + 0.5) * 2, when)
    const o = (y * W + x) * 4
    if (e >= 0) {                                          // day: a faint cyan wash, strongest where the sun is high
      img.data[o] = 0; img.data[o + 1] = 160; img.data[o + 2] = 200
      img.data[o + 3] = Math.round(Math.min(1, e / 30) * 0.11 * 255)
    } else {                                               // twilight to full night, dark at astronomical night
      const k = Math.min(1, -e / 18)
      img.data[o] = 0; img.data[o + 1] = 2; img.data[o + 2] = 5
      img.data[o + 3] = Math.round(k * 0.8 * 255)
    }
  }
  ctx.putImageData(img, 0, 0)
  return c
}

export interface View { z: number; lon: number; lat: number }   // zoom factor and the point at the center
const HOME_VIEW: View = { z: 1, lon: 0, lat: 0 }
const MAX_ZOOM = 32

/** East-west the map wraps forever, so longitude is just folded back into range. North-south it stops
 *  with the poles at the center of the view (so any point can be centered), and is locked level when fully zoomed out. */
function clampView(v: View): View {
  const z = Math.min(MAX_ZOOM, Math.max(1, v.z))
  const maxLat = 90 * Math.min(1, 2 * (1 - 1 / z))
  return { z, lon: ((v.lon + 180) % 360 + 360) % 360 - 180, lat: Math.min(maxLat, Math.max(-maxLat, v.lat)) }
}

/** Zoom by a factor, keeping the geographic point under pixel (px, py) in place. */
function zoomView(v: View, px: number, py: number, f: number, width: number): View {
  const z = Math.min(MAX_ZOOM, Math.max(1, v.z * f)), h = width / 2
  const lonA = v.lon + (px - width / 2) / (width * v.z) * 360
  const latA = v.lat - (py - h / 2) / (h * v.z) * 180
  return { z, lon: lonA - (px - width / 2) / (width * z) * 360, lat: latA + (py - h / 2) / (h * z) * 180 }
}

interface Scene { view: View; w: number; h: number; dpr: number; night: boolean; grid: boolean; arc: boolean; spokes: boolean; arcs: boolean; maxAgeMs: number; stations: Station[]; rx: LatLon | null; home: LatLon | null; when: Date; iono: IonoLine[]; selected?: string | null }

function draw(canvas: HTMLCanvasElement, s: Scene): Hit[] {
  const hits: Hit[] = []
  const { w, h, dpr } = s
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const accent = css('--accent', '#00d4ff'), dim = css('--accent-dim', '#007a99')
  const { z, lon: clon, lat: clat } = s.view
  let shift = 0                                     // which copy of the world is being drawn (the map repeats east-west)
  const X = (lon: number) => w / 2 + (lon - clon) / 360 * w * z + shift
  const Y = (lat: number) => h / 2 + (clat - lat) / 180 * h * z

  ctx.fillStyle = css('--bg-deep', '#060809'); ctx.fillRect(0, 0, w, h)
  const northPole = Y(90), southPole = Y(-90)
  ctx.save()
  ctx.beginPath(); ctx.rect(0, northPole, w, southPole - northPole); ctx.clip()      // nothing is drawn beyond the poles
  // A curved contact line between two places (the short way round), bowing north so it reads as an arc.
  const curve = (a: LatLon, b: LatLon) => {
    const dl = ((b.lon - a.lon + 540) % 360) - 180
    const ax = X(a.lon), ay = Y(a.lat), bx = X(a.lon + dl), by = Y(b.lat)
    ctx.moveTo(ax, ay); ctx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 - Math.hypot(bx - ax, by - ay) * 0.3, bx, by)
  }
  const addHit = (hit: Hit) => { if (hit.x > -hit.r && hit.x < w + hit.r && hit.y > -hit.r && hit.y < h + hit.r) hits.push(hit) }

  for (const k of [-1, 0, 1]) {
  shift = k * w * z
  if (X(180) < 0 || X(-180) > w) continue

  if (s.grid) {
    ctx.strokeStyle = 'rgba(0,212,255,0.09)'; ctx.lineWidth = 1
    ctx.beginPath()
    const step = z < 2.5 ? 30 : z < 5 ? 10 : z < 12 ? 5 : z < 24 ? 2 : 1          // finer lines as you zoom in
    for (let lon = -180; lon < 180; lon += step) { ctx.moveTo(X(lon), northPole); ctx.lineTo(X(lon), southPole) }
    if (k === 0) for (let lat = -90 + step; lat < 90; lat += step) { ctx.moveTo(0, Y(lat)); ctx.lineTo(w, Y(lat)) }
    ctx.stroke()
    ctx.strokeStyle = 'rgba(0,212,255,0.13)'
    if (k === 0) { ctx.beginPath(); ctx.moveTo(0, Y(0)); ctx.lineTo(w, Y(0)); ctx.stroke() }
  }

  if (landRings) {
    const fill = new Path2D(), line = new Path2D()
    for (const ring of landRings) {
      ring.forEach(([lon, lat], i) => {
        const px = X(lon), py = Y(lat)
        if (i === 0) { fill.moveTo(px, py); line.moveTo(px, py); return }
        const [plon, plat] = ring[i - 1]
        fill.lineTo(px, py)
        // Rings are cut at ±180°: do not draw the seam across the map, nor the Antarctic edge at the pole.
        if (Math.abs(lon - plon) > 180 || (lat < -89.5 && plat < -89.5)) line.moveTo(px, py); else line.lineTo(px, py)
      })
      fill.closePath()
    }
    ctx.fillStyle = 'rgba(0,212,255,0.075)'; ctx.fill(fill, 'evenodd')
    ctx.strokeStyle = 'rgba(0,212,255,0.62)'; ctx.lineWidth = 0.9; ctx.lineJoin = 'round'
    ctx.shadowColor = 'rgba(0,212,255,0.55)'; ctx.shadowBlur = 3
    ctx.stroke(line)
    ctx.shadowBlur = 0
  }

  if (s.night) {
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(nightLayer(s.when), X(-180), Y(90), w * z, h * z)
    // The terminator itself: where the sun is on the horizon.
    const sun = subsolarPoint(s.when)
    const tanD = Math.tan(sun.lat * Math.PI / 180) || 1e-6
    ctx.strokeStyle = dim; ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.beginPath()
    for (let lon = -180; lon <= 180; lon += 2) {
      const lat = Math.atan(-Math.cos((lon - sun.lon) * Math.PI / 180) / tanD) * 180 / Math.PI
      if (lon === -180) ctx.moveTo(X(lon), Y(lat)); else ctx.lineTo(X(lon), Y(lat))
    }
    ctx.stroke(); ctx.setLineDash([])
    // Sub-solar point.
    ctx.fillStyle = C_SUN; ctx.shadowColor = C_SUN; ctx.shadowBlur = 6
    ctx.beginPath(); ctx.arc(X(sun.lon), Y(sun.lat), 3, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0
  }

  if (s.iono.length) {
    ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.font = '9px "Cascadia Mono", Consolas, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    for (const l of s.iono) {
      const color = ionoColor(l.value)
      ctx.strokeStyle = color; ctx.globalAlpha = 0.85; ctx.beginPath()
      l.pts.forEach(([lon, lat], i) => { if (i === 0 || Math.abs(lon - l.pts[i - 1][0]) > 180) ctx.moveTo(X(lon), Y(lat)); else ctx.lineTo(X(lon), Y(lat)) })
      ctx.stroke(); ctx.globalAlpha = 1
      if (l.pts.length > 12 && z >= 1) {                              // the value, on a dark chip, near the middle of the line
        const [lon, lat] = l.pts[l.pts.length >> 1], x = X(lon), y = Y(lat), t = String(l.value)
        if (x > 8 && x < w - 8) { ctx.fillStyle = 'rgba(6,8,9,0.8)'; ctx.fillRect(x - 9, y - 6, 18, 12); ctx.fillStyle = color; ctx.fillText(t, x, y + 0.5) }
      }
    }
    ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic'
  }

  if (s.arc && s.rx && s.home) {
    const pts = greatCircle(s.home, s.rx)
    ctx.strokeStyle = accent; ctx.lineWidth = 1.4; ctx.shadowColor = accent; ctx.shadowBlur = 6
    ctx.beginPath()
    if (s.arcs) curve(s.home, s.rx)
    else pts.forEach((p, i) => {
      const jump = i > 0 && Math.abs(p.lon - pts[i - 1].lon) > 180   // crossed the antimeridian: lift the pen
      if (i === 0 || jump) ctx.moveTo(X(p.lon), Y(p.lat)); else ctx.lineTo(X(p.lon), Y(p.lat))
    })
    ctx.stroke(); ctx.shadowBlur = 0
  }

  // Callsigns heard: newest and strongest-looking on top; they fade with age. Filled = exact grid, ring = country only.
  const fade = (st: Station) => Math.max(0.25, 1 - 0.75 * st.ageMs / s.maxAgeMs)
  const ordered = [...s.stations].sort((a, b) => b.ageMs - a.ageMs)   // oldest first, newest drawn last
  if (s.spokes && s.rx) {
    ctx.lineWidth = 0.8
    for (const st of ordered) {
      ctx.strokeStyle = `rgba(95,211,141,${(0.32 * fade(st)).toFixed(3)})`
      ctx.beginPath()
      if (s.arcs) curve(s.rx, st)
      else {
        const pts = greatCircle(s.rx, st)
        pts.forEach((p, i) => { const jump = i > 0 && Math.abs(p.lon - pts[i - 1].lon) > 180; if (i === 0 || jump) ctx.moveTo(X(p.lon), Y(p.lat)); else ctx.lineTo(X(p.lon), Y(p.lat)) })
      }
      ctx.stroke()
    }
  }
  const pick = s.selected ? ordered.find(st => st.call.toUpperCase() === s.selected) : undefined   // the callsign shown in the Callsign module
  if (pick && s.rx) {
    ctx.lineWidth = 1.8; ctx.strokeStyle = C_YOU; ctx.shadowColor = C_YOU; ctx.shadowBlur = 6
    ctx.beginPath()
    if (s.arcs) curve(s.rx, pick)
    else {
      const pts = greatCircle(s.rx, pick)
      pts.forEach((p, i) => { const jump = i > 0 && Math.abs(p.lon - pts[i - 1].lon) > 180; if (i === 0 || jump) ctx.moveTo(X(p.lon), Y(p.lat)); else ctx.lineTo(X(p.lon), Y(p.lat)) })
    }
    ctx.stroke(); ctx.shadowBlur = 0
  }
  for (const st of ordered) {
    const x = X(st.lon), y = Y(st.lat), a = fade(st)
    ctx.globalAlpha = a; ctx.fillStyle = C_HEARD; ctx.strokeStyle = C_HEARD; ctx.shadowColor = C_HEARD; ctx.shadowBlur = 5; ctx.lineWidth = 1.2
    ctx.beginPath()
    if (st.precise) { ctx.arc(x, y, 2.6, 0, Math.PI * 2); ctx.fill() }
    else { ctx.arc(x, y, 3.6, 0, Math.PI * 2); ctx.stroke() }
    ctx.shadowBlur = 0; ctx.globalAlpha = 1
    if (st === pick) { ctx.strokeStyle = C_YOU; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.stroke() }
    addHit({ x, y, r: 8, call: st.call, label: `${st.call}${st.country ? ' · ' + st.country : ''}${st.precise ? ' · ' + st.grid : ' · country only'}${st.snr !== null ? ` · ${st.snr} dB` : ''} · ${Math.max(0, Math.round(st.ageMs / 60000))} min ago` })
  }

  // Receiver: a ring with a dot. You: a small diamond.
  if (s.rx) {
    const x = X(s.rx.lon), y = Y(s.rx.lat)
    ctx.strokeStyle = C_RX; ctx.fillStyle = C_RX; ctx.lineWidth = 1.4; ctx.shadowColor = C_RX; ctx.shadowBlur = 8
    addHit({ x, y, r: 9, label: 'Receiver' })
    ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.stroke()
    ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0
  }
  if (s.home) {
    const x = X(s.home.lon), y = Y(s.home.lat)
    ctx.fillStyle = C_YOU; ctx.shadowColor = C_YOU; ctx.shadowBlur = 6
    addHit({ x, y, r: 9, label: 'You' })
    ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x + 4, y); ctx.lineTo(x, y + 4); ctx.lineTo(x - 4, y); ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0
  }

  }   // copies of the world

  ctx.restore()
  // The polar edges, when a pole is in view, then the frame.
  ctx.strokeStyle = 'rgba(0,212,255,0.25)'; ctx.lineWidth = 1; ctx.beginPath()
  for (const y of [northPole, southPole]) if (y > 0 && y < h) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(w, Math.round(y) + 0.5) }
  ctx.stroke()
  ctx.strokeStyle = css('--border-bright', '#2a3a47')
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1)
  return hits
}

// ── Module ─────────────────────────────────────────────────────────────────

export default function MapPanel() {
  const [night] = useModuleSetting(ID, 'night', true)
  const [ionoOpt] = useModuleSetting<'off' | 'muf' | 'fof2'>(ID, 'iono', 'off')
  const [grid]  = useModuleSetting(ID, 'grid', true)
  const [arc]   = useModuleSetting(ID, 'arc', false)
  const [calls] = useModuleSetting(ID, 'calls', true)
  const [age]   = useModuleSetting(ID, 'age', '15')
  const [spokes] = useModuleSetting(ID, 'spokes', true)
  const [legend] = useModuleSetting(ID, 'legend', true)
  const [pan] = useModuleSetting(ID, 'pan', true)
  const [viewMode] = useModuleSetting(ID, 'view', 'map')
  const [lines] = useModuleSetting(ID, 'lines', 'arcs')
  const [spinOpt] = useModuleSetting(ID, 'spin', false)
  const [paused, setPaused] = useState(false)   // the user has taken hold of the globe
  const globe = viewMode === 'globe'
  const box = useRef<HTMLDivElement>(null)
  const shown = useVisible(box)               // turning the globe is drawing only: it stops while nobody can see it
  const spinActive = globe && spinOpt && pan && !paused && shown
  const [gview, setGview] = useState<GlobeView | null>(null)   // null: facing the receiver
  const [view, setViewRaw] = useState<View>(HOME_VIEW)
  const setView = (f: (v: View) => View) => setViewRaw(v => clampView(f(v)))
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ dist: number } | null>(null)
  const decodes = useFt8Store(s => s.decodes)
  const [tableReady, setTableReady] = useState(false)
  const loc = useRadioLocation()
  const home = useSettings(s => s.modules[HOME_MODULE]?.[HOME_KEY]) as LatLon | undefined
  const setModule = useSettings(s => s.setModule)

  const canvas = useRef<HTMLCanvasElement>(null)
  const hits = useRef<Hit[]>([])
  const selCall = useCallsign(s => s.current)?.toUpperCase() ?? null
  const downAt = useRef<{ x: number; y: number } | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [width, setWidth] = useState(0)
  const [now, setNow] = useState(() => new Date())
  const [landReady, setLandReady] = useState(!!landRings)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => (ionoOpt === 'off' ? undefined : retainIono(ionoOpt)), [ionoOpt])
  const ionoLines = useIono(s => ionoOpt !== 'off' && s.kind === ionoOpt ? s.lines : NO_LINES)
  const ionoAt = useIono(s => s.fetched), ionoStatus = useIono(s => s.status)
  useEffect(() => {
    if (!landRings) void loadLand().then(() => setLandReady(true)).catch(() => setLandReady(true))
  }, [])
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(id) }, [])
  useEffect(() => { void loadPrefixTable().then(() => setTableReady(true)); return onPrefixTableReady(() => setTableReady(true)) }, [])
  useEffect(() => {
    const el = box.current; if (!el) return
    const ro = new ResizeObserver(() => { if (el.clientWidth) setWidth(Math.floor(el.clientWidth)) })   // nothing means off screen
    ro.observe(el); setWidth(Math.floor(el.clientWidth))
    return () => ro.disconnect()
  }, [])

  const maxAgeMs = (+age || 15) * 60_000
  // The newest decode of each station that sent a message: where it says it is (grid), else where its callsign belongs.
  const stations = useMemo<Station[]>(() => {
    if (!calls) return []
    const seen = new Map<string, Station>()
    for (const d of decodes) {          // newest first
      if (!d.from || seen.has(d.from)) continue
      const ageMs = now.getTime() - (d.slotStartMs + 15_000)
      if (ageMs > maxAgeMs) continue
      const info = lookupCall(d.from)
      const g = d.grid ? gridToLatLon(d.grid) : null
      const pos = g ?? (info ? { lat: info.lat, lon: info.lon } : null)
      if (!pos) continue
      seen.set(d.from, { call: d.from, ...pos, precise: !!g, ageMs: Math.max(0, ageMs), text: d.text, snr: d.snr, freqHz: d.freqHz, country: info?.country, grid: g ? d.grid : undefined })
    }
    return [...seen.values()]
  }, [decodes, calls, maxAgeMs, now, tableReady])  // eslint-disable-line react-hooks/exhaustive-deps

  const rx = loc ? { lat: loc.lat, lon: loc.lon } : null
  const homePt = home && typeof home.lat === 'number' ? home : null
  const gv: GlobeView = gview ?? { lon: rx?.lon ?? 0, lat: rx ? Math.max(-60, Math.min(60, rx.lat)) : 20, z: 1 }
  const height = globe ? Math.round(width * 0.7) : Math.round(width / 2)
  const wrapLon = (l: number) => ((l + 180) % 360 + 360) % 360 - 180
  const zoomGlobe = (f: number) => setGview(g => { const b = g ?? gv; return { ...b, z: Math.min(GLOBE_MAX_ZOOM, Math.max(1, b.z * f)) } })
  useEffect(() => {
    if (!canvas.current || width < 40) return
    const dpr = window.devicePixelRatio || 1, arcs = lines === 'arcs'
    hits.current = globe
      ? drawGlobe(canvas.current, { selected: selCall, view: pan ? gv : { ...gv, z: 1 }, w: width, h: height, dpr, night, grid, arc, spokes, arcs, maxAgeMs, stations, rx, home: homePt, when: now, iono: ionoLines, land: landRings,
          colors: { you: C_YOU, rx: C_RX, heard: C_HEARD, sun: C_SUN }, theme: { accent: css('--accent', '#00d4ff'), dim: css('--accent-dim', '#007a99'), bg: css('--bg-deep', '#060809'), border: css('--border-bright', '#2a3a47') } })
      : draw(canvas.current, { selected: selCall, view: pan ? view : HOME_VIEW, w: width, h: height, dpr, night, grid, arc, spokes, arcs, maxAgeMs, stations, rx, home: homePt, when: now, iono: ionoLines })
  }, [selCall, width, height, globe, gview, lines, view, pan, now, night, ionoLines, grid, arc, spokes, maxAgeMs, stations, rx?.lat, rx?.lon, homePt?.lat, homePt?.lon, landReady]) // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the globe (or switching rotation off) clears a pause, so the next visit starts turning straight away.
  const spinShowing = globe && spinOpt
  const [wasShowing, setWasShowing] = useState(spinShowing)
  if (wasShowing !== spinShowing) { setWasShowing(spinShowing); if (!spinShowing) setPaused(false) }

  // Slow rotation: about one turn a minute, ~20 frames a second (a step is under a pixel), only while it is switched on and the globe is showing.
  useEffect(() => {
    if (!spinActive) return
    let raf = 0, last = performance.now(), acc = 0
    const home: GlobeView = { lon: rx?.lon ?? 0, lat: rx ? Math.max(-60, Math.min(60, rx.lat)) : 20, z: 1 }
    const step = (t: number) => {
      acc += t - last; last = t
      if (acc >= 50) {
        const dlon = acc / 1000 * 6; acc = 0
        setGview(g => { const b = g ?? home; return { ...b, lon: ((b.lon + dlon + 180) % 360 + 360) % 360 - 180 } })
      }
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [spinActive, rx?.lat, rx?.lon])  // eslint-disable-line react-hooks/exhaustive-deps

  // Ctrl/⌘ + wheel (and a trackpad pinch) zooms; a plain wheel still scrolls the page past the map.
  useEffect(() => {
    const el = canvas.current; if (!el || !pan) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const px = e.clientX - r.left, py = e.clientY - r.top, f = Math.exp(-e.deltaY * 0.01)
      if (globe) zoomGlobe(f); else setViewRaw(v => clampView(zoomView(v, px, py, f, r.width)))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [pan, globe])  // eslint-disable-line react-hooks/exhaustive-deps

  const pinchPts = () => [...pointers.current.values()]
  const pinchDist = () => { const [a, b] = pinchPts(); return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0 }
  const pinchMid = (r: DOMRect) => { const [a, b] = pinchPts(); return { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top } }
  /** Zoom by a factor, keeping the spot under (px, py) where it is. */
  function zoomAt(px: number, py: number, f: number) { setView(v => zoomView(v, px, py, f, width)) }

  function saveHome() {
    if (!text.trim()) { setModule(HOME_MODULE, HOME_KEY, undefined); setEditing(false); setNote(''); return }
    const p = parseLocationInput(text)
    if (!p) { setNote('Try a grid square (EM40) or latitude, longitude.'); return }
    setModule(HOME_MODULE, HOME_KEY, p); setEditing(false); setNote('')
  }
  function useBrowserLocation() {
    if (!navigator.geolocation) { setNote('This browser cannot share your location.'); return }
    setNote('Asking your browser…')
    navigator.geolocation.getCurrentPosition(
      pos => { setModule(HOME_MODULE, HOME_KEY, { lat: +pos.coords.latitude.toFixed(3), lon: +pos.coords.longitude.toFixed(3) }); setEditing(false); setNote('') },
      () => setNote('Location was not shared. Enter a grid square instead.'),
      { maximumAge: 600_000, timeout: 10_000 })
  }

  const dist = rx && homePt ? Math.round(distanceKm(homePt, rx)) : null
  const brg  = rx && homePt ? Math.round(bearingDeg(homePt, rx)) : null
  const link = { ...mono, fontSize: fs(9), background: 'none', border: 'none', color: 'var(--accent-dim)', cursor: 'pointer', padding: 0 } as const

  return (
    <RackModule moduleId={ID} title="Map" options={OPTIONS}>
      <div ref={box} style={{ width: '100%', position: 'relative' }}>
        <canvas ref={canvas}
                // Zoomed in, one finger pans the map; zoomed out it scrolls the page as usual (pinch still zooms).
                style={{ display: 'block', width: '100%', height, touchAction: pan && (globe || view.z > 1) ? 'none' : 'pan-y', cursor: pan && (globe || view.z > 1) ? 'grab' : 'default' }}
                onPointerLeave={e => { if (e.pointerType === 'mouse') setHover(null) }}
                onPointerDown={e => {
                  if (!pan) return
                  e.currentTarget.setPointerCapture(e.pointerId)
                  downAt.current = { x: e.clientX, y: e.clientY }
                  pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
                  gesture.current = pointers.current.size === 2 ? { dist: pinchDist() } : null
                }}
                onPointerUp={e => { pointers.current.delete(e.pointerId); gesture.current = null }}
                onPointerCancel={e => { pointers.current.delete(e.pointerId); gesture.current = null }}
                onPointerMove={e => {
                  const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top
                  const prev = pointers.current.get(e.pointerId)
                  if (pan && prev) {
                    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
                    if (pointers.current.size === 2 && gesture.current) {           // pinch
                      const d = pinchDist(), mid = pinchMid(r)
                      if (gesture.current.dist > 0) { if (globe) zoomGlobe(d / gesture.current.dist); else zoomAt(mid.x, mid.y, d / gesture.current.dist) }
                      gesture.current = { dist: d }
                      return
                    }
                    if (pointers.current.size === 1 && globe) {                     // rotate the globe
                      const dx = e.clientX - prev.x, dy = e.clientY - prev.y
                      setPaused(true)                                               // moving the globe pauses the rotation
                      setGview(g => { const b = g ?? gv, R = globeRadius(width, height, b.z); return { z: b.z, lon: wrapLon(b.lon - dx / R * 57.3), lat: Math.max(-90, Math.min(90, b.lat + dy / R * 57.3)) } })
                      setHover(null)
                      return
                    }
                    if (pointers.current.size === 1 && view.z > 1) {                // drag
                      const dx = e.clientX - prev.x, dy = e.clientY - prev.y
                      setView(v => ({ ...v, lon: v.lon - dx / (width * v.z) * 360, lat: v.lat + dy / ((width / 2) * v.z) * 180 }))
                      setHover(null)
                      return
                    }
                  }
                  let best: Hit | null = null, bd = Infinity
                  for (const h of hits.current) { const d = Math.hypot(h.x - x, h.y - y); if (d <= h.r && d < bd) { best = h; bd = d } }
                  setHover(best ? best.label : null)
                }}
                onClick={e => {                                                       // a click (not a drag) on a callsign shows it in the Callsign module
                  const d = downAt.current
                  if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return
                  const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top
                  let best: Hit | null = null, bd = Infinity
                  for (const h of hits.current) { const dd = Math.hypot(h.x - x, h.y - y); if (dd <= h.r + 3 && dd < bd) { best = h; bd = dd } }
                  if (best?.call) showCallsign(best.call)
                }}
                onDoubleClick={e => { if (!pan) return; if (globe) { zoomGlobe(1.6); return } const r = e.currentTarget.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, 2) }} />
        {globe && spinOpt && pan && paused && (
          <div style={{ position: 'absolute', top: 6, left: 6 }}>
            <MapBtn label="Rotate" title="Turn the globe slowly again" wide onClick={() => setPaused(false)} />
          </div>
        )}
        {pan && (
          <div style={{ position: 'absolute', top: 6, right: 6, display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-end' }}>
            <div style={{ display: 'flex', gap: 3 }}>
              <MapBtn label="+" title="Zoom in" onClick={() => globe ? zoomGlobe(1.6) : zoomAt(width / 2, width / 4, 1.6)} disabled={(globe ? gv.z : view.z) >= (globe ? GLOBE_MAX_ZOOM : MAX_ZOOM)} />
              <MapBtn label="−" title="Zoom out" onClick={() => globe ? zoomGlobe(1 / 1.6) : zoomAt(width / 2, width / 4, 1 / 1.6)} disabled={(globe ? gv.z : view.z) <= 1} />
            </div>
            {(globe ? gview !== null : (view.z !== 1 || view.lon !== 0 || view.lat !== 0)) &&
              <MapBtn label="Reset" title={globe ? 'Face the receiver again' : 'Back to the whole world'} onClick={() => globe ? setGview(null) : setViewRaw(HOME_VIEW)} wide />}
          </div>
        )}
      </div>
      {legend && (
        <div style={{ ...mono, fontSize: fs(8), color: 'var(--text-secondary)', marginTop: 4, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <Key color={C_YOU} shape="diamond" label="You" />
          <Key color={C_RX} shape="ring" label="Receiver" />
          {calls && <><Key color={C_HEARD} shape="dot" label="Heard (grid)" /><Key color={C_HEARD} shape="hollow" label="Heard (country)" /></>}
          {night && <Key color={C_SUN} shape="dot" label="Sun overhead" />}
        </div>
      )}
      {ionoOpt !== 'off' && (
        <div style={{ ...mono, fontSize: fs(8), color: 'var(--text-secondary)', marginTop: 4 }}>
          {ionoStatus === 'error' ? <span style={{ color: 'var(--warn)' }}>Ionosphere map unavailable right now.</span> : <>
            <span>{ionoOpt === 'muf' ? 'MUF (3000 km path), MHz: ' : 'foF2, MHz: '}</span>
            {[...new Set(ionoLines.map(l => l.value))].sort((a, b) => a - b).map(v => <span key={v} style={{ color: ionoColor(v), marginRight: 6 }}>{v}</span>)}
            {ionoAt > 0 && <span style={{ color: 'var(--text-dim)' }}> · {new Date(ionoAt).toISOString().slice(11, 16)}Z · KC2G, GIRO ionosondes</span>}
          </>}
        </div>
      )}
      <div style={{ ...mono, fontSize: fs(9), color: 'var(--text-secondary)', marginTop: 5, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'baseline' }}>
        {hover ? <span style={{ color: 'var(--text-primary)' }}>{hover}</span> : <>
        <span style={{ color: C_RX }}>◎ {loc ? (loc.place ?? loc.grid) : 'receiver location unknown'}</span>
        {homePt
          ? <span style={{ color: C_YOU }}>◆ {latLonToGrid(homePt.lat, homePt.lon).slice(0, 6)}</span>
          : <span style={{ color: 'var(--text-dim)' }}>◆ you: not set</span>}
        {dist !== null && brg !== null && <span>{dist.toLocaleString()} km · {String(brg).padStart(3, '0')}°</span>}
        {calls && stations.length > 0 && <span style={{ color: C_HEARD }}>● {stations.length} heard</span>}
        <button style={link} onClick={() => { setText(''); setEditing(e => !e) }} title="Where you are, so the map can draw the path to the receiver">{homePt ? 'change' : 'set my location'}</button>
        </>}
      </div>
      {editing && (
        <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
          <input className="ctrl-input" autoFocus value={text} placeholder="EM40wa  or  30.02, -90.12 (blank = clear)" style={{ flex: 1 }}
                 onChange={e => { setText(e.target.value); setNote('') }}
                 onKeyDown={e => { if (e.key === 'Enter') saveHome(); if (e.key === 'Escape') setEditing(false) }} />
          <button className="rack-tool-btn" onClick={saveHome}>Set</button>
          <button className="rack-tool-btn" onClick={useBrowserLocation} title="Ask the browser for your position (stays on this device)">Use GPS</button>
        </div>
      )}
      {note && <div style={{ ...mono, fontSize: fs(9), color: 'var(--warn)', marginTop: 3 }}>{note}</div>}
    </RackModule>
  )
}

/** One legend entry: a swatch drawn like its marker on the map, then its name. */
function Key({ color, shape, label }: { color: string; shape: 'diamond' | 'ring' | 'dot' | 'hollow'; label: string }) {
  const size = 9
  const common = { width: size, height: size, display: 'inline-block', flexShrink: 0 } as const
  const mark =
    shape === 'diamond' ? <span style={{ ...common, background: color, transform: 'rotate(45deg) scale(.75)', boxShadow: `0 0 4px ${color}` }} /> :
    shape === 'ring'    ? <span style={{ ...common, border: `1.5px solid ${color}`, borderRadius: '50%', boxShadow: `0 0 4px ${color}` }} /> :
    shape === 'hollow'  ? <span style={{ ...common, border: `1.2px solid ${color}`, borderRadius: '50%' }} /> :
                          <span style={{ ...common, background: color, borderRadius: '50%', transform: 'scale(.7)', boxShadow: `0 0 4px ${color}` }} />
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>{mark}{label}</span>
}

function MapBtn({ label, title, onClick, disabled, wide }: { label: string; title: string; onClick: () => void; disabled?: boolean; wide?: boolean }) {
  return (
    <button onClick={onClick} title={title} disabled={disabled}
            style={{ fontFamily: 'var(--font-mono)', fontSize: fs(wide ? 9 : 12), lineHeight: 1, minWidth: wide ? undefined : 26, height: 24, padding: wide ? '0 8px' : 0,
                     background: 'rgba(6,8,9,0.82)', color: disabled ? 'var(--text-dim)' : 'var(--accent)', border: '1px solid var(--border-bright)', borderRadius: 3, cursor: disabled ? 'default' : 'pointer' }}>
      {label}
    </button>
  )
}
