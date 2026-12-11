// Connect to a receiver we only know by its address ("host:port"), e.g. from a saved memory.
// It reuses what the Receiver module knows about that address (type, TLS, relay) so the result is the
// same as picking it there. The caller is responsible for asking the user first.

import { useReceiverStore } from '../store/receiverStore'
import { splitRadioKey } from '../store/memoryStore'
import { getCatalog, loadSavedFavorites, fetchRelayEnabled, kindOf, refKey, type ReceiverRef, type ReceiverKind } from './receiverCatalog'
import type { DemodMode } from '../types/radio'

const LS_RECENT = 'radiance.kiwi.recent'

function recent(): ReceiverRef[] {
  try { return JSON.parse(localStorage.getItem(LS_RECENT) ?? '[]') } catch { return [] }
}

/** What a link already knows about the receiver, used when the catalog and our history do not. */
export interface ConnectHint { kind?: ReceiverKind; secure?: boolean }

/** Connect to `radioKey`, starting tuned to `hz`/`mode`. Resolves false if there is nothing to connect with. */
export async function connectToRadio(radioKey: string, hz: number, mode: DemodMode, hint: ConnectHint = {}): Promise<boolean> {
  const { host, port } = splitRadioKey(radioKey)
  if (!host) return false
  const cat = await getCatalog().catch(() => null)
  const ref: ReceiverRef | undefined =
    cat?.receivers.find(r => refKey(r) === radioKey)
    ?? loadSavedFavorites().find(r => refKey(r) === radioKey)
    ?? recent().find(r => refKey(r) === radioKey)
  const httpsPage = location.protocol === 'https:'
  const secure = ref?.secure ?? hint.secure ?? httpsPage
  const relay = !secure && httpsPage && await fetchRelayEnabled()
  useReceiverStore.getState().kiwiConnect(
    { host, port, secure, kind: ref ? kindOf(ref) : hint.kind ?? 'kiwi', relay, ident: 'Radiance' },
    hz, mode,
  )
  return true
}
