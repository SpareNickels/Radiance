// What every source of radio signal has to do, so the rest of the app never asks which kind it is talking to.
//
// There are two backends today. The hub backend is a radio attached to the computer that runs the Radiance server (many
// demodulators, the server does the DSP). The web backend is a public receiver (a KiwiSDR or an OpenWebRX) that is reached from
// the browser (one channel, the receiver does the DSP and sends back audio and a picture). The store keeps both and routes each
// action to the one that is active (see `selectBackend`).
//
// To add a source, implement RadioBackend, give it the capabilities it really has (capabilities.ts), and register it in the store.

import type { DemodDescriptor, DemodMode, ReceiverState } from '../types/radio'

export type BackendKind = 'hub' | 'web'

/** The slice of the picture the screen is showing, as fractions (0 to 1) of what the source sent. */
export interface Crop { start: number; end: number }
export const isCropped = (c: Crop) => c.start > 0.001 || c.end < 0.999

/** What the store gives a backend to work with. */
export interface BackendHost {
  getState: () => ReceiverState
  patchState: (fn: (s: ReceiverState) => ReceiverState) => void
}

export interface RadioBackend {
  readonly kind: BackendKind

  /** The demodulator the user is tuned to, whatever kind of source this is. */
  tuned(s: ReceiverState): DemodDescriptor | undefined

  /** Retunes demodulator `id`, or makes one when there is none. Returns its id. Rejects with a plain message when the source refuses. */
  tune(id: string | null, hz: number, mode: DemodMode, lowHz: number, highHz: number): Promise<string | null>

  /** Makes `id` the demodulator the user is working with. A source with one channel has nothing to choose. */
  select(id: string): void

  removeDemod(id: string): Promise<void>
  removeAllDemods(): Promise<void>
  setSquelch(id: string, db: number, enabled: boolean): Promise<void>

  /** Moves what the source covers so `hz` is in the middle. */
  recenter(hz: number): Promise<void>

  /** A wheel notch on the picture. Returns false when the picture should be cropped on screen instead. */
  zoomAt(zoomIn: boolean, pivotHz: number, pivotFrac: number, crop: Crop): boolean

  /** A drag on the picture. Returns how far the source's view moved, or false when the picture should slide on screen instead. */
  panBy(deltaHz: number, crop: Crop): number | false
}
