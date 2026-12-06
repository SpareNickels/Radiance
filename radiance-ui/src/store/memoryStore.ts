import { create } from 'zustand'
import { useReceiverStore } from './receiverStore'
import type { DemodMode } from '../types/radio'

// ── Memories ────────────────────────────────────────────────────────────────
// Two scopes:
//   • global – a frequency + mode + passband that works on any receiver (WWV, a net, a beacon)
//   • radio  – tied to one receiver (host:port): the same fields plus what only makes sense there
//              (zoom, view center, AGC / gain). Recalled only while connected to that radio.
// Persistence goes through an adapter, like settings, so it can later move to a server.

export interface Memory {
  id:       string
  label:    string
  hz:       number
  mode:     DemodMode
  lowHz:    number
  highHz:   number
  note?:    string
  // Radio-scope extras: where the waterfall was looking
  zoom?:    number
  viewHz?:  number
  created:  number
}

export interface MemorySnapshot {
  v: 1
  global: Memory[]
  radios: Record<string, { name?: string; items: Memory[] }>
}

export interface MemoryAdapter {
  load(): MemorySnapshot | null
  save(s: MemorySnapshot): void
}

const KEY = 'radiance.memories.v2'
const LEGACY_KEY = 'radiance.memories'

/** The old 20-slot list (one flat, receiver-less array) becomes the global scope, once. */
function migrateLegacy(): Memory[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? 'null')
    if (!Array.isArray(raw)) return []
    return raw.filter(Boolean).map((c: { label?: string; frequencyHz: number; mode: DemodMode; filterLowHz: number; filterHighHz: number }, i: number) => ({
      id: `legacy-${i}`, label: c.label || `CH${i}`, hz: c.frequencyHz, mode: c.mode,
      lowHz: c.filterLowHz, highHz: c.filterHighHz, created: Date.now() + i,
    }))
  } catch { return [] }
}

export const localMemoryAdapter: MemoryAdapter = {
  load() {
    try {
      const raw = localStorage.getItem(KEY)
      if (raw) { const s = JSON.parse(raw) as MemorySnapshot; if (s?.v === 1) return s }
    } catch { /* fall through */ }
    const legacy = migrateLegacy()
    return legacy.length ? { v: 1, global: legacy, radios: {} } : null
  },
  save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* ignore */ } },
}

let adapter: MemoryAdapter = localMemoryAdapter
export function setMemoryAdapter(a: MemoryAdapter) {
  adapter = a
  const s = a.load()
  if (s) useMemories.setState({ global: s.global, radios: s.radios })
}

/** Scope name for the receiver we are connected to ('hub' for the local SDR), or null when not connected. */
export function radioKey(backend: string, host: string | null, port: number | null): string | null {
  if (backend === 'kiwi') return host ? `${host}:${port ?? 8073}` : null
  return null
}
export function useRadioKey(): string | null {
  const backend = useReceiverStore(s => s.backend)
  const host = useReceiverStore(s => s.kiwiHost)
  const port = useReceiverStore(s => s.kiwiPort)
  return radioKey(backend, host, port)
}

interface MemoryState {
  global: Memory[]
  radios: MemorySnapshot['radios']
  add:    (scope: 'global' | string, m: Omit<Memory, 'id' | 'created'>, radioName?: string) => void
  update: (scope: 'global' | string, id: string, patch: Partial<Memory>) => void
  remove: (scope: 'global' | string, id: string) => void
}

const initial = adapter.load()
const uid = () => Math.random().toString(36).slice(2, 10)

export const useMemories = create<MemoryState>((set, get) => {
  const persist = () => adapter.save({ v: 1, global: get().global, radios: get().radios })
  const mapScope = (scope: string, fn: (items: Memory[]) => Memory[], name?: string) => {
    if (scope === 'global') set(s => ({ global: fn(s.global) }))
    else set(s => ({ radios: { ...s.radios, [scope]: { name: name ?? s.radios[scope]?.name, items: fn(s.radios[scope]?.items ?? []) } } }))
    persist()
  }
  return {
    global: initial?.global ?? [],
    radios: initial?.radios ?? {},
    add:    (scope, m, name) => mapScope(scope, a => [...a, { ...m, id: uid(), created: Date.now() }], name),
    update: (scope, id, patch) => mapScope(scope, a => a.map(x => x.id === id ? { ...x, ...patch } : x)),
    remove: (scope, id) => mapScope(scope, a => a.filter(x => x.id !== id)),
  }
})

export const memoriesFor = (s: Pick<MemoryState, 'global' | 'radios'>, scope: 'global' | string): Memory[] =>
  scope === 'global' ? s.global : s.radios[scope]?.items ?? []
