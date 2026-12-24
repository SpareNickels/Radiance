import { useState } from 'react'

// Each module is rendered once, into a box of its own, and that box is moved into whichever slot the current tab has for
// it. A tab switch then moves modules on and off the screen without rebuilding them.

export function useModuleHosts(onScreen: readonly string[], onAnyTab: ReadonlySet<string>) {
  const [hosts] = useState(() => new Map<string, HTMLDivElement>())
  const [alive, setAlive] = useState<string[]>([])

  // A module starts the first time it is seen, and stays until no tab has it.
  const next = [...alive.filter(id => onAnyTab.has(id)), ...onScreen.filter(id => !alive.includes(id))]
  if (next.join() !== alive.join()) setAlive(next)

  const hostFor = (id: string) => {
    let host = hosts.get(id)
    if (!host) {
      host = document.createElement('div')
      host.className = 'module-host'
      hosts.set(id, host)
    }
    return host
  }
  /** Ref for a slot: brings the module's box into it. */
  const attach = (id: string) => (slot: HTMLDivElement | null) => {
    const host = hostFor(id)
    if (slot && host.parentNode !== slot) slot.appendChild(host)
  }
  return { alive: next, hostFor, attach }
}
