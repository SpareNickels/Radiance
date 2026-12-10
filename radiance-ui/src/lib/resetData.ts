import { useSettings, localStorageAdapter, GLOBAL_DEFAULTS as DEFAULTS, BEHAVIOR_KEYS } from '../store/settingsStore'
import { useMemories } from '../store/memoryStore'
import { useLayoutStore, layoutStorageKeys } from '../store/layoutStore'
import type { Viewport } from './useIsMobile'

// Put parts of this browser's Radiance data back to how a new install starts. Each part is separate, and the
// summaries say what is there now, so the choice is made knowing what will go. Applying writes storage and the
// page then reloads (like Restore), so every part starts from the defaults.

export type ResetId = 'appearance' | 'options' | 'layouts' | 'memories' | 'receivers' | 'history'

export const RESET_ITEMS: { id: ResetId; label: string; hint: string }[] = [
  { id: 'appearance', label: 'Appearance',          hint: 'Text size, brightness, title bar, plate style and readout look' },
  { id: 'options',    label: 'Module options',      hint: 'The ⚙ choices in each module, such as map display and FT8 settings, and the Behavior settings' },
  { id: 'layouts',    label: 'Tabs and layouts',    hint: 'Your tabs, at every window size in this browser, become Listen, Decode and Reference. Saved layouts are removed' },
  { id: 'memories',   label: 'Memories',            hint: 'Every saved frequency, with its tags and notes' },
  { id: 'receivers',  label: 'Receivers',           hint: 'Favorite and recently used web receivers' },
  { id: 'history',    label: 'History and location', hint: 'Tuning history, and the positions you set (yours and per radio)' },
]

const VIEWPORTS: Viewport[] = ['phone', 'tablet', 'desktop']
const LOCATION_MODULE = 'Location'
const FAVS_KEY = 'radiance.kiwi.favs'
const RECENT_KEY = 'radiance.kiwi.recent'
const HISTORY_KEY = 'radiance.tuneHistory.v1'
const MEMORY_KEYS = ['radiance.memories.v3', 'radiance.memories.v2', 'radiance.memories']   // older ones would be read back in

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
const count = (key: string): number => {
  try { const v = JSON.parse(localStorage.getItem(key) ?? 'null'); return Array.isArray(v) ? v.length : 0 } catch { return 0 }
}
const tabsIn = (v: Viewport): number => {
  try { const t = JSON.parse(localStorage.getItem(layoutStorageKeys(v).tabs) ?? 'null'); return Array.isArray(t?.tabs) ? t.tabs.length : 0 } catch { return 0 }
}
const presetsIn = (v: Viewport): number => {
  try { const p = JSON.parse(localStorage.getItem(layoutStorageKeys(v).presets) ?? 'null'); return p && typeof p === 'object' ? Object.keys(p).length : 0 } catch { return 0 }
}

/** What is stored now for each part, in a few words. */
export function resetSummary(viewport: Viewport): Record<ResetId, string> {
  const { global, modules } = useSettings.getState()
  const changed = (Object.keys(global) as (keyof typeof global)[]).filter(k => !BEHAVIOR_KEYS.includes(k)).filter(k => JSON.stringify(global[k]) !== JSON.stringify(DEFAULTS[k])).length
  const optionModules = Object.keys(modules).filter(m => m !== LOCATION_MODULE && Object.keys(modules[m] ?? {}).length > 0).length
  // Phone, tablet and desktop each keep their own tabs in this browser; all of them are reset together.
  const tabs = VIEWPORTS.reduce((n, v) => n + (v === viewport ? useLayoutStore.getState().tabs.length : tabsIn(v)), 0)
  const presets = VIEWPORTS.reduce((n, v) => n + presetsIn(v), 0)
  const hist = (() => { try { return Object.keys(JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '{}')?.sources ?? {}).length } catch { return 0 } })()
  const places = Object.keys(modules[LOCATION_MODULE] ?? {}).length
  return {
    appearance: changed ? `${plural(changed, 'setting')} changed` : 'Already the defaults',
    options:    optionModules ? `${plural(optionModules, 'module')} with your choices` : 'Nothing changed',
    layouts:    `${plural(tabs, 'tab')}${presets ? `, ${plural(presets, 'saved layout')}` : ''}`,
    memories:   plural(useMemories.getState().items.length, 'memory', 'memories'),
    receivers:  `${plural(count(FAVS_KEY), 'favorite')}, ${plural(count(RECENT_KEY), 'recent')}`,
    history:    `${plural(hist, 'radio')} of history, ${plural(places, 'saved position')}`,
  }
}

/** Clears the chosen parts from browser storage. The caller reloads the page afterwards. */
export function applyReset(ids: ResetId[]): void {
  const has = (id: ResetId) => ids.includes(id)
  const rm = (k: string) => { try { localStorage.removeItem(k) } catch { /* ignore */ } }

  if (has('appearance') || has('options') || has('history')) {
    const { global, modules } = useSettings.getState()
    const nextModules: Record<string, Record<string, unknown>> = {}
    for (const [m, v] of Object.entries(modules)) {
      if (m === LOCATION_MODULE ? !has('history') : !has('options')) nextModules[m] = v
    }
    // Appearance and Behavior settings share one store; each reset touches only its own keys.
    const nextGlobal = { ...global } as Record<string, unknown>
    for (const k of Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]) {
      if (has(BEHAVIOR_KEYS.includes(k) ? 'options' : 'appearance')) nextGlobal[k] = DEFAULTS[k]
    }
    localStorageAdapter.save({ v: 1, global: nextGlobal as unknown as typeof global, modules: nextModules })
  }
  if (has('layouts')) {
    for (const v of VIEWPORTS) {
      const k = layoutStorageKeys(v)
      rm(k.tabs); rm(k.presets); rm(k.legacy)     // the old single-layout key too, or it would come back as a "Main" tab
    }
  }
  if (has('memories')) MEMORY_KEYS.forEach(rm)
  if (has('receivers')) { rm(FAVS_KEY); rm(RECENT_KEY) }
  if (has('history')) rm(HISTORY_KEY)
}
