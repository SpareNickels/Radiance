import { useState, useEffect, useRef } from 'react'
import {
  useReceiverStore,
  selectStatus,
  selectDevices,
  selectHardware,
  selectDemods,
  selectActiveDemod,
  selectMetrics,
} from '../../store/receiverStore'
import { type DemodMode, type AntennaPort, type ConnectionStatus, formatHz } from '../../types/radio'
import RackModule from '../rack/RackModule'
import { fs } from '../../lib/fs'

interface LogEntry { ts: string; text: string; color: string }

const DEMOD_MODES: DemodMode[]     = ['AM', 'FM', 'NFM', 'WFM', 'USB', 'LSB', 'CW', 'DSBSC']
const ANTENNA_PORTS: AntennaPort[] = ['Antenna_A', 'Antenna_B', 'Hi_Z']

const inputStyle: React.CSSProperties = {
  background: '#0a0d0f', border: '1px solid var(--border)', borderRadius: 2,
  color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontSize: fs(10),
  padding: '2px 4px', outline: 'none', flex: 1,
}
const btnStyle: React.CSSProperties = {
  background: 'linear-gradient(180deg, #1a2830 0%, #0e1820 100%)',
  borderTop: '1px solid #2a3a47', borderLeft: '1px solid #2a3a47',
  borderRight: '1px solid #0a1418', borderBottom: '1px solid #0a1418',
  borderRadius: 3, cursor: 'pointer',
  fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 1,
  padding: '3px 8px', color: 'var(--text-secondary)',
}
const sectionLabel: React.CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: fs(8), letterSpacing: 2,
  textTransform: 'uppercase', color: 'var(--text-dim)',
  marginBottom: 4, marginTop: 6,
}

export default function RadioControl() {
  const status          = useReceiverStore(selectStatus)
  const devices         = useReceiverStore(selectDevices)
  const hardware        = useReceiverStore(selectHardware)
  const demods          = useReceiverStore(selectDemods)
  const activeDemod     = useReceiverStore(selectActiveDemod)

  // Metrics for the currently active demod — null if none selected
  const activeDemodId   = activeDemod?.id ?? ''
  const metrics         = useReceiverStore(selectMetrics(activeDemodId))

  const start             = useReceiverStore(s => s.start)
  const refreshDevices    = useReceiverStore(s => s.refreshDevices)
  const connectDevice     = useReceiverStore(s => s.connectDevice)
  const disconnectDevice  = useReceiverStore(s => s.disconnectDevice)
  const disconnectHub     = useReceiverStore(s => s.disconnectHub)
  const setHwCenter       = useReceiverStore(s => s.setHwCenter)
  const setSampleRate     = useReceiverStore(s => s.setSampleRate)
  const setGain           = useReceiverStore(s => s.setGain)
  const setAntenna        = useReceiverStore(s => s.setAntenna)
  const createDemod       = useReceiverStore(s => s.createDemod)
  const updateDemod       = useReceiverStore(s => s.updateDemod)
  const destroyDemod      = useReceiverStore(s => s.destroyDemod)
  const destroyAllDemods  = useReceiverStore(s => s.destroyAllDemods)
  const setSquelch        = useReceiverStore(s => s.setSquelch)
  const setActiveDemod    = useReceiverStore(s => s.setActiveDemod)

  const [busy,        setBusy]        = useState(false)

  // Hardware inputs
  const [hwFreqMhz,   setHwFreqMhz]   = useState('92.3')
  const [sampleRateMhz, setSampleRateMhz] = useState('2.0')
  const [gainDb,      setGainDbLocal] = useState(40)
  const [agc,         setAgc]         = useState(true)
  const [antenna,     setAntennaL]    = useState<AntennaPort>('Antenna_A')

  // Demod inputs — pre-filled from active demod when one is selected
  const [demodFreqMhz, setDemodFreqMhz] = useState('92.3')
  const [demodMode,    setDemodMode]    = useState<DemodMode>('WFM')
  const [filterLo,     setFilterLo]     = useState(-100_000)
  const [filterHi,     setFilterHi]     = useState(100_000)
  const [squelchDb,    setSquelchDb]    = useState(-90)
  const [squelchOn,    setSquelchOn]    = useState(false)

  const [log, setLog] = useState<LogEntry[]>([])
  const logEndRef = useRef<HTMLDivElement>(null)

  // Sync demod inputs when active demod changes
  useEffect(() => {
    if (!activeDemod) return
    setDemodFreqMhz((activeDemod.frequencyHz / 1e6).toFixed(4))
    setDemodMode(activeDemod.mode)
    setFilterLo(activeDemod.filterLowHz)
    setFilterHi(activeDemod.filterHighHz)
    setSquelchDb(activeDemod.squelchDb)
    setSquelchOn(activeDemod.squelchEnabled)
  }, [activeDemod])

  // Sync hardware inputs when hardware state changes
  useEffect(() => {
    setHwFreqMhz((hardware.hwCenterHz / 1e6).toFixed(4))
    setSampleRateMhz((hardware.sampleRateHz / 1e6).toFixed(2))
    setAgc(hardware.agcEnabled)
    setGainDbLocal(hardware.gainDb)
  }, [hardware.hwCenterHz, hardware.sampleRateHz, hardware.agcEnabled, hardware.gainDb])

  useEffect(() => {
    // Scroll only the log box. scrollIntoView would also scroll the page itself,
    // which on mobile (one scrolling column) yanks the user to the bottom.
    const box = logEndRef.current?.parentElement
    if (box) box.scrollTop = box.scrollHeight
  }, [log])

  function addLog(text: string, color = 'var(--text-secondary)') {
    const ts = new Date().toLocaleTimeString('en', { hour12: false, fractionalSecondDigits: 2 })
    setLog(l => [...l.slice(-299), { ts, text, color }])
  }

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(true)
    addLog(`→ ${label}`, 'var(--text-dim)')
    try {
      await fn()
      addLog(`✓ ${label}`, 'var(--accent)')
    } catch (e: unknown) {
      addLog(`✗ ${label}: ${e instanceof Error ? e.message : String(e)}`, '#f66')
    } finally {
      setBusy(false)
    }
  }

  const ledClass: Partial<Record<ConnectionStatus, string>> = {
    Receiving: '', Connected: 'warn', Reconnecting: 'warn', Error: 'danger',
  }
  const statusColor: Partial<Record<ConnectionStatus, string>> = {
    Receiving: 'var(--accent)', Connected: 'var(--warn)',
    Reconnecting: 'var(--warn)', Error: '#f66',
  }

  return (
    <RackModule
      moduleId="RadioControl"
      title="Radio Control"
      titleStyle="brushedaluminum"
      meta={<div className={`faceplate-led ${ledClass[status] ?? 'off'}`} title={status} />}
    >

      {/* ── Hub ─────────────────────────────────────────────────────────── */}
      <div style={sectionLabel}>Hub</div>
      <div className="ctrl-row">
        <span className="ctrl-label">Status</span>
        <span className="ctrl-value" style={{ color: statusColor[status] ?? 'var(--text-dim)' }}>{status}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3, marginBottom: 10 }}>
        <button style={btnStyle} disabled={busy} onClick={() => run('Hub connect', start)}>
          Connect Hub
        </button>
        <button style={btnStyle} disabled={busy} onClick={() => run('Disconnect Hub', disconnectHub)}>
          Disconnect Hub
        </button>
      </div>

      {/* ── Devices ─────────────────────────────────────────────────────── */}
      <div style={sectionLabel}>Devices</div>
      {devices.length === 0 ? (
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(10), color: 'var(--text-dim)', marginBottom: 4 }}>
          No devices found
        </div>
      ) : devices.map(d => (
        <div key={d.serial} style={{
          display: 'flex', alignItems: 'center', gap: 6,
          marginBottom: 3, padding: '4px 6px', borderRadius: 2,
          background: '#0a0d0f',
          border: `1px solid ${d.inUse ? 'var(--accent-dim)' : 'var(--border)'}`,
        }}>
          <div className={`faceplate-led ${d.inUse ? '' : 'off'}`} style={{ flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(10), color: d.inUse ? 'var(--accent)' : 'var(--text-primary)' }}>
              {d.hwVer}
            </div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {d.serial}
            </div>
          </div>
          {d.inUse ? (
            <button style={{ ...btnStyle, color: 'var(--warn)' }} disabled={busy}
                    onClick={() => run('Disconnect device', disconnectDevice)}>
              Stop
            </button>
          ) : (
            <button style={btnStyle} disabled={busy}
                    onClick={() => run(`Connect ${d.serial}`, () => connectDevice(d.serial))}>
              Connect
            </button>
          )}
        </div>
      ))}
      <button style={{ ...btnStyle, width: '100%', marginBottom: 10, padding: '5px 0', textAlign: 'center' }}
              disabled={busy} onClick={() => run('Scan devices', refreshDevices)}>
        ⟳ Scan for Devices
      </button>

      {/* ── Hardware ────────────────────────────────────────────────────── */}
      {/* These commands move the hardware LO — use only when you need to   */}
      {/* shift the entire captured span. For listening to a different       */}
      {/* station within the current span, use the Demod section below.     */}
      <div style={sectionLabel}>Hardware Span</div>

      <div className="ctrl-row" style={{ marginBottom: 4 }}>
        <span className="ctrl-label">LO (MHz)</span>
        <input style={inputStyle} type="number" step={0.001}
               value={hwFreqMhz} onChange={e => setHwFreqMhz(e.target.value)} />
        <button style={btnStyle} disabled={busy}
                onClick={() => run(`LO → ${hwFreqMhz} MHz`,
                  () => setHwCenter(parseFloat(hwFreqMhz) * 1e6))}>
          Set
        </button>
      </div>

      <div className="ctrl-row" style={{ marginBottom: 4 }}>
        <span className="ctrl-label">Rate (MHz)</span>
        <input style={inputStyle} type="number" step={0.5} min={0.2} max={10}
               value={sampleRateMhz} onChange={e => setSampleRateMhz(e.target.value)} />
        <button style={btnStyle} disabled={busy}
                onClick={() => run(`Rate → ${sampleRateMhz} MSPS`,
                  () => setSampleRate(parseFloat(sampleRateMhz) * 1e6))}>
          Set
        </button>
      </div>

      <div className="ctrl-row" style={{ marginBottom: 4 }}>
        <span className="ctrl-label">Antenna</span>
        <select style={inputStyle} value={antenna} onChange={e => setAntennaL(e.target.value as AntennaPort)}>
          {ANTENNA_PORTS.map(a => <option key={a} value={a}>{a.replace('_', ' ')}</option>)}
        </select>
        <button style={btnStyle} disabled={busy}
                onClick={() => run(`Antenna → ${antenna}`, () => setAntenna(antenna))}>
          Set
        </button>
      </div>

      <div className="ctrl-row" style={{ marginBottom: 10 }}>
        <span className="ctrl-label">AGC</span>
        <input type="checkbox" checked={agc} onChange={e => setAgc(e.target.checked)} style={{ margin: '0 4px' }} />
        <span className="ctrl-label">Gain</span>
        <input style={{ ...inputStyle, width: 44, flex: 'none' }} type="number"
               value={gainDb} disabled={agc} onChange={e => setGainDbLocal(parseInt(e.target.value))} />
        <button style={btnStyle} disabled={busy}
                onClick={() => run(`Gain ${agc ? 'AGC' : gainDb + 'dB'}`, () => setGain(gainDb, agc))}>
          Set
        </button>
      </div>

      {/* ── Demodulators ─────────────────────────────────────────────────── */}
      <div style={sectionLabel}>Demodulators</div>

      {/* Active demod list */}
      {demods.length === 0 ? (
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(10), color: 'var(--text-dim)', marginBottom: 4 }}>
          No demodulators active
        </div>
      ) : demods.map(d => (
        <div key={d.id} style={{
          display: 'flex', alignItems: 'center', gap: 6,
          marginBottom: 3, padding: '4px 6px', borderRadius: 2,
          background: '#0a0d0f',
          border: `1px solid ${d.id === activeDemodId ? 'var(--accent-dim)' : 'var(--border)'}`,
          cursor: 'pointer',
        }} onClick={() => setActiveDemod(d.id)}>
          <div className={`faceplate-led ${d.id === activeDemodId ? '' : 'off'}`} style={{ flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(10), color: d.id === activeDemodId ? 'var(--accent)' : 'var(--text-primary)' }}>
              {d.mode} — {formatHz(d.frequencyHz)}
            </div>
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)' }}>
              {d.id}
            </div>
          </div>
          <button style={{ ...btnStyle, color: 'var(--warn)', padding: '2px 6px' }} disabled={busy}
                  onClick={e => { e.stopPropagation(); run(`Destroy ${d.id}`, () => destroyDemod(d.id)) }}>
            ✕
          </button>
        </div>
      ))}

      {/* Create / update demod */}
      <div className="ctrl-row" style={{ marginBottom: 4 }}>
        <span className="ctrl-label">Freq (MHz)</span>
        <input style={inputStyle} type="number" step={0.001}
               value={demodFreqMhz} onChange={e => setDemodFreqMhz(e.target.value)} />
      </div>

      <div className="ctrl-row" style={{ marginBottom: 4 }}>
        <span className="ctrl-label">Mode</span>
        <select style={inputStyle} value={demodMode} onChange={e => setDemodMode(e.target.value as DemodMode)}>
          {DEMOD_MODES.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>

      <div className="ctrl-row" style={{ marginBottom: 4 }}>
        <span className="ctrl-label">Filter</span>
        <input style={{ ...inputStyle, width: 60, flex: 'none' }} type="number"
               value={filterLo} onChange={e => setFilterLo(parseInt(e.target.value))} />
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-dim)', padding: '0 2px' }}>↔</span>
        <input style={{ ...inputStyle, width: 60, flex: 'none' }} type="number"
               value={filterHi} onChange={e => setFilterHi(parseInt(e.target.value))} />
      </div>

      <div className="ctrl-row" style={{ marginBottom: 6 }}>
        <span className="ctrl-label">Squelch</span>
        <input type="checkbox" checked={squelchOn} onChange={e => setSquelchOn(e.target.checked)} style={{ margin: '0 4px' }} />
        <input style={{ ...inputStyle, width: 50, flex: 'none' }} type="number"
               value={squelchDb} disabled={!squelchOn} onChange={e => setSquelchDb(parseInt(e.target.value))} />
        {activeDemod && (
          <button style={btnStyle} disabled={busy}
                  onClick={() => run('Set squelch', () => setSquelch(activeDemod.id, squelchDb, squelchOn))}>
            Set
          </button>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 3, marginBottom: 10 }}>
        <button style={btnStyle} disabled={busy}
                onClick={() => run('Create demod',
                  () => createDemod(parseFloat(demodFreqMhz) * 1e6, demodMode, filterLo, filterHi).then(() => {}))}>
          Create
        </button>
        <button style={btnStyle} disabled={busy || !activeDemod}
                onClick={() => run('Update demod', () =>
                  updateDemod(activeDemod!.id, parseFloat(demodFreqMhz) * 1e6, demodMode, filterLo, filterHi))}>
          Update
        </button>
        <button style={{ ...btnStyle, color: 'var(--warn)' }} disabled={busy}
                onClick={() => run('Destroy all', destroyAllDemods)}>
          Clear All
        </button>
      </div>

      {/* ── Metrics ──────────────────────────────────────────────────────── */}
      <div style={sectionLabel}>
        Metrics {activeDemod ? `— ${activeDemod.mode} ${formatHz(activeDemod.frequencyHz)}` : '(no demod selected)'}
      </div>
      <div className="ctrl-row">
        <span className="ctrl-label">Signal</span>
        <span className="ctrl-value">{metrics?.signalDbm.toFixed(1) ?? '—'} dBm</span>
      </div>
      <div className="ctrl-row">
        <span className="ctrl-label">Noise</span>
        <span className="ctrl-value">{metrics?.noiseFloorDbm.toFixed(1) ?? '—'} dBm</span>
      </div>
      <div className="ctrl-row">
        <span className="ctrl-label">SNR</span>
        <span className="ctrl-value">{metrics?.snrDb.toFixed(1) ?? '—'} dB</span>
      </div>
      <div className="ctrl-row" style={{ marginBottom: 10 }}>
        <span className="ctrl-label">Squelch</span>
        <span className="ctrl-value" style={{ color: metrics?.squelched ? 'var(--warn)' : 'inherit' }}>
          {metrics ? (metrics.squelched ? 'CLOSED' : 'OPEN') : '—'}
        </span>
      </div>

      {/* ── Log ──────────────────────────────────────────────────────────── */}
      <div style={sectionLabel}>Log</div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 2 }}>
        <button style={btnStyle} onClick={() => setLog([])}>Clear</button>
      </div>
      <div style={{
        height: 160, overflowY: 'auto', borderRadius: 2, padding: '4px 6px',
        background: '#060809', border: '1px solid var(--border)',
        fontFamily: 'var(--font-mono)', fontSize: fs(9), lineHeight: 1.6,
        color: 'var(--text-secondary)',
      }}>
        {log.map((e, i) => (
          <div key={i} style={{ color: e.color }}>[{e.ts}] {e.text}</div>
        ))}
        <div ref={logEndRef} />
      </div>

    </RackModule>
  )
}