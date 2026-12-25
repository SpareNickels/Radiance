import { useReceiverStore } from '../../store/receiverStore'
import { isOwner, useAuth } from '../../lib/auth'
import { fs } from '../../lib/fs'
import type { DriverStatus } from '../../types/radio'

// The software each kind of radio needs, as the server describes it. Nothing here knows about any particular radio.

const text: React.CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: fs(9), lineHeight: 1.5, color: 'var(--text-secondary)' }

function Steps({ driver }: { driver: DriverStatus }) {
  return (
    <>
      <ol style={{ margin: '4px 0', paddingLeft: 18, listStyle: 'decimal' }}>
        {driver.setup.map(step => <li key={step}>{step}</li>)}
      </ol>
      <a href={driver.link} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>Get the {driver.name} software</a>
    </>
  )
}

/** A radio whose software is installed but not working. Shown whichever side of the Radio module is open. */
export function DriverProblems() {
  const drivers = useReceiverStore(s => s.drivers)
  const refresh = useReceiverStore(s => s.refreshDevices)
  const owner   = useAuth(a => isOwner(a.me))   // only the owner can put it right
  if (!owner) return null
  return (
    <>
      {drivers.filter(d => d.state === 'Problem').map(d => (
        <div key={d.backend} role="alert" style={{ ...text, border: '1px solid var(--warn)', borderRadius: 3, padding: '6px 8px', marginBottom: 8 }}>
          <div style={{ color: 'var(--warn)' }}>{d.message}</div>
          <details style={{ marginTop: 4 }}><summary style={{ cursor: 'pointer' }}>Setup steps</summary><Steps driver={d} /></details>
          <button style={{ ...text, display: 'block', marginTop: 6, padding: '3px 8px', background: '#0a0d0f', border: '1px solid var(--border)', cursor: 'pointer' }} onClick={() => void refresh()}>⟳ Scan again</button>
        </div>
      ))}
    </>
  )
}

/** How to set up each kind of radio, for when none is found. */
export function DriverSetup() {
  const drivers = useReceiverStore(s => s.drivers)
  if (drivers.length === 0) return null
  return (
    <div style={{ ...text, marginTop: 10 }}>
      <div style={{ color: 'var(--text-dim)', letterSpacing: 2, fontSize: fs(8) }}>SETTING UP A RADIO</div>
      {drivers.map(d => (
        <details key={d.backend} style={{ marginTop: 4 }}>
          <summary style={{ cursor: 'pointer' }}>
            {d.name} <span style={{ color: 'var(--text-dim)' }}>· {d.state === 'Ready' ? 'software found' : d.state === 'Missing' ? 'software not installed' : 'not working'}</span>
          </summary>
          <Steps driver={d} />
        </details>
      ))}
    </div>
  )
}
