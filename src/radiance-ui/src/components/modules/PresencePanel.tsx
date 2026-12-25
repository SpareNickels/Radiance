import { useEffect, useState } from 'react'
import RackModule from '../rack/RackModule'
import { controls, useControls } from '../../lib/controls'
import { isOwner, useAuth } from '../../lib/auth'
import { usePresence, type PresenceEntry } from '../../lib/presence'
import { getConnection } from '../../lib/signalr'
import { useReceiverStore, selectDemods } from '../../store/receiverStore'
import { formatHz } from '../../types/radio'

const roleOf = (p: PresenceEntry) =>
  p.guest ? 'Guest' : p.role === 'owner' ? 'Owner' : p.canRetune ? 'Operator' : 'Listener'

const since = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

function Person({ person, you }: { person: PresenceEntry; you: boolean }) {
  const demods = useReceiverStore(selectDemods)
  const remove = usePresence(s => s.remove)
  const [asked, setAsked] = useState(false)
  const [error, setError] = useState('')
  const playing = demods.filter(d => person.listening.includes(d.id))
  const atControls = useControls(s => !!s.state?.holderConnections.includes(person.connectionId))
  const owner = useAuth(a => isOwner(a.me))

  async function disconnect() {
    if (!asked) { setAsked(true); return }
    try { await remove(person.connectionId) } catch { setError('Could not disconnect them.') }
  }

  return (
    <div className="who-row">
      <div className="who-head">
        <span className="who-name">{person.local && person.name === 'This computer' ? 'At the server computer' : person.name}</span>
        {you && <span className="who-tag who-tag--you">You</span>}
        <span className="who-tag">{roleOf(person)}</span>
        {atControls && <span className="who-tag who-tag--you">At the controls</span>}
        {!you && (
          <button className="rack-tool-btn who-off" onClick={() => void disconnect()} onBlur={() => setAsked(false)}
                  title="Ends this connection. To keep someone out, disable their account or turn guests off">
            {asked ? 'Sure?' : 'Disconnect'}
          </button>
        )}
      </div>
      <div className="who-sub">{person.device} · {person.local ? 'this computer' : 'another device'} · since {since(person.since)}</div>
      <div className="who-sub">
        {playing.length === 0 ? 'Not listening to this radio' : `Listening to ${playing.map(d => `${formatHz(d.frequencyHz)} ${d.mode}`).join(', ')}`}
      </div>
      {owner && !you && !atControls && (
        <select className="st-input who-give" value="" aria-label={`Give ${person.name} the controls`}
                onChange={e => void controls.give(person.connectionId, +e.target.value || null)}>
          <option value="" disabled>Give the controls…</option>
          <option value="15">For 15 minutes</option>
          <option value="60">For an hour</option>
          <option value="0">Until they let go</option>
        </select>
      )}
      {error && <div className="who-sub" role="alert">{error}</div>}
    </div>
  )
}

export default function PresencePanel() {
  const people = usePresence(s => s.people)
  const refresh = usePresence(s => s.refresh)
  const up = useReceiverStore(s => s.hubUp)
  useEffect(() => { if (up) void refresh().catch(() => { /* the next change pushes the list */ }) }, [up, refresh])
  const mine = getConnection().connectionId

  return (
    <RackModule moduleId="PresencePanel" title="Who's here" titleStyle="brushedaluminum"
                meta={<span className="who-meta">{people.length} connected</span>}>
      {people.length === 0
        ? <div className="who-sub">{up ? 'Nobody to show.' : 'Not connected to the server.'}</div>
        : people.map(p => <Person key={p.connectionId} person={p} you={p.connectionId === mine} />)}
    </RackModule>
  )
}
