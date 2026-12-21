import { create } from 'zustand'
import { modernModuleKeys } from '../lib/legacyNames'

// ── Settings ────────────────────────────────────────────────────────────────
// Two scopes share one persisted snapshot:
//   • global  – app-wide appearance (text size, brightness, …)
//   • modules – per-module options, keyed by module id then option key
// Persistence goes through an adapter so localStorage can later be swapped for (or backed by) a
// server API for cross-device sync without touching any caller.

/** Material of the title plate on each module. 'flat' is the original dark label. */
export type PlateStyle = 'flat' | 'steel' | 'aluminum' | 'gunmetal' | 'black'
export const PLATES: PlateStyle[] = ['flat', 'steel', 'aluminum', 'gunmetal', 'black']
/** Color of the title bar the plate sits on (and the rack rails). */
export type BarColor = 'original' | 'slate' | 'graphite' | 'black' | 'navy' | 'teal' | 'steel'
export const BAR_COLORS: BarColor[] = ['original', 'slate', 'graphite', 'black', 'navy', 'teal', 'steel']

/** How prominent readouts are drawn: plain glowing text, or like a hardware display (seven-segment digits for
 *  numbers, dot matrix for text). */
export type ReadoutStyle = 'standard' | 'hardware'

export interface GlobalSettings {
  plate: PlateStyle
  bar: BarColor
  /** Default look of readouts. Each module can override it in its ⚙ menu. */
  readout: ReadoutStyle
  /** Multiplier applied to every UI font size. */
  textScale: number
  /** No text is ever drawn smaller than this many CSS px. */
  minTextPx: number
  /** 0 = original palette … 1 = brightest; lifts the secondary / dim text colors. */
  textBrightness: number
  /** Stop the screen sleeping while the app is open. */
  keepAwake: boolean
  /** Start the audio as soon as a receiver is connected (otherwise press Listen). */
  listenOnConnect: boolean
}

/** Settings that change what the app does rather than how it looks (Settings, Behavior). */
export const BEHAVIOR_KEYS: (keyof GlobalSettings)[] = ['keepAwake', 'listenOnConnect']

export const GLOBAL_DEFAULTS: GlobalSettings = {
  plate: 'black',
  bar: 'slate',
  readout: 'hardware',
  textScale: 1.15,
  minTextPx: 11,
  textBrightness: 0.35,
  keepAwake: true,
  listenOnConnect: false,
}

export interface SettingsSnapshot {
  v: 1
  global: Partial<GlobalSettings>
  modules: Record<string, Record<string, unknown>>
}

export interface SettingsAdapter {
  load(): SettingsSnapshot | null
  save(s: SettingsSnapshot): void
}

const KEY = 'radiance.settings.v1'

export const localStorageAdapter: SettingsAdapter = {
  load() {
    try {
      const raw = localStorage.getItem(KEY)
      if (!raw) return null
      const s = JSON.parse(raw) as SettingsSnapshot
      return s && s.v === 1 ? { ...s, modules: modernModuleKeys(s.modules) } : null
    } catch { return null }
  },
  save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* storage full or blocked */ }
  },
}

let adapter: SettingsAdapter = localStorageAdapter
/** Swap the persistence backend (e.g. a server-synced adapter). Reloads the store from it. */
export function setSettingsAdapter(a: SettingsAdapter) {
  adapter = a
  const s = a.load()
  if (s) useSettings.setState({ global: { ...GLOBAL_DEFAULTS, ...s.global }, modules: s.modules ?? {} })
}

interface SettingsState {
  global: GlobalSettings
  modules: Record<string, Record<string, unknown>>
  setGlobal: <K extends keyof GlobalSettings>(key: K, value: GlobalSettings[K]) => void
  resetGlobal: () => void
  setModule: (moduleId: string, key: string, value: unknown) => void
  resetModule: (moduleId: string) => void
  exportJson: () => string
  importJson: (text: string) => string | null   // returns an error message, or null on success
}

const initial = adapter.load()

export const useSettings = create<SettingsState>((set, get) => {
  const persist = () => {
    const { global, modules } = get()
    adapter.save({ v: 1, global, modules })
  }
  return {
    global:  { ...GLOBAL_DEFAULTS, ...initial?.global },
    modules: initial?.modules ?? {},

    setGlobal: (key, value) => { set(s => ({ global: { ...s.global, [key]: value } })); persist() },
    resetGlobal: () => { set({ global: { ...GLOBAL_DEFAULTS } }); persist() },

    setModule: (moduleId, key, value) => {
      set(s => ({ modules: { ...s.modules, [moduleId]: { ...s.modules[moduleId], [key]: value } } }))
      persist()
    },
    resetModule: moduleId => {
      set(s => { const m = { ...s.modules }; delete m[moduleId]; return { modules: m } })
      persist()
    },

    exportJson: () => JSON.stringify({ v: 1, global: get().global, modules: get().modules }, null, 2),
    importJson: text => {
      try {
        const s = JSON.parse(text) as SettingsSnapshot
        if (!s || s.v !== 1 || typeof s.global !== 'object') return 'Not a Radiance settings file'
        set({ global: { ...GLOBAL_DEFAULTS, ...s.global }, modules: modernModuleKeys(s.modules) })
        persist()
        return null
      } catch { return 'That is not valid JSON' }
    },
  }
})

/** One module option: `const [step, setStep] = useModuleSetting('Tuner', 'step', 100)`. */
export function useModuleSetting<T>(moduleId: string, key: string, fallback: T): [T, (v: T) => void] {
  const v = useSettings(s => s.modules[moduleId]?.[key]) as T | undefined
  const setModule = useSettings(s => s.setModule)
  return [v === undefined ? fallback : v, (next: T) => setModule(moduleId, key, next)]
}

/** The readout style a module should use: its own choice if it made one, else the global default. */
export function useReadoutStyle(moduleId: string, key = 'readout'): ReadoutStyle {
  const own = useSettings(s => s.modules[moduleId]?.[key]) as string | undefined
  const global = useSettings(s => s.global.readout)
  return own === 'hardware' || own === 'vfd' ? 'hardware' : own === 'standard' ? 'standard' : global   // 'vfd' = older saved value
}

// ── Applying appearance ─────────────────────────────────────────────────────

// Original palette → brightest, per text role. The dim tier moves the most: it carries the
// small labels that were hardest to read.
const TEXT_RAMP = {
  '--text-primary':   ['#c8d8e0', '#f2f8fb'],
  '--text-secondary': ['#7a9aaa', '#d2e2ea'],
  '--text-dim':       ['#3a5060', '#9db6c4'],
} as const

const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
function lerpColor(a: string, b: string, t: number) {
  const [x, y] = [hex(a), hex(b)]
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')
}

export function applyGlobalSettings(g: GlobalSettings, root: HTMLElement = document.documentElement) {
  root.dataset.plate = PLATES.includes(g.plate) ? g.plate : 'flat'
  root.dataset.bar = BAR_COLORS.includes(g.bar) ? g.bar : 'original'
  root.style.setProperty('--ts', String(g.textScale))
  root.style.setProperty('--fs-floor', `${g.minTextPx}px`)
  for (const [name, [from, to]] of Object.entries(TEXT_RAMP)) {
    root.style.setProperty(name, lerpColor(from, to, g.textBrightness))
  }
}

/** Effective px size for canvas text, matching the CSS `max(floor, size × scale)` rule. */
export function scaledPx(basePx: number): number {
  const { textScale, minTextPx } = useSettings.getState().global
  return Math.max(minTextPx, basePx * textScale)
}

applyGlobalSettings(useSettings.getState().global)
useSettings.subscribe(s => applyGlobalSettings(s.global))
