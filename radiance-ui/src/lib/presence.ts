// Who is connected to this Radiance. The server tells owners only; everyone else's list stays empty.

import { create } from 'zustand'
import { getConnection, HubConnectionState, Invoke, Push } from './signalr'

export interface PresenceEntry {
  connectionId: string
  name:         string
  role:         'owner' | 'viewer'
  guest:        boolean
  canRetune:    boolean
  local:        boolean
  device:       string
  since:        string
  /** Ids of the demodulators this device is playing. */
  listening:    string[]
}

interface Presence {
  people: PresenceEntry[]
  /** An owner disconnected this device: it stays disconnected until the page is reloaded. */
  removed: boolean
  refresh: () => Promise<void>
  remove: (connectionId: string) => Promise<void>
}

export const usePresence = create<Presence>(set => ({
  people: [],
  removed: false,
  async refresh() {
    const hub = getConnection()
    if (hub.state !== HubConnectionState.Connected) return
    set({ people: await hub.invoke<PresenceEntry[]>(Invoke.GetPresence) })
  },
  async remove(connectionId) {
    await getConnection().invoke(Invoke.RemoveConnection, connectionId)
  },
}))

/** Called once, before the connection starts, so the first list is not missed. */
export function listenForPresence(): void {
  const hub = getConnection()
  hub.on(Push.Presence, (people: PresenceEntry[]) => usePresence.setState({ people }))
  hub.on(Push.Removed, () => { usePresence.setState({ removed: true, people: [] }); void hub.stop() })
}
