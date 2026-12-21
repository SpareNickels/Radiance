// Old names, so data saved before they changed still loads.
//
// A few modules and storage keys used to carry the Kiwi name (KiwiTuner, radiance.kiwi.favs). They were renamed when the
// radio sources went behind one backend interface. Layouts, settings, tune history and backups saved under the old names
// are renamed as they are read, and nothing here ever writes an old name.
//
// This whole file is meant to be deleted once nobody has data from before the rename. To remove it, delete this file and the
// calls to it (search for "legacyNames"): layoutStore.ts, settingsStore.ts, tuneHistory.ts and main.tsx.

import type { RackLayout } from '../types/radio'

const MODULES: Record<string, string> = { KiwiReceiver: 'RadioPicker', KiwiTuner: 'Tuner', KiwiSignal: 'SignalMeter' }
const STORAGE_KEYS: Record<string, string> = { 'radiance.kiwi.favs': 'radiance.web.favs', 'radiance.kiwi.recent': 'radiance.web.recent' }

const current = (id: string) => MODULES[id] ?? id

/** Renames the keys of a record that is keyed by module id (settings, sizes). A key already in the new name wins. */
export function modernModuleKeys<T>(rec: Record<string, T> | undefined): Record<string, T> {
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(rec ?? {})) if (!(k in MODULES)) out[k] = v
  for (const [k, v] of Object.entries(rec ?? {})) if (k in MODULES && !(MODULES[k] in out)) out[MODULES[k]] = v
  return out
}

/** Renames the modules in a layout. If the layout already has the module under its new name, the old one is dropped. */
export function modernLayout(l: RackLayout): RackLayout {
  if (!l?.columns?.some(c => c.slots.some(s => s.moduleId in MODULES))) return l
  const placed = new Set(l.columns.flatMap(c => c.slots.filter(s => !(s.moduleId in MODULES)).map(s => s.moduleId)))
  return {
    ...l,
    columns: l.columns.map(c => ({ ...c, slots: c.slots.flatMap(s => {
      const to = current(s.moduleId)
      if (to === s.moduleId) return [s]
      if (placed.has(to)) return []
      placed.add(to)
      return [{ ...s, moduleId: to }]
    }) })),
    sizes: l.sizes && modernModuleKeys(l.sizes),
    sizesPrev: l.sizesPrev && modernModuleKeys(l.sizesPrev),
  }
}

/** Tune history is kept per receiver under "kiwi:host" (now "web:host"). */
export function modernHistoryKeys<T>(sources: Record<string, T> | undefined): Record<string, T> {
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(sources ?? {})) if (!k.startsWith('kiwi:')) out[k] = v
  for (const [k, v] of Object.entries(sources ?? {})) if (k.startsWith('kiwi:') && !(`web:${k.slice(5)}` in out)) out[`web:${k.slice(5)}`] = v
  return out
}

/** Moves values saved under an old storage key to the new one (unless the new one already has a value). Safe to run every start. */
export function moveOldStorageKeys(): void {
  try {
    for (const [from, to] of Object.entries(STORAGE_KEYS)) {
      const v = localStorage.getItem(from)
      if (v === null) continue
      if (localStorage.getItem(to) === null) localStorage.setItem(to, v)
      localStorage.removeItem(from)
    }
  } catch { /* storage blocked: nothing to move */ }
}
