import { useSettings, localStorageAdapter } from '../store/settingsStore'
import { useMemories, localMemoryAdapter, type MemorySnapshot, type Memory } from '../store/memoryStore'
import { layoutStorageKeys } from '../store/layoutStore'
import type { Viewport } from './useIsMobile'

// One file that carries everything a person has set up in this browser, so it can be moved to a phone,
// a new browser, or kept as a safety copy. Each part can be left out on the way out and on the way in.

export type Section = 'settings' | 'memories' | 'layouts' | 'receivers'

export const SECTIONS: { id: Section; label: string; hint: string }[] = [
  { id: 'settings',  label: 'Appearance and options',   hint: 'Text size, module options, listening clean-up' },
  { id: 'memories',  label: 'Memories',                 hint: 'Saved frequencies, global and per receiver' },
  { id: 'layouts',   label: 'Tabs and saved layouts',   hint: 'Every tab on phone, tablet and desktop' },
  { id: 'receivers', label: 'Favorite receivers',      hint: 'Starred and recently used web receivers' },
]

const VIEWPORTS: Viewport[] = ['phone', 'tablet', 'desktop']
// Same keys as lib/receiverCatalog.ts and the receiver picker.
const FAVS_KEY = 'radiance.kiwi.favs'
const RECENT_KEY = 'radiance.kiwi.recent'

interface LayoutBackup { tabs?: unknown; presets?: unknown }
export interface Backup {
  v: 2
  app: 'radiance'
  exported: string
  settings?:  { global: Record<string, unknown>; modules: Record<string, Record<string, unknown>> }
  memories?:  MemorySnapshot
  layouts?:   Partial<Record<Viewport, LayoutBackup>>
  receivers?: { favs?: unknown; recent?: unknown }
}

const readJson = (key: string): unknown => {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : undefined } catch { return undefined }
}
const writeJson = (key: string, v: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* storage full or blocked */ }
}

export function buildBackup(sections: Section[]): Backup {
  const b: Backup = { v: 2, app: 'radiance', exported: new Date().toISOString() }
  if (sections.includes('settings')) {
    const { global, modules } = useSettings.getState()
    b.settings = { global: { ...global }, modules }
  }
  if (sections.includes('memories')) {
    const { global, radios } = useMemories.getState()
    b.memories = { v: 1, global, radios }
  }
  if (sections.includes('layouts')) {
    b.layouts = {}
    for (const v of VIEWPORTS) {
      const k = layoutStorageKeys(v)
      const tabs = readJson(k.tabs), presets = readJson(k.presets)
      if (tabs !== undefined || presets !== undefined) b.layouts[v] = { tabs, presets }
    }
  }
  if (sections.includes('receivers')) b.receivers = { favs: readJson(FAVS_KEY), recent: readJson(RECENT_KEY) }
  return b
}

export type Parsed = { ok: true; backup: Backup } | { ok: false; error: string }

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const validTabs = (t: unknown) =>
  isObj(t) && Array.isArray(t.tabs) && t.tabs.length > 0 &&
  t.tabs.every(x => isObj(x) && typeof x.id === 'string' && isObj(x.layout) && Array.isArray(x.layout.columns))

/** Reads a backup file. A plain settings export from before backups existed is accepted as the settings part. */
export function parseBackup(text: string): Parsed {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return { ok: false, error: 'That is not valid JSON' } }
  if (!isObj(raw)) return { ok: false, error: 'Not a Radiance backup' }

  if (raw.v === 1 && isObj(raw.global)) {
    return { ok: true, backup: { v: 2, app: 'radiance', exported: '', settings: { global: raw.global, modules: isObj(raw.modules) ? raw.modules as Record<string, Record<string, unknown>> : {} } } }
  }
  if (raw.v !== 2 || raw.app !== 'radiance') return { ok: false, error: 'Not a Radiance backup' }

  const b: Backup = { v: 2, app: 'radiance', exported: typeof raw.exported === 'string' ? raw.exported : '' }
  if (isObj(raw.settings) && isObj(raw.settings.global))
    b.settings = { global: raw.settings.global, modules: isObj(raw.settings.modules) ? raw.settings.modules as Record<string, Record<string, unknown>> : {} }
  if (isObj(raw.memories) && Array.isArray(raw.memories.global) && isObj(raw.memories.radios))
    b.memories = { v: 1, global: raw.memories.global as Memory[], radios: raw.memories.radios as MemorySnapshot['radios'] }
  if (isObj(raw.layouts)) {
    const l: Partial<Record<Viewport, LayoutBackup>> = {}
    for (const v of VIEWPORTS) {
      const e = (raw.layouts as Record<string, unknown>)[v]
      if (!isObj(e)) continue
      const keep: LayoutBackup = {}
      if (validTabs(e.tabs)) keep.tabs = e.tabs
      if (isObj(e.presets)) keep.presets = e.presets
      if (keep.tabs || keep.presets) l[v] = keep
    }
    if (Object.keys(l).length) b.layouts = l
  }
  if (isObj(raw.receivers)) b.receivers = { favs: Array.isArray(raw.receivers.favs) ? raw.receivers.favs : undefined, recent: Array.isArray(raw.receivers.recent) ? raw.receivers.recent : undefined }

  return Object.keys(sectionSummary(b)).length ? { ok: true, backup: b } : { ok: false, error: 'That file has nothing to restore' }
}

/** What a backup holds, as short human text per section (only the sections it contains). */
export function sectionSummary(b: Backup): Partial<Record<Section, string>> {
  const out: Partial<Record<Section, string>> = {}
  const n = (x: number, one: string, many = one + 's') => `${x} ${x === 1 ? one : many}`
  if (b.settings) out.settings = n(Object.keys(b.settings.modules).length, 'module with options', 'modules with options')
  if (b.memories) {
    const radios = Object.values(b.memories.radios).reduce((a, r) => a + (r.items?.length ?? 0), 0)
    out.memories = `${n(b.memories.global.length, 'global memory', 'global memories')}, ${n(radios, 'receiver memory', 'receiver memories')}`
  }
  if (b.layouts) {
    const tabs = VIEWPORTS.reduce((a, v) => a + ((b.layouts?.[v]?.tabs as { tabs?: unknown[] } | undefined)?.tabs?.length ?? 0), 0)
    out.layouts = n(tabs, 'tab')
  }
  if (b.receivers && (b.receivers.favs || b.receivers.recent))
    out.receivers = `${n((b.receivers.favs as unknown[] | undefined)?.length ?? 0, 'favorite')}, ${n((b.receivers.recent as unknown[] | undefined)?.length ?? 0, 'recent')}`
  return out
}

/** Memories merge by id so nothing already here is lost; everything else replaces. */
function mergeMemories(a: MemorySnapshot, b: MemorySnapshot): MemorySnapshot {
  const union = (x: Memory[], y: Memory[]) => {
    const seen = new Set(x.map(m => m.id))
    return [...x, ...y.filter(m => !seen.has(m.id))]
  }
  const radios = { ...a.radios }
  for (const [k, r] of Object.entries(b.radios)) {
    radios[k] = { name: radios[k]?.name ?? r.name, items: union(radios[k]?.items ?? [], r.items ?? []) }
  }
  return { v: 1, global: union(a.global, b.global), radios }
}

/** Writes the chosen sections to browser storage. The page then reloads so every part starts from it. */
export function applyBackup(b: Backup, sections: Section[], memories: 'merge' | 'replace'): void {
  if (sections.includes('settings') && b.settings)
    localStorageAdapter.save({ v: 1, global: b.settings.global, modules: b.settings.modules })
  if (sections.includes('memories') && b.memories) {
    const cur = useMemories.getState()
    localMemoryAdapter.save(memories === 'merge' ? mergeMemories({ v: 1, global: cur.global, radios: cur.radios }, b.memories) : b.memories)
  }
  if (sections.includes('layouts') && b.layouts) {
    for (const v of VIEWPORTS) {
      const e = b.layouts[v]
      if (!e) continue
      const k = layoutStorageKeys(v)
      if (e.tabs) writeJson(k.tabs, e.tabs)
      if (e.presets) writeJson(k.presets, e.presets)
    }
  }
  if (sections.includes('receivers') && b.receivers) {
    if (b.receivers.favs) writeJson(FAVS_KEY, b.receivers.favs)
    if (b.receivers.recent) writeJson(RECENT_KEY, b.receivers.recent)
  }
}

export function backupFileName(): string {
  return `radiance-backup-${new Date().toISOString().slice(0, 10)}.json`
}
