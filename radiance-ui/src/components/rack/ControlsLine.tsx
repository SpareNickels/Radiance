// Who is at the controls, and what this device can do about it. Part of the Radio module's local view.

import { controls, useControls, holderText } from '../../lib/controls'
import { useCountdown, clock } from '../../hooks/useCountdown'

export default function ControlsLine() {
  const state = useControls(s => s.state)
  const at    = useControls(s => s.at)
  const ends  = useCountdown(state?.endsInSec ?? null, at)
  if (!state) return null
  const who = state.you ? 'You are at the controls'
    : state.held ? `${holderText(state)} ${state.yourAccount ? 'are' : 'is'} at the controls`
    : 'Controls are free'
  return (
    <div className="controls-line">
      <span className={state.you ? 'controls-you' : undefined}>{who}{ends !== null && state.held ? ` · ${clock(ends)} left` : ''}</span>
      {state.you && <button className="rack-tool-btn" onClick={() => void controls.release()}>Release</button>}
      {state.canRequest && <button className="rack-tool-btn" onClick={() => void controls.request()}>Request</button>}
      {state.canTake && <button className="rack-tool-btn" onClick={() => void controls.take()}>{state.held ? 'Take over' : 'Take'}</button>}
    </div>
  )
}
