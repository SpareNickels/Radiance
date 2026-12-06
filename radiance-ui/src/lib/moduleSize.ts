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
