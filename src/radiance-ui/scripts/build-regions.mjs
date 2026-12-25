// Builds src/Radiance.Server/Data/regions.json, the boundary data the server uses to name the continent,
// country and state/region a receiver is in.
//
//   node scripts/build-regions.mjs <dir with the two Natural Earth files> [out]
//
// Input (Natural Earth, public domain, https://www.naturalearthdata.com), GeoJSON versions:
//   ne_10m_admin_1_states_provinces.geojson   states / provinces / regions of every country
//   ne_50m_admin_0_countries.geojson          countries, for their continent
//
// Output: simplified polygons, flat [x,y,x,y,...] rings rounded to 0.01 degree (about 1 km), plus a bounding box.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'

const dir = process.argv[2]
const out = process.argv[3] ?? join(import.meta.dirname, '..', '..', 'Radiance.Server', 'Data', 'regions.json')
if (!dir) { console.error('usage: node build-regions.mjs <dir> [out]'); process.exit(1) }

const read = f => JSON.parse(readFileSync(join(dir, f), 'utf8')).features
const admin1 = read('ne_10m_admin_1_states_provinces.geojson')
const admin0 = read('ne_50m_admin_0_countries.geojson')

const continentOf = new Map()
for (const f of admin0) {
  const p = f.properties
  for (const k of [p.ADM0_A3, p.ISO_A3, p.ISO_A3_EH, p.ADMIN]) if (k && k !== '-99') continentOf.set(k, p.CONTINENT)
}

// Douglas–Peucker on a closed ring (flat array of x,y pairs).
function simplify(pts, tol) {
  if (pts.length <= 4) return pts
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1
  const stack = [[0, pts.length - 1]]
  const t2 = tol * tol
  while (stack.length) {
    const [a, b] = stack.pop()
    const [ax, ay] = pts[a], [bx, by] = pts[b]
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy
    let worst = -1, wi = -1
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i]
      let d2
      if (len2 === 0) d2 = (px - ax) ** 2 + (py - ay) ** 2
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
        d2 = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2
      }
      if (d2 > worst) { worst = d2; wi = i }
    }
    if (worst > t2) { keep[wi] = 1; stack.push([a, wi], [wi, b]) }
  }
  return pts.filter((_, i) => keep[i])
}

const regions = []
let rings = 0
for (const f of admin1) {
  const p = f.properties
  const g = f.geometry
  if (!g) continue
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates
  const outPolys = []
  let minx = 181, miny = 91, maxx = -181, maxy = -91
  for (const poly of polys) {
    const outRings = []
    poly.forEach((ring, ri) => {
      const s = simplify(ring, 0.03)
      if (s.length < 4) { if (ri === 0) return; else return }
      const flat = []
      for (const [x, y] of s) {
        const rx = Math.round(x * 100) / 100, ry = Math.round(y * 100) / 100
        flat.push(rx, ry)
        if (ri === 0) { minx = Math.min(minx, rx); maxx = Math.max(maxx, rx); miny = Math.min(miny, ry); maxy = Math.max(maxy, ry) }
      }
      outRings.push(flat); rings++
    })
    if (outRings.length) outPolys.push(outRings)
  }
  if (!outPolys.length) continue
  const a3 = p.adm0_a3
  regions.push({
    n: p.name || p.name_en || '',
    c: p.admin,
    a: p.iso_a2 && p.iso_a2 !== '-99' ? p.iso_a2 : '',
    k: continentOf.get(a3) ?? continentOf.get(p.admin) ?? '',
    b: [minx, miny, maxx, maxy],
    p: outPolys,
  })
}

mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify({ source: 'Natural Earth (public domain), simplified', regions }))
console.log(`${regions.length} regions, ${rings} rings -> ${out}`)
