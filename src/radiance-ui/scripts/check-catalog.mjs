// Checks every receiver in public/catalog/kiwisdr.json by fetching its public /status page ONCE
// (no audio/websocket connection) and writes the result to public/catalog/health.json, which the
// Catalog tab uses to hide dead, private and full receivers and to show load and signal quality.
//
//   npm run catalog:check
//
// ~700 small requests, 24 at a time (about a minute). Run it after `npm run catalog`, or whenever
// the list feels stale; a snapshot older than a day is already out of date for the "full" flag.

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'catalog')
const cat = JSON.parse(readFileSync(join(dir, 'kiwisdr.json'), 'utf8'))

const targets = new Map()
for (const r of cat.receivers) if (!targets.has(`${r.host}:${r.port}`)) targets.set(`${r.host}:${r.port}`, r)

const out = {}
const queue = [...targets.entries()]
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : undefined }

async function check([key, r]) {
  const t0 = Date.now()
  try {
    const res = await fetch(`${r.secure ? 'https' : 'http'}://${key}/status`, {
      signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Radiance catalog check' },
    })
    if (!res.ok) { out[key] = { up: false, err: `HTTP ${res.status}` }; return }
    const kv = {}
    for (const l of (await res.text()).split('\n')) { const j = l.indexOf('='); if (j > 0) kv[l.slice(0, j)] = l.slice(j + 1).trim() }
    out[key] = {
      up: kv.offline !== 'yes',
      status: kv.status,
      users: num(kv.users), max: num(kv.users_max),
      snr: num((kv.snr ?? '').split(',').pop()),
      ms: Date.now() - t0,
      sw: kv.sw_version,
      gps: num(kv.gps_good) > 0 || undefined,
    }
  } catch (e) {
    out[key] = { up: false, err: String(e.cause?.code || e.name || e.message).slice(0, 24) }
  }
}
await Promise.all(Array.from({ length: 24 }, async () => { while (queue.length) await check(queue.shift()) }))

writeFileSync(join(dir, 'health.json'), JSON.stringify({ checked: new Date().toISOString(), receivers: out }))
const up = Object.values(out).filter(h => h.up).length
console.log(`checked ${Object.keys(out).length} receivers: ${up} up, ${Object.keys(out).length - up} down → health.json`)
