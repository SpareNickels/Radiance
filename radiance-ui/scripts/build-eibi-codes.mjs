// Builds public/catalog/eibi-codes.json from EiBi's README.TXT: language, country and target-area names, and the
// coordinates of transmitter sites. These change rarely, so this is run by hand when a new README looks different.
//
//   node scripts/build-eibi-codes.mjs [path-to-README.TXT]     (downloads http://www.eibispace.de/dx/README.TXT if omitted)
//
// EiBi's lists are free to use and redistribute (see the README's "Conditions of use"); credit is in THIRD-PARTY-NOTICES.md.

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '..', 'public', 'catalog', 'eibi-codes.json')
const path = process.argv[2]
const text = path ? readFileSync(path, 'latin1') : new TextDecoder('latin1').decode(await (await fetch('http://www.eibispace.de/dx/README.TXT')).arrayBuffer())
const lines = text.split(/\r?\n/)

const at = re => lines.findLastIndex(l => re.test(l))   // the contents list near the top names the sections too: take the real heading
const iLang = at(/^\s+I\) Language codes\./), iCtry = at(/^\s+II\) Country codes\./), iTgt = at(/^\s+III\) Target-area codes\./), iSite = at(/^\s+IV\) Transmitter site codes\./)
if ([iLang, iCtry, iTgt, iSite].some(i => i < 0)) throw new Error('README layout changed: section headers not found')

const languages = {}
for (const l of lines.slice(iLang, iCtry)) {
  const m = /^\s{3}(-?[A-Za-z0-9]{1,3})\s{2,}(.+?)\s*(?:\(|\[|$)/.exec(l)
  if (m) languages[m[1]] = m[2].split(/[:(]/)[0].trim()      // "English: UK (60m), ..." -> "English"
}
const countries = {}
for (const l of lines.slice(iCtry, iTgt)) {
  const m = /^\s{3}([A-Z*]{1,4})\s{2,}(\S.*)$/.exec(l)
  if (m) countries[m[1].replace('*', '')] = m[2].trim()
}
const targets = {}
for (const l of lines.slice(iTgt, iSite)) {
  const m = /^\s{3}(\S{1,4})\s+-\s+(.+)$/.exec(l)
  if (m) targets[m[1]] = m[2].trim()
}

// 34N32-69E20 or 26S07'40"-28E12'20"
const COORD = /(\d{1,2})([NS])(\d{2})(?:'(\d{2})")?-(\d{1,3})([EW])(\d{2})(?:'(\d{2})")?/
const ll = m => {
  const lat = (+m[1] + +m[3] / 60 + (+m[4] || 0) / 3600) * (m[2] === 'S' ? -1 : 1)
  const lon = (+m[5] + +m[7] / 60 + (+m[8] || 0) / 3600) * (m[6] === 'W' ? -1 : 1)
  return [Math.round(lat * 100) / 100, Math.round(lon * 100) / 100]
}
const sites = {}
let cur = null
for (const l of lines.slice(iSite + 1)) {
  const head = /^\s{3}([A-Z]{1,4}):\s*(.*)$/.exec(l)
  let rest
  if (head) { cur = head[1]; sites[cur] ??= {}; rest = head[2] }
  else if (cur && /^\s{6,}\S/.test(l)) rest = l.trim()
  else continue
  const c = COORD.exec(rest)
  if (!c) continue
  const code = /^([A-Za-z0-9]{1,3})-/.exec(rest)?.[1] ?? ''
  sites[cur][code] ??= ll(c)
}
for (const k of Object.keys(sites)) if (Object.keys(sites[k]).length === 0) delete sites[k]

writeFileSync(out, JSON.stringify({ languages, countries, targets, sites }))
console.log(`languages ${Object.keys(languages).length}, countries ${Object.keys(countries).length}, targets ${Object.keys(targets).length}, countries with sites ${Object.keys(sites).length} -> ${out}`)
