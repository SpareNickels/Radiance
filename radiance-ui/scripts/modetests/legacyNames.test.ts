// Old module and storage names are renamed as they are read. Delete this test together with src/lib/legacyNames.ts.
import { modernLayout, modernModuleKeys, modernHistoryKeys, moveOldStorageKeys } from '../../src/lib/legacyNames.ts'

let bad = 0
const check = (name: string, ok: boolean) => { if (!ok) { bad++; console.log('FAIL', name) } }

const slot = (moduleId: string) => ({ moduleId, colSpan: 1, rowSpan: 1 })
const old = { columnCount: 1, columns: [{ slots: [slot('KiwiReceiver'), slot('KiwiTuner'), slot('MemoryPanel')] }], sizes: { KiwiTuner: 'large' } } as never
const l = modernLayout(old) as { columns: { slots: { moduleId: string }[] }[]; sizes: Record<string, string> }
check('slots renamed in place', l.columns[0].slots.map(s => s.moduleId).join() === 'RadioPicker,Tuner,MemoryPanel')
check('sizes renamed', l.sizes.Tuner === 'large' && !('KiwiTuner' in l.sizes))

const dup = modernLayout({ columnCount: 1, columns: [{ slots: [slot('Tuner'), slot('KiwiTuner')] }] } as never) as typeof l
check('old duplicate of a new name is dropped', dup.columns[0].slots.length === 1)

const cur = { columnCount: 1, columns: [{ slots: [slot('Tuner')] }] } as never
check('a current layout is returned as it is', modernLayout(cur) === cur)

const s = modernModuleKeys({ KiwiTuner: { step: 100 }, Tuner: { step: 500 }, KiwiSignal: { a: 1 }, Other: { b: 2 } })
check('new key wins over old', (s.Tuner as { step: number }).step === 500)
check('other keys renamed or kept', 'SignalMeter' in s && 'Other' in s && !('KiwiSignal' in s) && !('KiwiTuner' in s))

const h = modernHistoryKeys({ 'kiwi:sdr.example.org': 1, local: 2 })
check('history keys renamed', 'web:sdr.example.org' in h && 'local' in h && !('kiwi:sdr.example.org' in h))

const store = new Map<string, string>([['radiance.kiwi.favs', '[1]'], ['radiance.kiwi.recent', '[2]'], ['radiance.web.recent', '[3]']])
;(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
}
moveOldStorageKeys(); moveOldStorageKeys()
check('old key moved', store.get('radiance.web.favs') === '[1]' && !store.has('radiance.kiwi.favs'))
check('existing new value kept', store.get('radiance.web.recent') === '[3]' && !store.has('radiance.kiwi.recent'))

console.log(bad ? `${bad} problems` : 'renames layouts, settings, history and storage keys')
process.exit(bad ? 1 : 0)
