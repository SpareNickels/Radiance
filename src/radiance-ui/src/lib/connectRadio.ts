// Connect to a receiver we only know by its address ("host:port"), e.g. from a saved memory.
// It reuses what the Receiver module knows about that address (type, TLS, relay) so the result is the
// same as picking it there. The caller is responsible for asking the user first.

import { useReceiverStore } from '../store/receiverStore'
import { splitRadioKey, localRadioKey, LOCAL_PREFIX } from '../store/memoryStore'
import { tuneTo } from './radio'
import { getCatalog, loadSavedFavorites, fetchRelayEnabled, kindOf, refKey, RECENT_KEY, type ReceiverRef, type ReceiverKind } from './receiverCatalog'
import type { DemodMode } from '../types/radio'


function recent(): ReceiverRef[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') } catch { return [] }
}

/** What a link already knows about the receiver, used when the catalog and our history do not. */
export interface ConnectHint { kind?: ReceiverKind; secure?: boolean }

/** Wait until `ready` is true of the store, giving up after a few seconds. */
function waitFor(ready: () => boolean, ms = 8000): Promise<boolean> {
  if (ready()) return Promise.resolve(true)
  return new Promise(resolve => {
    const done = (ok: boolean) => { clearTimeout(timer); stop(); resolve(ok) }
    const stop = useReceiverStore.subscribe(() => { if (ready()) done(true) })
    const timer = setTimeout(() => done(false), ms)
  })
}

/**
 * Listen on a radio of the server computer and tune it. `key` names a particular radio ("local:serial"); plain "local" takes
 * whichever is running. Starting a stopped radio, or changing radios, needs the controls, which the store checks.
 */
async function connectLocal(key: string, hz: number, mode: DemodMode): Promise<boolean> {
  const wanted = key.startsWith(LOCAL_PREFIX) ? key : null
  const store = () => useReceiverStore.getState()
  if (store().backend === 'web') store().disconnectWeb()
  const running = () => {
    const s = store()
    return s.connectionStatus === 'Receiving' && !!s.radio && (!wanted || localRadioKey(s.radio) === wanted)
  }
  if (!running()) {
    const device = wanted ? store().availableDevices.find(d => localRadioKey({ serial: d.serial, model: d.name }) === wanted) : undefined
    if (wanted && !device) return false
    await store().connectDevice(device?.id)
    if (!(await waitFor(running))) return false
  }
  await tuneTo({ hz, mode })
  return true
}

/** Connect to `radioKey`, starting tuned to `hz`/`mode`. Resolves false if there is nothing to connect with. */
export async function connectToRadio(radioKey: string, hz: number, mode: DemodMode, hint: ConnectHint = {}): Promise<boolean> {
  if (radioKey === 'local' || radioKey.startsWith(LOCAL_PREFIX)) return connectLocal(radioKey, hz, mode)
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
  useReceiverStore.getState().connectWeb(
    { host, port, secure, kind: ref ? kindOf(ref) : hint.kind ?? 'kiwi', relay, ident: 'Radiance' },
    hz, mode,
  )
  return true
}
