// The hub backend: a radio attached to the computer that runs the Radiance server.
//
// The server owns the radio and does the DSP, and it keeps the demodulators. Each command here is sent to the server, which
// answers with a DeviceState push that updates the screen (see the store). A few commands also update the screen first, so
// dragging and tuning feel instant.

import { canRetune } from '../../lib/auth'
import { nudge, say, useControls } from '../../lib/controls'
import { isDeviceDemod, rememberDeviceDemod } from '../../lib/demodOwner'
import { Invoke } from '../../lib/signalr'
import { isInSpan, type DemodDescriptor, type DemodMode } from '../../types/radio'
import type { RadioInfo } from '../../store/receiverStore'
import type { BackendHost, Crop, RadioBackend } from '../radioBackend'
import { isCropped } from '../radioBackend'

export interface HubHost extends BackendHost {
  /** Calls a server method. Resolves null (and does nothing) while the server link is down. */
  invoke: <T = void>(method: string, ...args: unknown[]) => Promise<T | null>
  /** The connected radio, or null. */
  radio: () => RadioInfo | null
}

export function createHubBackend(host: HubHost) {
  // Panning moves the radio's center in steps, so the radio is not retuned on every mouse move.
  let panTarget: number | null = null
  let panTimer: ReturnType<typeof setTimeout> | null = null

  function setActive(id: string | null) {
    host.patchState(s => ({ ...s, view: { ...s.view, activeDemodId: id } }))
  }

  /** Whether this device may move the radio; if not, says so where it can be seen. Nothing else should happen then. */
  function mayMove(what: string): boolean {
    if (canRetune()) return true
    nudge(what)
    return false
  }

  /** Retunes the radio first when `hz` is outside what it covers now. False if that is not this device's to do. */
  async function coverFrequency(hz: number): Promise<boolean> {
    if (isInSpan(host.getState().hardware, hz)) return true
    if (!mayMove(`${(hz / 1e6).toFixed(4)} MHz is outside what the radio is covering.`)) return false
    await api.recenter(hz)
    return true
  }

  const api = {
    kind: 'hub' as const,

    tuned: (s: { demods: DemodDescriptor[]; view: { activeDemodId: string | null } }) =>
      // With nothing selected on this device, it is this device's own channel: never another's.
      s.demods.find(d => d.id === s.view.activeDemodId) ?? s.demods.find(isDeviceDemod),

    async tune(id: string | null, hz: number, mode: DemodMode, lowHz: number, highHz: number): Promise<string | null> {
      if (!await coverFrequency(hz)) return null
      if (id) {
        await host.invoke(Invoke.UpdateDemod, { id, frequencyHz: hz, mode, filterLowHz: lowHz, filterHighHz: highHz })
        return id
      }
      let made: string | null
      try {
        made = await host.invoke<string>(Invoke.CreateDemod, {
          id: '',    // the server assigns it
          frequencyHz: hz, mode, filterLowHz: lowHz, filterHighHz: highHz,
        })
      } catch (e) {
        // Said out loud: the server has limits of its own, such as how many demodulators one person may have.
        say(e instanceof Error ? e.message.replace(/^.*HubException:\s*/, '') : 'That did not work.')
        return null
      }
      // The server's push will fill in the demodulator list. Select it now so the screen responds without waiting for the round trip.
      if (made) { rememberDeviceDemod(made); setActive(made); useControls.setState({ lost: null }) }
      return made
    },

    select(id: string) {
      if (host.getState().view.activeDemodId !== id) setActive(id)
    },

    async removeDemod(id: string) {
      await host.invoke(Invoke.DestroyDemod, { id })
      if (host.getState().view.activeDemodId === id) setActive(null)
    },

    async removeAllDemods() {
      await host.invoke(Invoke.DestroyAllDemods)
      setActive(null)
    },

    async setSquelch(id: string, db: number, enabled: boolean) {
      await host.invoke(Invoke.SetSquelch, { demodId: id, db, enabled })
    },

    async recenter(hz: number) {
      if (!mayMove('Moving the radio changes what everyone sees.')) return
      // Optimistic update: the server confirms with a DeviceState push.
      host.patchState(s => {
        const sr = s.hardware.sampleRateHz
        return { ...s, hardware: { ...s.hardware, hwCenterHz: hz, spanLowHz: hz - sr / 2, spanHighHz: hz + sr / 2 } }
      })
      await host.invoke(Invoke.SetHwCenter, { hz })
    },

    // A radio on this computer: zooming in crops the picture. Zooming out past the whole span widens what the radio captures.
    zoomAt(zoomIn: boolean, _pivotHz: number, _pivotFrac: number, crop: Crop) {
      const radio = host.radio()
      if (zoomIn || isCropped(crop) || !radio) return false
      if (!mayMove('Seeing more than this would change what the radio captures.')) return true   // nothing moves
      const rates = [...radio.capabilities.sampleRates].sort((a, b) => a - b)
      const next = rates.find(r => r > host.getState().hardware.sampleRateHz * 1.01)
      if (next === undefined) return false
      void api.setSampleRate(next)
      return true
    },

    // Inside a cropped view the picture just slides. Once the view reaches the edge of what the radio captures (or is not cropped
    // at all) the radio's own center follows the drag.
    panBy(deltaHz: number, _crop: Crop): number | false {
      const radio = host.radio()
      if (!radio) return false
      const { hardware: hw, view: v } = host.getState()
      if (isCropped({ start: v.zoomStart, end: v.zoomEnd }) && !((v.zoomStart <= 0.001 && deltaHz < 0) || (v.zoomEnd >= 0.999 && deltaHz > 0))) return false
      if (!mayMove('There is nothing to see past what the radio is covering.')) return 0   // the picture stays, the edge lights
      const half = hw.sampleRateHz / 2, caps = radio.capabilities
      const from = panTarget ?? hw.hwCenterHz
      const to = Math.max(caps.minHz + half, Math.min(caps.maxHz - half, from + deltaHz))
      if (to === from) return 0
      panTarget = to
      panTimer ??= setTimeout(() => {
        panTimer = null
        const t = panTarget; panTarget = null
        if (t !== null) void api.recenter(t)
      }, 200)
      return to - from
    },

    // ── Hub only ─────────────────────────────────────────────────────────────

    async setSampleRate(hz: number) {
      if (!mayMove('Changing the span changes it for everyone.')) return
      host.patchState(s => {
        const center = s.hardware.hwCenterHz
        return { ...s, hardware: { ...s.hardware, sampleRateHz: hz, spanLowHz: center - hz / 2, spanHighHz: center + hz / 2 } }
      })
      await host.invoke(Invoke.SetSampleRate, { sps: hz })
    },
  }

  return api satisfies RadioBackend
}

export type HubBackend = ReturnType<typeof createHubBackend>
