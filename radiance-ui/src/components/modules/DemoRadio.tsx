import RackModule from '../rack/RackModule'
import { useReceiverStore, selectTuned } from '../../store/receiverStore'
import { STATIONS, type Station } from '../../backends/demo/stations'
import { tuneTo } from '../../lib/radio'
import { PASSBANDS } from '../../lib/bands'
import VfdScreen from '../rack/VfdScreen'

/** The Radio module in demo mode: says what this is, and takes you to something worth hearing. */
export default function DemoRadio() {
  const hz = useReceiverStore(s => selectTuned(s)?.frequencyHz)
  const setView = useReceiverStore(s => s.web.setView)
  const places = STATIONS.filter(s => s.hint)
  const pick = async (s: Station) => {
    await tuneTo({ hz: s.dialHz, mode: s.mode, lowHz: PASSBANDS[s.mode][0], highHz: PASSBANDS[s.mode][1] })
    setView(s.zoom ?? 8, s.dialHz + 1500)
  }
  return (
    <RackModule moduleId="RadioPicker" title="Radio">
      <VfdScreen header="DEMO">
        <div className="vfd-text">SIMULATED RADIO</div>
        <div className="vfd-text-dim">Every signal here is made up in your browser. Press Listen on the Tuner, then pick one.</div>
      </VfdScreen>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
        {places.map(s => (
          <button key={s.name} className={`rack-tool-btn ${hz === s.dialHz ? 'active' : ''}`} style={{ textAlign: 'left', padding: '6px 10px' }}
                  onClick={() => void pick(s)}>
            {s.name} · {(s.dialHz / 1e6).toFixed(3)} MHz<br /><span style={{ color: 'var(--text-dim)' }}>{s.hint}</span>
          </button>
        ))}
      </div>
    </RackModule>
  )
}
