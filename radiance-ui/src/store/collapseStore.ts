// Which rack modules are folded down to their header; remembered across visits.
// Phone and desktop keep separate choices (`d:` prefix): a phone starts mostly folded, desktop starts open.

import { create } from 'zustand'

const KEY = 'radiance.collapsed.v2'
// Everything else starts collapsed on a phone: the page is one long column.
const OPEN_BY_DEFAULT = new Set(['KiwiReceiver', 'SpectrumWaterfall', 'KiwiTuner'])

function load(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} }
}

interface CollapseState {
  overrides: Record<string, boolean>          // explicit user choices: true = collapsed
  toggle: (key: string, currentlyCollapsed: boolean) => void
}

export const useCollapseStore = create<CollapseState>((set, get) => ({
  overrides: load(),
  toggle(key, currentlyCollapsed) {
    const overrides = { ...get().overrides, [key]: !currentlyCollapsed }
    try { localStorage.setItem(KEY, JSON.stringify(overrides)) } catch { /* ignore */ }
    set({ overrides })
  },
}))

export const collapseKey = (id: string, mobile: boolean) => (mobile ? id : `d:${id}`)

export const isCollapsed = (overrides: Record<string, boolean>, id: string, mobile: boolean) =>
  overrides[collapseKey(id, mobile)] ?? (mobile && !OPEN_BY_DEFAULT.has(id))
