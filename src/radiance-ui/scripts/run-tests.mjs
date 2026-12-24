// Runs every test script (each one exits non-zero on failure) and reports. Used by `npm test`.
//   node scripts/run-tests.mjs
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ui = join(dirname(fileURLToPath(import.meta.url)), '..')
const tests = [
  ...readdirSync(join(ui, 'scripts', 'modetests')).filter(f => f.endsWith('.test.ts')).map(f => join(ui, 'scripts', 'modetests', f)),
  join(ui, '..', '..', 'eng', 'ft8wasm', 'test.mjs'),
]

const failed = []
for (const t of tests) {
  const name = relative(join(ui, '..', '..'), t)
  const r = spawnSync(process.execPath, [t], { encoding: 'utf8' })
  const ok = r.status === 0
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) { failed.push(name); console.log((r.stdout ?? '') + (r.stderr ?? '')) }
}
console.log(failed.length ? `\n${failed.length} of ${tests.length} test files failed` : `\nAll ${tests.length} test files passed`)
process.exit(failed.length ? 1 : 0)
