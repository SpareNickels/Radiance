import { useSettings } from '../store/settingsStore'
import { useLayoutStore } from '../store/layoutStore'
import type { ModuleSize } from '../types/radio'
import { useViewport, type Viewport } from './useIsMobile'

export type { ModuleSize }

// A phone is one long column, so everything else starts minimized.
const OPEN_ON_PHONE = new Set(['KiwiReceiver', 'SpectrumWaterfall', 'KiwiTuner'])

export const defaultSize = (id: string, v: Viewport): ModuleSize =>
  v === 'phone' && !OPEN_ON_PHONE.has(id) ? 'minimized' : 'full'

/** Size of a module on the current tab, with a setter and a fold toggle (minimize ⇄ previous size).
 *  Lives in the tab's layout, so each tab can show the same module differently. Sizes saved before tabs
 *  existed (in settings) still apply until a tab sets its own. */
export function useModuleSize(moduleId: string) {
  const viewport = useViewport()
  const tabSize = useLayoutStore(s => s.layout.sizes?.[moduleId])
  const tabPrev = useLayoutStore(s => s.layout.sizesPrev?.[moduleId])
  const legacy     = useSettings(s => s.modules[moduleId]?.[`size.${viewport}`]) as ModuleSize | undefined
  const legacyPrev = useSettings(s => s.modules[moduleId]?.[`sizePrev.${viewport}`]) as ModuleSize | undefined
  const setModuleSize = useLayoutStore(s => s.setModuleSize)
  const size = tabSize ?? legacy ?? defaultSize(moduleId, viewport)
  const prev = tabPrev ?? legacyPrev

  const setSize = (next: ModuleSize) => {
    if (next === size) return
    setModuleSize(moduleId, next, next === 'minimized' ? size : undefined)
  }
  const toggleFold = () => setSize(size === 'minimized' ? (prev && prev !== 'minimized' ? prev : 'full') : 'minimized')
  return { size, setSize, toggleFold }
}

const placed = () => useLayoutStore.getState().layout.columns.flatMap(c => c.slots.map(s => s.moduleId))
const sizeOf = (id: string, v: Viewport): ModuleSize => useLayoutStore.getState().layout.sizes?.[id] ?? defaultSize(id, v)

/** True while some module on this tab is open, so the next press should fold them all. */
export function useAnyOpen(): boolean {
  const viewport = useViewport()
  return useLayoutStore(s => s.layout.columns.some(c => c.slots.some(sl => (s.layout.sizes?.[sl.moduleId] ?? defaultSize(sl.moduleId, viewport)) !== 'minimized')))
}

/** Fold every module on this tab to its title bar, or open them all again (each to the size it had before it was folded). */
export function setAllFolded(folded: boolean, viewport: Viewport) {
  const { setModuleSize, layout } = useLayoutStore.getState()
  for (const id of placed()) {
    const cur = sizeOf(id, viewport)
    if (folded) { if (cur !== 'minimized') setModuleSize(id, 'minimized', cur) }
    else if (cur === 'minimized') { const prev = layout.sizesPrev?.[id]; setModuleSize(id, prev && prev !== 'minimized' ? prev : 'full') }
  }
}
