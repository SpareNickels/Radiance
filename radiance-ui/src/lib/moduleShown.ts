import { createContext, useContext } from 'react'

/**
 * Modules stay alive while another tab is up, so that what they have gathered is not lost. This says whether this one is
 * on the current tab. Use it for things that should only happen while the module is there to be seen, such as keyboard
 * shortcuts. Drawing has its own check (lib/visibility), and gathering data should carry on regardless.
 */
export const ModuleShown = createContext(true)
export const useModuleShown = () => useContext(ModuleShown)
