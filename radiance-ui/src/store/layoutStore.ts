import { create } from 'zustand';
import { type RackLayout, type ModuleSize, type ColumnFit, DEFAULT_LAYOUT, DEFAULT_MOBILE_LAYOUT, DEFAULT_TABLET_LAYOUT, type SlotEntry } from '../types/radio';
import { viewportNow, type Viewport } from '../lib/useIsMobile';
import { STARTER_TABS, templateLayout } from '../lib/tabTemplates';
import { modernLayout } from '../lib/legacyNames';

// v2: the default layout gained the receiver modules; old saved layouts would hide them.
// The phone has its own single-column layout and its own saved layouts.
const storageKey = (v: Viewport) => ({ phone: 'radiance.layout.mobile.v1', tablet: 'radiance.layout.tablet.v1', desktop: 'radiance.layout.v7' })[v];
const presetsKey = (v: Viewport) => ({ phone: 'radiance.layoutPresets.mobile.v1', tablet: 'radiance.layoutPresets.tablet.v1', desktop: 'radiance.layoutPresets.v1' })[v];
const tabsKey    = (v: Viewport) => `radiance.tabs.${v}.v1`;
/** Every storage key that holds layout data for a viewport (used by backup and restore). */
export const layoutStorageKeys = (v: Viewport) => ({ tabs: tabsKey(v), presets: presetsKey(v), legacy: storageKey(v) });
const factory    = (v: Viewport) => ({ phone: DEFAULT_MOBILE_LAYOUT, tablet: DEFAULT_TABLET_LAYOUT, desktop: DEFAULT_LAYOUT })[v];
/** Most columns each viewport can show. */
export const MAX_COLUMNS: Record<Viewport, number> = { phone: 1, tablet: 2, desktop: 6 };

type Presets = Record<string, RackLayout>;

/** A tab is a named screen: its columns, the modules in them, and each module's size. */
export interface RackTab { id: string; name: string; layout: RackLayout }
interface TabSet { active: string; tabs: RackTab[] }

interface LayoutStore {
  layout:     RackLayout;       // what is on screen (the draft while editing)
  saved:      RackLayout;       // last saved layout (what Cancel returns to)
  presets:    Presets;          // named layouts kept in browser storage
  tabs:       RackTab[];        // saved tabs; the active one's layout is mirrored in `layout`
  activeTab:  string;
  viewport:   Viewport;         // which viewport's layout this is
  isLocked:   boolean;          // false = layout editing mode
  editBase:   TabSet | null;    // the tabs as they were when editing began (what Cancel returns to)
  isDragging: boolean;

  setViewport:  (v: Viewport) => void;  // switch between the phone, tablet and desktop layouts

  // Tabs. While editing, adding, renaming, deleting and switching tabs all change a draft of the whole
  // tab set; nothing is stored until Save, and Cancel drops every change made since editing began.
  selectTab:    (id: string) => void;
  addTab:       (name: string, layout: RackLayout) => void;   // from the locked screen this starts editing
  renameTab:    (id: string, name: string) => void;
  deleteTab:    (id: string) => void;     // never removes the last tab
  setModuleSize: (moduleId: string, size: ModuleSize, prev?: ModuleSize) => void;

  // Editing session
  startEditing: () => void;
  save:         () => void;     // persist every change to every tab and leave edit mode
  cancel:       () => void;     // drop every change to every tab and leave edit mode
  isDirty:      () => boolean;

  // Draft edits (not persisted until save)
  setDragging:  (v: boolean) => void;
  setColumns:   (n: number) => void;
  setColumnFit: (col: number, fit: ColumnFit) => void;
  reload:       () => void;     // re-read tabs and saved layouts from browser storage (after an import)
  addModule:   (moduleId: string, toColumn?: number) => void;
  removeModule: (moduleId: string) => void;
  moveModule:   (moduleId: string, fromCol: number, fromIdx: number, toCol: number, toIdx: number) => void;
  reset:        () => void;     // draft = factory default

  // Named layouts
  savePreset:   (name: string) => void;
  applyPreset:  (name: string) => void;   // into the draft
  deletePreset: (name: string) => void;

  isPlaced:     (moduleId: string) => boolean;
}

function persistTabs(t: TabSet, m: Viewport) {
  try { localStorage.setItem(tabsKey(m), JSON.stringify(t)); } catch { /* ignore */ }
}

/** Modules that were folded into another. The VFO's center stepping and span now live in Radio Control, so a saved layout
 *  swaps the VFO for Radio Control, or just drops it where Radio Control is already placed. Nothing the user saved is erased. */
const RETIRED: Record<string, string> = { VfoPanel: 'RadioControl' }
function retire(layout: RackLayout): RackLayout {
  const l = modernLayout(layout);
  if (!l?.columns?.some(c => c.slots.some(sl => sl.moduleId in RETIRED))) return l;
  const placed = new Set(l.columns.flatMap(c => c.slots.map(sl => sl.moduleId)));
  return { ...l, columns: l.columns.map(c => ({ ...c, slots: c.slots.flatMap(sl => {
    const to = RETIRED[sl.moduleId];
    if (!to) return [sl];
    if (placed.has(to)) return [];
    placed.add(to);
    return [{ ...sl, moduleId: to }];
  }) })) };
}

function loadLayout(m: Viewport): RackLayout {
  try {
    const raw = localStorage.getItem(storageKey(m));
    if (raw) return retire(JSON.parse(raw) as RackLayout);
  } catch { /* ignore */ }
  return factory(m);
}

/** Saved tabs. A layout saved before tabs existed becomes the first tab, so nothing is lost.
 *  Only a browser with nothing saved at all starts with the starter tabs. */
function loadTabs(m: Viewport): TabSet {
  try {
    const raw = localStorage.getItem(tabsKey(m));
    if (raw) {
      const t = JSON.parse(raw) as TabSet;
      if (Array.isArray(t.tabs) && t.tabs.length > 0) return { tabs: t.tabs.map(x => ({ ...x, layout: retire(x.layout) })), active: t.tabs.some(x => x.id === t.active) ? t.active : t.tabs[0].id };
    }
  } catch { /* ignore */ }
  let hadLayout = true;
  try { hadLayout = localStorage.getItem(storageKey(m)) !== null; } catch { /* ignore */ }
  if (!hadLayout) {
    return { active: STARTER_TABS[0].id, tabs: STARTER_TABS.map(t => ({ id: t.id, name: t.label, layout: templateLayout(t.id, m) })) };
  }
  return { active: 'main', tabs: [{ id: 'main', name: 'Main', layout: loadLayout(m) }] };
}

function loadPresets(m: Viewport): Presets {
  try {
    const raw = localStorage.getItem(presetsKey(m));
    if (raw) return Object.fromEntries(Object.entries(JSON.parse(raw) as Presets).map(([k, v]) => [k, retire(v)]));
  } catch { /* ignore */ }
  return {};
}

function persistPresets(p: Presets, m: Viewport) {
  try { localStorage.setItem(presetsKey(m), JSON.stringify(p)); } catch { /* ignore */ }
}

const clone = (l: RackLayout): RackLayout => JSON.parse(JSON.stringify(l));
const cloneTabs = (t: RackTab[]): RackTab[] => JSON.parse(JSON.stringify(t));

/** The tab set with the on-screen draft folded back into the tab it belongs to. */
const withDraft = (tabs: RackTab[], activeTab: string, layout: RackLayout): RackTab[] =>
  tabs.map(t => t.id === activeTab ? { ...t, layout: clone(layout) } : t);

/** True when anything differs from how editing began: a layout, a tab name, or a tab added or removed. */
export function editDirty(s: Pick<LayoutStore, 'tabs' | 'activeTab' | 'layout' | 'editBase'>): boolean {
  if (!s.editBase) return false;
  return JSON.stringify(withDraft(s.tabs, s.activeTab, s.layout)) !== JSON.stringify(s.editBase.tabs);
}

const view0 = viewportNow();
const tabs0 = loadTabs(view0);
const initial = tabs0.tabs.find(t => t.id === tabs0.active)!.layout;
const newId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export const useLayoutStore = create<LayoutStore>((set, get) => ({
  layout:     initial,
  saved:      initial,
  presets:    loadPresets(view0),
  tabs:       tabs0.tabs,
  activeTab:  tabs0.active,
  viewport:   view0,
  isLocked:   true,
  editBase:   null,
  isDragging: false,

  setViewport(m) {
    if (m === get().viewport) return;
    // Crossing the breakpoint abandons any draft; the other viewport has its own layout.
    const t = loadTabs(m);
    const layout = t.tabs.find(x => x.id === t.active)!.layout;
    set({ viewport: m, isLocked: true, editBase: null, isDragging: false, layout, saved: clone(layout), presets: loadPresets(m), tabs: t.tabs, activeTab: t.active });
  },

  selectTab(id) {
    const s = get();
    if (id === s.activeTab) return;
    if (!s.tabs.some(t => t.id === id)) return;
    if (s.isLocked) {
      const tab = s.tabs.find(t => t.id === id)!;
      persistTabs({ active: id, tabs: s.tabs }, s.viewport);
      set({ activeTab: id, layout: clone(tab.layout), saved: clone(tab.layout) });
    } else {
      // Editing: park this tab's draft and open the other one's.
      const tabs = withDraft(s.tabs, s.activeTab, s.layout);
      set({ tabs, activeTab: id, layout: clone(tabs.find(t => t.id === id)!.layout), isDragging: false });
    }
  },

  addTab(name, layout) {
    const s = get();
    // Adding a tab is a layout edit: from the locked screen it opens edit mode, and stays a draft until Save.
    const base = s.isLocked ? { editBase: { active: s.activeTab, tabs: cloneTabs(s.tabs) }, isLocked: false, saved: clone(s.layout) } : {};
    const tabs0 = withDraft(s.tabs, s.activeTab, s.layout);
    const tab: RackTab = { id: newId(), name: name.trim() || 'Tab', layout: clone(layout) };
    set({ ...base, tabs: [...tabs0, tab], activeTab: tab.id, layout: clone(tab.layout), isDragging: false });
  },

  renameTab(id, name) {
    const s = get();
    const n = name.trim();
    if (!n) return;
    const tabs = s.tabs.map(t => t.id === id ? { ...t, name: n } : t);
    if (s.isLocked) persistTabs({ active: s.activeTab, tabs }, s.viewport);
    set({ tabs });
  },

  deleteTab(id) {
    const s = get();
    if (s.tabs.length <= 1) return;
    const i = s.tabs.findIndex(t => t.id === id);
    if (i < 0) return;
    const tabs = withDraft(s.tabs, s.activeTab, s.layout).filter(t => t.id !== id);
    const active = id === s.activeTab ? tabs[Math.min(i, tabs.length - 1)].id : s.activeTab;
    const layout = tabs.find(t => t.id === active)!.layout;
    // Part of the edit: the tab is only really gone once the layout is saved.
    if (s.isLocked) persistTabs({ active, tabs }, s.viewport);
    set({ tabs, activeTab: active, layout: clone(layout), ...(s.isLocked ? { saved: clone(layout) } : {}), isDragging: false });
  },

  setModuleSize(moduleId, size, prev) {
    const s = get();
    const apply = (l: RackLayout): RackLayout => ({
      ...l,
      sizes: { ...l.sizes, [moduleId]: size },
      ...(prev ? { sizesPrev: { ...l.sizesPrev, [moduleId]: prev } } : {}),
    });
    if (s.isLocked) {
      // Folding or resizing is an immediate, saved action, not part of a layout edit.
      const layout = apply(s.layout);
      const tabs = s.tabs.map(t => t.id === s.activeTab ? { ...t, layout } : t);
      persistTabs({ active: s.activeTab, tabs }, s.viewport);
      set({ layout, saved: clone(layout), tabs });
    } else set({ layout: apply(s.layout) });
  },

  startEditing() {
    set(s => ({ isLocked: false, saved: clone(s.layout), editBase: { active: s.activeTab, tabs: cloneTabs(s.tabs) } }));
  },

  save() {
    const { layout, tabs, activeTab, viewport } = get();
    const next = withDraft(tabs, activeTab, layout);
    persistTabs({ active: activeTab, tabs: next }, viewport);
    set({ isLocked: true, editBase: null, isDragging: false, saved: clone(layout), tabs: next });
  },

  cancel() {
    set(s => {
      const base = s.editBase;
      if (!base) return { isLocked: true, isDragging: false, layout: clone(s.saved) };
      const active = base.tabs.some(t => t.id === base.active) ? base.active : base.tabs[0].id;
      const layout = base.tabs.find(t => t.id === active)!.layout;
      return { isLocked: true, editBase: null, isDragging: false, tabs: cloneTabs(base.tabs), activeTab: active, layout: clone(layout), saved: clone(layout) };
    });
  },

  isDirty() {
    return editDirty(get());
  },

  setDragging(v) {
    if (get().isLocked) return;
    set({ isDragging: v });
  },

  setColumns(n) {
    const count = Math.max(1, Math.min(MAX_COLUMNS[get().viewport], n));
    set(s => {
      const cols = s.layout.columns.map(c => ({ ...c, slots: [...c.slots] }));
      while (cols.length < count) cols.push({ slots: [] });
      // Shrinking: fold the removed columns' modules into the last remaining one so nothing is lost.
      while (cols.length > count) {
        const extra = cols.pop()!;
        cols[count - 1].slots.push(...extra.slots);
      }
      return { layout: { ...s.layout, columnCount: count, columns: cols } };
    });
  },

  setColumnFit(col, fit) {
    set(s => {
      const cols = s.layout.columns.map(c => ({ ...c, slots: [...c.slots] }));
      while (cols.length <= col) cols.push({ slots: [] });
      cols[col] = { ...cols[col], fit };
      return { layout: { ...s.layout, columns: cols } };
    });
  },

  reload() {
    const v = get().viewport;
    const t = loadTabs(v);
    const layout = t.tabs.find(x => x.id === t.active)!.layout;
    set({ isLocked: true, editBase: null, isDragging: false, layout: clone(layout), saved: clone(layout), presets: loadPresets(v), tabs: t.tabs, activeTab: t.active });
  },

  addModule(moduleId, toColumn) {
    if (get().isPlaced(moduleId)) return;
    set(s => {
      // Default: the column with the fewest modules, so a new one lands where there is room.
      if (toColumn === undefined) {
        const lens = Array.from({ length: s.layout.columnCount }, (_, i) => s.layout.columns[i]?.slots.length ?? 0);
        toColumn = lens.indexOf(Math.min(...lens));
      }
      const cols = s.layout.columns.map(c => ({ ...c, slots: [...c.slots] }));
      while (cols.length <= toColumn) cols.push({ slots: [] });
      cols[toColumn].slots.push({ moduleId, colSpan: 1, rowSpan: 1 });
      return { layout: { ...s.layout, columns: cols } };
    });
  },

  removeModule(moduleId) {
    set(s => {
      const cols = s.layout.columns.map(c => ({
        ...c,
        slots: c.slots.filter(sl => sl.moduleId !== moduleId),
      }));
      return { layout: { ...s.layout, columns: cols } };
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

      return { layout: { ...s.layout, columns: cols } };
    });
  },

  reset() {
    set({ layout: clone(factory(get().viewport)) });
  },

  savePreset(name) {
    const n = name.trim();
    if (!n) return;
    const presets = { ...get().presets, [n]: clone(get().layout) };
    persistPresets(presets, get().viewport);
    set({ presets });
  },

  applyPreset(name) {
    const p = get().presets[name];
    if (p) set({ layout: clone(p) });
  },

  deletePreset(name) {
    const presets = { ...get().presets };
    delete presets[name];
    persistPresets(presets, get().viewport);
    set({ presets });
  },

  isPlaced(moduleId) {
    return get().layout.columns.some(c => c.slots.some(s => s.moduleId === moduleId));
  },
}));
