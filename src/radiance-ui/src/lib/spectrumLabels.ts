// Marks that modules want drawn on the main waterfall (peaks, stations...). Each source owns one list under its own
// key; the waterfall draws all of them. Keeping them here means a module can label the waterfall without owning it.

import { create } from 'zustand'
import type { WaterfallMarker } from './waterfall'

interface LabelState {
  sets: Record<string, WaterfallMarker[]>
  setLabels: (key: string, markers: WaterfallMarker[]) => void
}

export const useSpectrumLabels = create<LabelState>(set => ({
  sets: {},
  setLabels: (key, markers) => set(s => {
    if (markers.length === 0 && !(key in s.sets)) return s
    const sets = { ...s.sets }
    if (markers.length === 0) delete sets[key]; else sets[key] = markers
    return { sets }
  }),
}))
