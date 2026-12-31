import { create } from 'zustand'
import { useReceiverStore, selectOnWeb, selectTuned } from './receiverStore'
import { tuneTo } from '../lib/radio'
import { bandAt } from '../lib/bands'
import type { DemodMode } from '../types/radio'
import { modernHistoryKeys } from '../lib/legacyNames'

// Tuning history, undo/redo and band stacking.
//
// A tuning is only written to the history once it has stayed put for SETTLE_MS, so spinning the dial or
// dragging across the waterfall leaves one entry where you stopped, not one per step. Each receiver keeps
// its own list. The same settled tunings feed the band stack: the last frequency, mode and filter used in
// each band, so going back to a band puts you where you were.

export interface Tuning { hz: number; mode: DemodMode; lo: number; hi: number }
export interface HistoryEntry extends Tuning { id: number; t: number }
interface SourceHistory { entries: HistoryEntry[]; cursor: number }

const SETTLE_MS = 4000
const MAX_ENTRIES = 60
const KEY = 'radiance.tuneHistory.v1'

interface Persisted { v: 1; sources: Record<string, SourceHistory>; bands: Record<string, Tuning & { t: number }>; seq: number }

function load(): Persisted {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Persisted | null
    if (raw && raw.v === 1) return { ...raw, sources: modernHistoryKeys(raw.sources) }
  } catch { /* ignore */ }
  return { v: 1, sources: {}, bands: {}, seq: 0 }
}

interface State extends Persisted {
  /** What the last undo/redo/restore did, shown briefly on screen. */
  toast: { text: string; at: number } | null
}

export const useTuneHistory = create<State>(() => ({ ...load(), toast: null }))

const save = () => {
  const { v, sources, bands, seq } = useTuneHistory.getState()
  try { localStorage.setItem(KEY, JSON.stringify({ v, sources, bands, seq })) } catch { /* storage full */ }
}

const same = (a: Tuning, b: Tuning) => a.hz === b.hz && a.mode === b.mode && a.lo === b.lo && a.hi === b.hi

const sourceOf = (s: ReturnType<typeof useReceiverStore.getState>) => (selectOnWeb(s) ? `web:${s.webHost ?? ''}` : 'local')

/** Which history to show for the store's current state, or null when nothing is being received. For use as a store selector. */
export const sourceFor = (s: ReturnType<typeof useReceiverStore.getState>): string | null =>
  s.connectionStatus === 'Receiving' && selectTuned(s) ? sourceOf(s) : null

/** The tuning the radio is on right now, and which receiver it belongs to. */
function current(): { src: string; tuning: Tuning } | null {
  const s = useReceiverStore.getState()
  if (s.connectionStatus !== 'Receiving') return null
  const d = selectTuned(s)
  if (!d) return null
  const src = sourceOf(s)
  return { src, tuning: { hz: Math.round(d.frequencyHz), mode: d.mode, lo: Math.round(d.filterLowHz), hi: Math.round(d.filterHighHz) } }
}

export const sourceKey = (): string | null => current()?.src ?? null

function commit(src: string, t: Tuning) {
  useTuneHistory.setState(st => {
    const h = st.sources[src] ?? { entries: [], cursor: -1 }
    if (h.entries[h.cursor] && same(h.entries[h.cursor], t)) return st
    const seq = st.seq + 1
    let entries = [...h.entries, { ...t, id: seq, t: Date.now() }]
    if (entries.length > MAX_ENTRIES) entries = entries.slice(entries.length - MAX_ENTRIES)
    const band = bandAt(t.hz / 1000)
    return {
      seq,
      sources: { ...st.sources, [src]: { entries, cursor: entries.length - 1 } },
      bands: band ? { ...st.bands, [band.name]: { ...t, t: Date.now() } } : st.bands,
    }
  })
  save()
}

const fmt = (t: Tuning) => `${(t.hz / 1e6).toFixed(4)} MHz ${t.mode}`
const say = (text: string) => useTuneHistory.setState({ toast: { text, at: Date.now() } })

let timer: ReturnType<typeof setTimeout> | null = null
const cancelPending = () => { if (timer) { clearTimeout(timer); timer = null } }

function apply(t: Tuning) {
  cancelPending()
  void tuneTo({ hz: t.hz, mode: t.mode, lowHz: t.lo, highHz: t.hi })
}

/** Go to a given entry (tap in the History list). */
export function restoreEntry(index: number) {
  const c = current(); if (!c) return
  const h = useTuneHistory.getState().sources[c.src]
  const e = h?.entries[index]; if (!e) return
  useTuneHistory.setState(st => ({ sources: { ...st.sources, [c.src]: { ...h, cursor: index } } }))
  save()
  apply(e)
}

/** Step back. A change that hasn't settled yet is reverted first. */
export function undo(): boolean {
  const c = current(); if (!c) return false
  const h = useTuneHistory.getState().sources[c.src]
  if (!h || h.cursor < 0) return false
  const at = h.entries[h.cursor]
  if (!same(at, c.tuning)) { apply(at); say(`Undo → ${fmt(at)}`); return true }
  if (h.cursor === 0) { say('Nothing earlier'); return false }
  restoreEntry(h.cursor - 1)
  say(`Undo → ${fmt(h.entries[h.cursor - 1])}`)
  return true
}

export function redo(): boolean {
  const c = current(); if (!c) return false
  const h = useTuneHistory.getState().sources[c.src]
  if (!h || h.cursor >= h.entries.length - 1) { say('Nothing to redo'); return false }
  restoreEntry(h.cursor + 1)
  say(`Redo → ${fmt(h.entries[h.cursor + 1])}`)
  return true
}

export function clearHistory() {
  const src = sourceKey(); if (!src) return
  useTuneHistory.setState(st => { const s = { ...st.sources }; delete s[src]; return { sources: s } })
  save()
}

/** Where you last were in a band, if you have been there. */
export const bandStackFor = (name: string) => useTuneHistory.getState().bands[name]

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable ||
    (tag === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes((el as HTMLInputElement).type))
}

/** Watches the radio and the keyboard. Call once at start-up. */
export function initTuneHistory() {
  let last: string | null = null
  useReceiverStore.subscribe(() => {
    const c = current()
    const sig = c ? `${c.src}|${c.tuning.hz}|${c.tuning.mode}|${c.tuning.lo}|${c.tuning.hi}` : null
    if (sig === last) return
    last = sig
    cancelPending()
    if (!c) return
    timer = setTimeout(() => { timer = null; const n = current(); if (n) commit(n.src, n.tuning) }, SETTLE_MS)
  })

  window.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented || isTyping(e.target)) return
    const k = e.key.toLowerCase()
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo() }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo() }
  })
}
