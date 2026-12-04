import { create } from 'zustand';
import { type RackLayout, DEFAULT_LAYOUT, type SlotEntry } from '../types/radio';

// v2: the default layout gained the Kiwi modules; old saved layouts would hide them.
const STORAGE_KEY = 'radiance.layout.v7';

interface LayoutStore {
  layout:     RackLayout;
  isLocked:   boolean;
  isDragging: boolean;

  // Actions
  toggleLock:   () => void;
  setDragging:  (v: boolean) => void;
  setColumns:   (n: number) => void;
  addModule:    (moduleId: string, toColumn?: number) => void;
  removeModule: (moduleId: string) => void;
  moveModule:   (moduleId: string, fromCol: number, fromIdx: number, toCol: number, toIdx: number) => void;
  reset:        () => void;
  load:         () => void;

  // Helpers
  isPlaced:     (moduleId: string) => boolean;
}

function persist(layout: RackLayout) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(layout)); } catch { /* ignore */ }
}

function load(): RackLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as RackLayout;
  } catch { /* ignore */ }
  return DEFAULT_LAYOUT;
}

export const useLayoutStore = create<LayoutStore>((set, get) => ({
  layout:    load(),
  isLocked:  true,
  isDragging:false,

  toggleLock() {
    set(s => {
      const locked = !s.isLocked;
      return { isLocked: locked, isDragging: locked ? false : s.isDragging };
    });
  },

  setDragging(v) {
    const { isLocked } = get();
    if (isLocked) return;
    set({ isDragging: v });
  },

  setColumns(n) {
    const count = Math.max(1, Math.min(6, n));
    set(s => {
      const cols = [...s.layout.columns];
      while (cols.length < count) cols.push({ slots: [] });
      const next = { ...s.layout, columnCount: count, columns: cols };
      persist(next);
      return { layout: next };
    });
  },

  addModule(moduleId, toColumn = 0) {
    if (get().isPlaced(moduleId)) return;
    set(s => {
      const cols = s.layout.columns.map(c => ({ ...c, slots: [...c.slots] }));
      while (cols.length <= toColumn) cols.push({ slots: [] });
      cols[toColumn].slots.push({ moduleId, colSpan: 1, rowSpan: 1 });
      const next = { ...s.layout, columns: cols };
      persist(next);
      return { layout: next };
    });
  },

  removeModule(moduleId) {
    set(s => {
      const cols = s.layout.columns.map(c => ({
        ...c,
        slots: c.slots.filter(sl => sl.moduleId !== moduleId),
      }));
      const next = { ...s.layout, columns: cols };
      persist(next);
      return { layout: next };
    });
  },

  moveModule(moduleId, fromCol, fromIdx, toCol, toIdx) {
    set(s => {
      const cols = s.layout.columns.map(c => ({
        ...c, slots: [...c.slots],
      }));
      while (cols.length <= Math.max(fromCol, toCol)) cols.push({ slots: [] });

      // Remove from source
      const src = cols[fromCol].slots;
      const actualIdx = src[fromIdx]?.moduleId === moduleId
        ? fromIdx
        : src.findIndex(sl => sl.moduleId === moduleId);
      let entry: SlotEntry | undefined;
      if (actualIdx >= 0) { [entry] = src.splice(actualIdx, 1); }
      if (!entry) entry = { moduleId, colSpan: 1, rowSpan: 1 };

      // Insert at destination
      const dst = cols[toCol].slots;
      const clampedIdx = Math.max(0, Math.min(toIdx, dst.length));
      dst.splice(clampedIdx, 0, entry);

      const next = { ...s.layout, columns: cols };
      persist(next);
      return { layout: next };
    });
  },

  reset() {
    persist(DEFAULT_LAYOUT);
    set({ layout: DEFAULT_LAYOUT });
  },

  load() {
    set({ layout: load() });
  },

  isPlaced(moduleId) {
    return get().layout.columns.some(c => c.slots.some(s => s.moduleId === moduleId));
  },
}));