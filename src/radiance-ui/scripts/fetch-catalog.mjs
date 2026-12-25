// Takes a one-off snapshot of the receiverbook.de directory and writes the KiwiSDR
// entries to public/catalog/kiwisdr.json, which the app serves as a static file.
//
//   npm run catalog
//
// Why a script: receiverbook sends no CORS headers, so a browser can't read it
// directly. Run this occasionally (it makes ONE request) and commit or ship the result.
// The directory embeds its data as `var receivers = [...]` in the map page; if that
// changes shape this script fails loudly instead of writing a broken file.

import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SOURCE = 'https://www.receiverbook.de/map'
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'catalog', 'kiwisdr.json')

const res = await fetch(SOURCE, { headers: { 'User-Agent': 'Radiance catalog snapshot (personal project)' } })
if (!res.ok) throw new Error(`${SOURCE} answered ${res.status}`)
const html = await res.text()

const line = html.split('\n').find(l => l.trimStart().startsWith('var receivers = '))
if (!line) throw new Error('Could not find the embedded receiver list — receiverbook may have changed its page.')
const sites = JSON.parse(line.slice(line.indexOf('[')).replace(/;\s*$/, ''))

const entries = []
for (const site of sites) {
  const [lon, lat] = site.location?.coordinates ?? []
  for (const r of site.receivers ?? []) {
    if (r.type !== 'KiwiSDR' && r.type !== 'OpenWebRX') continue
    let u
    try { u = new URL(r.url) } catch { continue }
    const secure = u.protocol === 'https:'
    entries.push({
      name:     clean(r.label),
      place:    clean(site.label),
      host:     u.hostname,
      port:     Number(u.port) || (secure ? 443 : 80),
      secure,
      version:  r.version ?? null,
      lat:      typeof lat === 'number' ? +lat.toFixed(3) : null,
      lon:      typeof lon === 'number' ? +lon.toFixed(3) : null,
      ...(r.type === 'OpenWebRX' ? { kind: 'openwebrx' } : {}),     // no kind means a KiwiSDR
    })
  }
}

// Strip HTML the directory allows in labels, collapse whitespace.
function clean(s) {
  return String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

// Receivers that kiwisdr.com lists but receiverbook does not (public/catalog/extra.json, hand-maintained).
const EXTRA = join(dirname(OUT), "extra.json")
if (existsSync(EXTRA)) {
  const have = new Set(entries.map(e => `${e.host}:${e.port}`))
  for (const e of JSON.parse(readFileSync(EXTRA, "utf8")).receivers ?? []) if (!have.has(`${e.host}:${e.port}`)) entries.push(e)
}

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, JSON.stringify({ source: SOURCE, fetched: new Date().toISOString(), count: entries.length, receivers: entries }))
console.log(`wrote ${entries.length} KiwiSDR receivers → ${OUT}`)
