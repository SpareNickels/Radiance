// Who is at the controls: the one device that may move the shared radio and change its settings. The server decides and
// tells each device how things stand for it; this keeps that, and sends what the person asks for.

import { create } from 'zustand'
import { getConnection, HubConnectionState, Invoke, Push } from './signalr'
import { useTuneHistory } from '../store/tuneHistory'

export interface ControlState {
  held:         boolean
  holderName:   string
  holderDevice: string
  holderLocal:  boolean
  you:          boolean
  /** The holder is another device of your own account. */
  yourAccount:  boolean
  idleInSec:    number | null
  endsInSec:    number | null
  ask:          { name: string; device: string; you: boolean; expiresInSec: number } | null
  canTake:      boolean
  canRequest:   boolean
  /** Which connections hold the controls (owners only). */
  holderConnections: string[]
}

interface Controls {
  /** Null on a server without controls, or before it has said. */
  state: ControlState | null
  /** When `state` arrived, to count down from. */
  at: number
  /** This device's demodulator was removed because the radio moved away from it. */
  lost: { hz: number } | null
  /** Something this device just tried that needs the radio moved, when it may not move it. */
  nudge: { what: string; at: number } | null
  error: string
}

export const useControls = create<Controls>(() => ({ state: null, at: 0, lost: null, nudge: null, error: '' }))

async function send(method: string, ...args: unknown[]): Promise<void> {
  const hub = getConnection()
  if (hub.state !== HubConnectionState.Connected) return
  try {
    await hub.invoke(method, ...args)
    useControls.setState({ error: '' })
  } catch (e) {
    const msg = e instanceof Error ? e.message.replace(/^.*HubException:\s*/, '') : 'That did not work.'
    useControls.setState({ error: msg })
    say(msg)
  }
}

export const say = (text: string) => useTuneHistory.setState({ toast: { text, at: Date.now() } })

export const controls = {
  take:    () => send(Invoke.TakeControls),
  release: () => send(Invoke.ReleaseControls),
  request: () => send(Invoke.RequestControls),
  cancel:  () => send(Invoke.CancelRequest),
  answer:  (allow: boolean) => send(Invoke.AnswerRequest, allow),
  keep:    () => send(Invoke.ControlActivity),
  give:    (connectionId: string, minutes: number | null) => send(Invoke.GiveControls, connectionId, minutes),
}

/** Who has the controls, as said to this person. */
export function holderText(s: ControlState): string {
  if (s.yourAccount) return `You, on another device (${s.holderDevice}),`
  if (s.holderLocal) return 'Someone at the server computer'
  return `${s.holderName} (${s.holderDevice})`
}

/** May this device move the radio just now? Null where there are no controls (then the account alone decides). */
export function mayMoveRadio(): boolean | null {
  const s = useControls.getState().state
  return s === null ? null : s.you || (!s.held && s.canTake)
}

/** Say why nothing happened, and offer the way to get the controls (the strip under the top bar). */
export const nudge = (what: string) => useControls.setState({ nudge: { what, at: Date.now() } })

/** True, having said so, when another device holds the controls. */
export function someoneElseHolds(what: string): boolean {
  const s = useControls.getState().state
  if (!s?.held || s.you) return false
  nudge(what)
  return true
}

/** Called once, before the connection starts. */
export function listenForControls(): void {
  getConnection().on(Push.Controls, (next: ControlState) => {
    const was = useControls.getState().state
    if (was?.you && !next.you && next.held) say(`${holderText(next).replace(/,$/, '')} took the controls`)
    else if (was?.ask?.you && !next.ask && !next.you) say('The controls were not handed over')
    else if (was && !was.held && next.you) say('You are now at the controls')
    useControls.setState({ state: next, at: Date.now(), error: '', ...(next.you ? { nudge: null } : {}) })
  })

  // Touching the page is what keeps the seat from going idle. Sent now and then, not on every movement.
  let sent = 0
  const touched = () => {
    if (!useControls.getState().state?.you || Date.now() - sent < 15_000) return
    sent = Date.now()
    void controls.keep()
  }
  for (const type of ['pointerdown', 'keydown', 'wheel'] as const) window.addEventListener(type, touched, { passive: true })
}
