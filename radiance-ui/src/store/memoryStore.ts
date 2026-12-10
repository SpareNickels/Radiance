import { create } from 'zustand'
import { useReceiverStore } from './receiverStore'
import type { DemodMode } from '../types/radio'

// ── Memories ────────────────────────────────────────────────────────────────
// One list. A memory is a frequency + mode + passband, plus optional extras:
//   • radio – the receiver (host:port) it was saved on. Without one it works on any receiver
//             (WWV, a net, a beacon). With one, it also remembers that radio's zoom and view.
//   • tags  – free-form labels (a country, "DX", "net") to filter by.
// Persistence goes through an adapter, like settings, so it can later move to a server.

export interface Memory {
  id:       string
  label:    string
  hz:       number
  mode:     DemodMode
  lowHz:    number
  highHz:   number
  note?:    string
  tags?:    string[]
  /** Receiver this was saved on (host:port). Absent = works anywhere. */
  radio?:   string
  /** A readable name for that receiver, for when it is not the one connected. */
  radioName?: string
  // Radio-tied extras: where the waterfall was looking
  zoom?:    number
  viewHz?:  number
  created:  number
}

export interface MemorySnapshot {
  v: 2
  items: Memory[]
}

export interface MemoryAdapter {
  load(): MemorySnapshot | null
  save(s: MemorySnapshot): void
}

const KEY = 'radiance.memories.v3'
const V2_KEY = 'radiance.memories.v2'     // the two-scope shape: { global, radios }
const LEGACY_KEY = 'radiance.memories'    // the original flat 20-slot list

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

/** Reads a snapshot of either shape (the current list, or the older global + per-radio one). */
export function normalizeSnapshot(raw: unknown): MemorySnapshot | null {
  if (!isObj(raw)) return null
  if (raw.v === 2 && Array.isArray(raw.items)) return { v: 2, items: raw.items as Memory[] }
  if (raw.v === 1 && Array.isArray(raw.global) && isObj(raw.radios)) {
    const items: Memory[] = [...(raw.global as Memory[])]
    for (const [radio, r] of Object.entries(raw.radios as Record<string, { name?: string; items?: Memory[] }>))
      for (const m of r.items ?? []) items.push({ ...m, radio, radioName: r.name })
    return { v: 2, items }
  }
  return null
}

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
    for (const k of [KEY, V2_KEY]) {
      try {
        const raw = localStorage.getItem(k)
        const s = raw ? normalizeSnapshot(JSON.parse(raw)) : null
        if (s) return s
      } catch { /* try the next */ }
    }
    const legacy = migrateLegacy()
    return legacy.length ? { v: 2, items: legacy } : null
  },
  save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* ignore */ } },
}

let adapter: MemoryAdapter = localMemoryAdapter
export function setMemoryAdapter(a: MemoryAdapter) {
  adapter = a
  const s = a.load()
  if (s) useMemories.setState({ items: s.items })
}

/** Scope name for the receiver we are connected to, or null when not connected to one. */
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

/** host and port from a radio key ("sdr.example.org:8073"). */
export function splitRadioKey(key: string): { host: string; port: number } {
  const i = key.lastIndexOf(':')
  const port = i > 0 ? Number(key.slice(i + 1)) : NaN
  return i > 0 && Number.isFinite(port) ? { host: key.slice(0, i), port } : { host: key, port: 8073 }
}

interface MemoryState {
  items:  Memory[]
  add:    (m: Omit<Memory, 'id' | 'created'>) => void
  update: (id: string, patch: Partial<Memory>) => void
  remove: (id: string) => void
}

const initial = adapter.load()
const uid = () => Math.random().toString(36).slice(2, 10)

export const useMemories = create<MemoryState>((set, get) => {
  const apply = (fn: (items: Memory[]) => Memory[]) => {
    set(s => ({ items: fn(s.items) }))
    adapter.save({ v: 2, items: get().items })
  }
  return {
    items:  initial?.items ?? [],
    add:    m => apply(a => [...a, { ...m, id: uid(), created: Date.now() }]),
    update: (id, patch) => apply(a => a.map(x => x.id === id ? { ...x, ...patch } : x)),
    remove: id => apply(a => a.filter(x => x.id !== id)),
  }
})

/** Every tag in use, most used first. */
export function allTags(items: Memory[]): string[] {
  const n = new Map<string, number>()
  for (const m of items) for (const t of m.tags ?? []) n.set(t, (n.get(t) ?? 0) + 1)
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t)
}

/** Tags typed as "dx, south africa, net" → ['dx','south africa','net'] (lower-cased, unique). */
export function parseTags(text: string): string[] {
  return [...new Set(text.split(',').map(t => t.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, ' ')).filter(Boolean))]
}
