// A strip under the top bar for the things about the controls that need an answer: someone asking for them, your own
// request, and the warning before an idle seat frees itself.

import { useEffect } from 'react'
import { controls, useControls, holderText } from '../../lib/controls'
import { useCountdown, clock } from '../../hooks/useCountdown'

export default function ControlsBar() {
  const state = useControls(s => s.state)
  const at    = useControls(s => s.at)
  const askLeft  = useCountdown(state?.ask?.expiresInSec ?? null, at)
  const idleLeft = useCountdown(state?.you ? state.idleInSec : null, at)
  const blocked  = useControls(s => s.nudge)
  // A nudge is about one thing just tried: it goes by itself.
  useEffect(() => {
    if (!blocked) return
    const t = setTimeout(() => useControls.setState({ nudge: null }), 8000)
    return () => clearTimeout(t)
  }, [blocked])
  if (!state) return null

  if (state.you && state.ask) return (
    <div className="controls-bar" role="alert">
      <span><b>{state.ask.name}</b> ({state.ask.device}) is asking for the controls · {clock(askLeft)}</span>
      <button className="rack-tool-btn controls-yes" onClick={() => void controls.answer(true)}>Allow</button>
      <button className="rack-tool-btn" onClick={() => void controls.answer(false)}>Not now</button>
    </div>
  )
  if (state.ask?.you) return (
    <div className="controls-bar" role="status">
      <span>{holderText(state).replace(/,$/, '')} has been asked for the controls · {clock(askLeft)}</span>
      <button className="rack-tool-btn" onClick={() => void controls.cancel()}>Cancel</button>
    </div>
  )
  if (state.you && idleLeft !== null && idleLeft <= 60) return (
    <div className="controls-bar" role="alert">
      <span>The controls free up in {clock(idleLeft)}</span>
      <button className="rack-tool-btn controls-yes" onClick={() => void controls.keep()}>Keep them</button>
    </div>
  )
  if (blocked && !state.you) return (
    <div className="controls-bar" role="alert">
      <span>{state.held
        ? <><b>{holderText(state).replace(/,$/, '')}</b> {state.yourAccount ? 'are' : 'is'} at the controls. </>
        : null}{blocked.what}{!state.held && !state.canTake ? ' Your account can listen within it.' : ''}</span>
      {state.canRequest && <button className="rack-tool-btn controls-yes" onClick={() => void controls.request()}>Request</button>}
      {state.canTake && <button className="rack-tool-btn controls-yes" onClick={() => void controls.take()}>{state.held ? 'Take over' : 'Take'}</button>}
      <button className="rack-tool-btn" onClick={() => useControls.setState({ nudge: null })} aria-label="Dismiss">✕</button>
    </div>
  )
  return null
}
