import { useEffect } from 'react'
import { useKiwiDetails } from '../../backends/kiwi/kiwiDetails'
import { fs } from '../../lib/fs'
import { useReceiverStore } from '../../store/receiverStore'
import { KIWI_SPEC } from '../../lib/radioSpecs'
import RadioSpecs from './RadioSpecs'
import { fmtMins } from '../../lib/duration'

const mono = { fontFamily: 'var(--font-mono)' } as const

function Row({ k, v, warn }: { k: string; v?: string | number; warn?: boolean }) {
  if (v === undefined || v === '') return null
  return (
    <div style={{ display: 'flex', gap: 8, padding: '2px 0', alignItems: 'baseline' }}>
      <span style={{ ...mono, fontSize: fs(8), letterSpacing: 1.5, textTransform: 'uppercase', color: 'var(--text-dim)', flex: '0 0 78px' }}>{k}</span>
      <span style={{ ...mono, fontSize: fs(10), color: warn ? 'var(--warn)' : 'var(--text-secondary)', minWidth: 0, overflowWrap: 'anywhere' }}>{v}</span>
    </div>
  )
}

/** Self-reported details of the connected Kiwi: station, antenna, firmware, channel usage. */
export default function KiwiDetailsPanel() {
  const d = useKiwiDetails(s => s.details)
  const st = useKiwiDetails(s => s.status)
  const refresh = useKiwiDetails(s => s.refresh)
  const zoom = useReceiverStore(s => s.kiwiZoom)
  const spanHz = useReceiverStore(s => s.state.hardware.sampleRateHz)

  const owrx = d.zoomMax === 0          // OpenWebRX: no Kiwi-style /status page or fixed spec
  useEffect(() => {
    if (owrx) return
    void refresh()
    const id = setInterval(() => void refresh(), 20_000)
    return () => clearInterval(id)
  }, [refresh, owrx])

  const place = [d.location, d.grid, d.aslM ? `${d.aslM} m asl` : undefined].filter(Boolean).join(' · ')
  const users = st?.users !== undefined ? `${st.users}${st.usersMax !== undefined ? ` / ${st.usersMax}` : ''} listening` : undefined
  const full = st?.users !== undefined && st.usersMax !== undefined && st.users >= st.usersMax
  const chans = d.rxChans !== undefined
    ? `${d.rxChans}${d.noPwdChans !== undefined && d.noPwdChans < d.rxChans ? ` (${d.noPwdChans} without password)` : ''}${d.myChan !== undefined ? ` · you: ch ${d.myChan}` : ''}`
    : undefined
  const firmware = [d.device, d.version ?? st?.swVersion].filter(Boolean).join(' · ')
  const snr = st?.snr ? `${st.snr.replace(',', ' / ')} dB` : undefined
  const gps = d.gps && st?.gpsGood !== undefined ? `${d.gps} · ${st.gpsGood > 0 ? 'GPS clock locked' : 'GPS clock not locked'}` : d.gps

  return (
    <div style={{ marginTop: 8, borderTop: '1px solid var(--border)', paddingTop: 6 }}>
      <div
           style={{ ...mono, fontSize: fs(8), letterSpacing: 2, textTransform: 'uppercase', color: 'var(--text-dim)', userSelect: 'none', display: 'flex', justifyContent: 'space-between' }}>
        <span>Receiver details</span>
      </div>
      {(
        <div style={{ marginTop: 4 }}>
          <Row k="Name" v={d.name} />
          <Row k="Where" v={place} />
          <Row k="Antenna" v={d.antenna} />
          <Row k="Load" v={users} warn={full} />
          <Row k="SNR" v={snr} />
          <Row k="Channels" v={chans} />
          <Row k="Hardware" v={firmware} />
          <Row k="GPS" v={gps} />
          <Row k="Daily limit" v={d.ipLimitMins ? `${fmtMins(d.ipLimitMins)} per day, per IP address` : undefined} />
          <Row k="Idle limit" v={d.inactivityMins ? `${fmtMins(d.inactivityMins)} without activity, then disconnected` : undefined} />
          <Row k="Owner" v={d.owner} />
          <Row k="Contact" v={d.adminEmail} />
          {!Object.keys(d).length && !st && (
            <div style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)' }}>Waiting for the receiver…</div>
          )}
        </div>
      )}
      {owrx
        ? <div style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', marginTop: 6 }}>An OpenWebRX receiver shows one slice of spectrum at a time ({spanHz >= 1e6 ? `${(spanHz / 1e6).toFixed(2)} MHz` : `${(spanHz / 1e3).toFixed(0)} kHz`} wide here) and demodulates it itself. Zoom crops what it sends.</div>
        : <RadioSpecs spec={KIWI_SPEC} live={{ Zoom: `${zoom} of 14 · showing ${spanHz >= 1e6 ? `${(spanHz / 1e6).toFixed(2)} MHz` : `${(spanHz / 1e3).toFixed(0)} kHz`}` }} />}
    </div>
  )
}
