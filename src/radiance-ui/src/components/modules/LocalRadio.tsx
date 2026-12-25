import { useState } from 'react'
import { useReceiverStore, selectDevices, selectStatus, selectOnWeb } from '../../store/receiverStore'
import VfdScreen from '../rack/VfdScreen'
import { fs } from '../../lib/fs'
import { localSpec } from '../../lib/radioSpecs'
import RadioSpecs from './RadioSpecs'
import { isOwner, useAuth } from '../../lib/auth'
import ControlsLine from '../rack/ControlsLine'
import { DriverSetup } from '../rack/DriverHelp'
import ServerSettingsButton from '../rack/ServerSettingsButton'

const mono = { fontFamily: 'var(--font-mono)' } as const
const btn: React.CSSProperties = {
  ...mono, fontSize: fs(9), letterSpacing: 1.5, textTransform: 'uppercase',
  padding: '4px 8px', background: '#0a0d0f', border: '1px solid var(--border)', color: 'var(--text-secondary)', cursor: 'pointer',
}

/** The radio attached to the machine running Radiance.Server: pick a device and connect to it. */
export default function LocalRadio() {
  const status   = useReceiverStore(selectStatus)
  const devices  = useReceiverStore(selectDevices)
  const spanHz   = useReceiverStore(s => s.state.hardware.sampleRateHz)
  const start    = useReceiverStore(s => s.start)
  const refresh  = useReceiverStore(s => s.refreshDevices)
  const connect  = useReceiverStore(s => s.connectDevice)
  const stop     = useReceiverStore(s => s.disconnectDevice)
  const hubUp    = useReceiverStore(s => s.hubUp)
  const onWeb    = useReceiverStore(selectOnWeb)
  const warning  = useReceiverStore(s => s.radio?.warning)
  const webHost  = useReceiverStore(s => s.webHost)
  const dropWeb  = useReceiverStore(s => s.disconnectWeb)
  // Which radio runs is the owner's call.
  const owner    = useAuth(a => isOwner(a.me))
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn() } finally { setBusy(false) } }

  // The shared status follows whichever radio is active, so it says nothing about the server while a web receiver
  // is in use or after one is dropped. The link to the server is tracked on its own.
  const serverUp = hubUp || status === 'Reconnecting'
  const active = onWeb ? undefined : devices.find(d => d.inUse)
  const spec = localSpec((active ?? devices[0])?.name)

  return (
    <>
      <VfdScreen palette="green" header={<span>{active ? active.label || active.name : 'LOCAL RADIO'}</span>}>
        <div className="vfd-row-active" style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>{onWeb ? 'WEB RECEIVER ACTIVE' : status === 'Receiving' ? 'RECEIVING' : serverUp ? (devices.length ? 'READY' : 'NO RADIO FOUND') : 'SERVER OFFLINE'}</span>
          <span>{!onWeb && status === 'Receiving' && spanHz ? `SPAN ${(spanHz / 1e6).toFixed(2)} MHz` : '—'}</span>
        </div>
      </VfdScreen>

      {onWeb && (
        <div style={{ ...mono, fontSize: fs(9), color: 'var(--text-secondary)', margin: '8px 0 2px', lineHeight: 1.5 }}>
          Still listening to <span style={{ color: 'var(--accent)' }}>{webHost}</span>. Connecting a local radio will disconnect it.
        </div>
      )}

      {!serverUp && (
        <div style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', margin: '8px 0 4px', lineHeight: 1.5 }}>
          The Radiance server is not reachable, so no local radio can be used. Web receivers still work.
          <div style={{ marginTop: 6 }}><button style={btn} disabled={busy} onClick={() => void run(start)}>Retry</button></div>
        </div>
      )}

      {serverUp && devices.length === 0 && (
        <div style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', margin: '8px 0 4px', lineHeight: 1.5 }}>
          The server is running but sees no SDR. Plug one in and scan.
          <div style={{ marginTop: 6 }}><button style={btn} disabled={busy} onClick={() => void run(refresh)}>⟳ Scan for devices</button></div>
          <DriverSetup />
        </div>
      )}

      {serverUp && devices.map(d => (
        <div key={d.id} style={{
          display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, padding: '4px 6px', background: '#0a0d0f',
          border: `1px solid ${d.inUse && !onWeb ? 'var(--accent-dim)' : 'var(--border)'}`,
        }}>
          <div className={`faceplate-led ${d.inUse && !onWeb ? '' : 'off'}`} style={{ flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ ...mono, fontSize: fs(10), color: d.inUse && !onWeb ? 'var(--accent)' : 'var(--text-primary)' }}>{d.label || d.name}</div>
            <div style={{ ...mono, fontSize: fs(8), color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.serial}</div>
          </div>
          {d.inUse && !onWeb
            ? <button style={{ ...btn, color: 'var(--warn)', opacity: owner ? 1 : 0.4 }} disabled={busy || !owner} onClick={() => void run(stop)}>■ Stop</button>
            : <button style={{ ...btn, opacity: owner ? 1 : 0.4 }} disabled={busy || !owner} onClick={() => void run(async () => { if (onWeb) dropWeb(); await connect(d.id) })}>▶ Connect</button>}
        </div>
      ))}
      {warning && !onWeb && <div className="radio-warning" role="status">{warning}</div>}
      {serverUp && status === 'Receiving' && !onWeb && <ControlsLine />}
      {serverUp && status === 'Receiving' && !onWeb && <ServerSettingsButton tab="radio" label="Radio setup" />}
      {serverUp && devices.length > 0 && (
        <div style={{ marginTop: 6 }}><button style={btn} disabled={busy} onClick={() => void run(refresh)}>⟳ Rescan</button></div>
      )}
      {serverUp && spec && (
        <RadioSpecs spec={spec} live={status === 'Receiving' && spanHz ? { 'Now': `span ${(spanHz / 1e6).toFixed(2)} MHz` } : undefined} />
      )}
    </>
  )
}
