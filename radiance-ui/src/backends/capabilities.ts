// What a radio backend can do, and how modules say what they need.
//
// A backend (the radio on this computer, or a public web receiver; see radioBackend.ts) is described by the set of
// capabilities it offers. A module lists the capabilities it requires (MODULE_REGISTRY[].requires) and is
// shown only while the active source offers all of them. To support a new radio, add a source below
// and give it the capabilities it really has; no module needs to know the radio's name.

import { useReceiverStore, selectOnWeb } from '../store/receiverStore'
import { useSettings } from '../store/settingsStore'
import { useWebDetails } from './web/webDetails'
import type { BackendKind } from './radioBackend'

export type Capability =
  | 'tune'            // retune the demodulator frequency / mode / passband
  | 'multiDemod'      // several demodulators at once
  | 'hardwareControl' // device gain steps, antenna port, sample rate, center frequency
  | 'remoteAgc'       // AGC / manual gain on a remote receiver
  | 'serverZoom'      // the server zooms and pans the waterfall (we ask for a view)
  | 'audioTap'        // demodulated audio is available in the browser, so in-browser decoders can run

export const SOURCE_CAPABILITIES: Record<BackendKind, ReadonlySet<Capability>> = {
  web: new Set<Capability>(['tune', 'serverZoom', 'remoteAgc', 'audioTap']),
  hub:  new Set<Capability>(['tune', 'multiDemod', 'hardwareControl', 'audioTap']),
}

export const CAPABILITY_LABEL: Record<Capability, string> = {
  tune: 'tuning', multiDemod: 'several demods', hardwareControl: 'device control',
  remoteAgc: 'remote AGC', serverZoom: 'server zoom', audioTap: 'audio decoding',
}

export const meets = (required: readonly Capability[], have: ReadonlySet<Capability>) => required.every(c => have.has(c))

/** Where the user is listening from: the radio attached to this computer's server, or a web SDR. */
export type SourceChoice = 'local' | 'web'

const SOURCE_MODULE = 'RadioPicker'   // the Radio module owns this choice
const SOURCE_KEY = 'source'

/** A local radio is "available" when the server is reachable and reports at least one device. */
export function useLocalAvailable(): boolean {
  const up = useReceiverStore(s => s.connectionStatus === 'Connected' || s.connectionStatus === 'Receiving')
  const n  = useReceiverStore(s => s.availableDevices.length)
  return up && n > 0
}

/**
 * Local or web. An explicit choice wins; otherwise local if a physical radio is available, else web.
 * Being connected to a web receiver always counts as web.
 */
export function useSourceChoice(): { choice: SourceChoice; auto: boolean; setChoice: (c: SourceChoice) => void } {
  const stored = useSettings(s => s.modules[SOURCE_MODULE]?.[SOURCE_KEY]) as SourceChoice | undefined
  const setModule = useSettings(s => s.setModule)
  const localAvailable = useLocalAvailable()
  const onWeb = useReceiverStore(selectOnWeb)
  // Local needs a radio to be there, whatever was remembered.
  const choice: SourceChoice = onWeb || !localAvailable ? 'web' : stored ?? 'local'
  return {
    choice,
    auto: stored === undefined,
    setChoice: c => {
      // Only remembers which side you were looking at. A connected receiver stays connected: the other
      // source takes over when you actually connect to something there (see LocalRadio).
      setModule(SOURCE_MODULE, SOURCE_KEY, c)
    },
  }
}

/**
 * The source whose capabilities apply right now. A connected radio on this computer decides it, whichever side of the
 * Radio module you are looking at, so its controls do not vanish while you browse the web receivers.
 */
export function useSource(): BackendKind {
  const { choice } = useSourceChoice()
  const localConnected = useReceiverStore(s => !selectOnWeb(s) && s.radio !== null)
  return localConnected || choice === 'local' ? 'hub' : 'web'
}

// An OpenWebRX receiver is a web source that shows one fixed slice at a time and does its own gain
// control: no server-side zoom/pan, no remote AGC.
const NO_SLICE_CONTROL = new Set<Capability>(['serverZoom', 'remoteAgc'])
const OWRX_CAPABILITIES: ReadonlySet<Capability> =
  new Set([...SOURCE_CAPABILITIES.web].filter(c => !NO_SLICE_CONTROL.has(c)))

/** The three kinds of radio you can listen to, for the "what works with what" view. */
export type RadioKind = 'kiwi' | 'openwebrx' | 'local'
export const capabilitiesOf = (k: RadioKind): ReadonlySet<Capability> =>
  k === 'local' ? SOURCE_CAPABILITIES.hub : k === 'openwebrx' ? OWRX_CAPABILITIES : SOURCE_CAPABILITIES.web

export function useCapabilities(): ReadonlySet<Capability> {
  const source = useSource()
  const fixedSlice = useWebDetails(s => s.details.zoomMax === 0)
  return source === 'web' && fixedSlice ? OWRX_CAPABILITIES : SOURCE_CAPABILITIES[source]
}
