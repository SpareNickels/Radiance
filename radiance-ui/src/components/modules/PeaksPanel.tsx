import { useEffect, useState } from 'react'
import { useReceiverStore, selectTuned } from '../../store/receiverStore'
import { useModuleSetting } from '../../store/settingsStore'
import RackModule, { type ModuleOption } from '../rack/RackModule'
import { suggestMode, describeWidth } from '../../lib/peaks'
import { usePeakStore, retainPeaks, setPeakThreshold } from '../../lib/peakService'
import { useSpectrumLabels } from '../../lib/spectrumLabels'
import { tuneTo } from '../../lib/radio'
import { hint, label8 } from './modeStyles'
import { fs } from '../../lib/fs'
import { useEibi, near, onAir } from '../../lib/eibi'

const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)' }

const OPTIONS: ModuleOption[] = [
  { key: 'threshold', label: 'Show signals above the noise by', type: 'choice', default: '8',
    choices: [['5', '5 dB (more)'], ['8', '8 dB'], ['12', '12 dB'], ['18', '18 dB (strong only)']] },
  { key: 'ticks', label: 'Mark peaks on the waterfall', type: 'toggle', default: false },
]

const LIST_HEIGHT = 232

const freqText = (hz: number) => hz >= 30e6 ? `${(hz / 1e6).toFixed(3)} MHz` : `${(hz / 1e3).toFixed(1)} kHz`

const rowKey = (p: { hz: number; widthHz: number }) => Math.round(p.hz / Math.max(50, p.widthHz / 2))

/** Signals standing out of the noise in the view right now. Click one to tune to it. */
export default function PeaksPanel() {
  const live = useReceiverStore(s => s.connectionStatus === 'Receiving')
  const tunedHz = useReceiverStore(s => selectTuned(s)?.frequencyHz)
  const [threshold] = useModuleSetting('PeaksPanel', 'threshold', '8')
  const [ticks] = useModuleSetting('PeaksPanel', 'ticks', false)
  const peaks = usePeakStore(s => s.peaks)
  const [now, setNow] = useState(() => new Date())
  const eibi = useEibi(s => s.data)
  const loadEibi = useEibi(s => s.load)
  useEffect(() => { void loadEibi() }, [loadEibi])
  const setLabels = useSpectrumLabels(s => s.setLabels)

  useEffect(() => setPeakThreshold(Number(threshold) || 8), [threshold])
  // The finder listens to the rows only while something wants peaks.
  useEffect(() => retainPeaks(), [])
  useEffect(() => { const id = setInterval(() => setNow(n => Date.now() - n.getTime() > 30_000 ? new Date() : n), 5000); return () => clearInterval(id) }, [])

  useEffect(() => {
    setLabels('peaks', ticks && live ? peaks.slice(0, 40).map(p => ({ hz: p.hz, label: '', fresh: true, tick: true })) : [])
  }, [ticks, live, peaks, setLabels])
  useEffect(() => () => setLabels('peaks', []), [setLabels])

  const shown = live ? [...peaks].sort((a, b) => a.hz - b.hz) : []        // by frequency: the strongest-first order reshuffles with every fade
  // Who is scheduled on a peak's frequency right now (the shortwave schedule says so; it can be wrong).
  const who = (hz: number): string | undefined => {
    if (!eibi) return undefined
    const c = near(eibi.entries, hz / 1000, 1.5).filter(e => onAir(e, now) && e.flags !== 'alt' && e.flags !== 'harm' && e.flags !== 'imod')
    if (c.length === 0) return undefined
    c.sort((a, b) => Math.abs(a.khz * 1000 - hz) - Math.abs(b.khz * 1000 - hz))
    return `${c[0].station}${c.length > 1 ? ` +${c.length - 1}` : ''}`
  }
  return (
    <RackModule moduleId="PeaksPanel" title="Peaks" options={OPTIONS} meta={<div className={`faceplate-led ${shown.length ? '' : 'off'}`} />}>
      <div style={{ ...label8, display: 'flex', justifyContent: 'space-between' }}>
        <span>Signals in view</span><span>{shown.length ? `${shown.length}` : ''}</span>
      </div>
      {/* Fixed height: the list changes constantly and must not push the modules below it around. */}
      <div style={{ height: LIST_HEIGHT, overflowY: 'auto', overflowX: 'hidden', scrollbarGutter: 'stable' }}>
      {!live && <div style={hint}>Connect to a receiver to see what is on the band.</div>}
      {live && shown.length === 0 && <div style={hint}>Looking for signals standing out of the noise. Zoom in on a band to see more of them.</div>}
      {shown.map((p, i) => {
        // Two signals close together can round to the same key; number them apart.
        const same = shown.slice(0, i).filter(q => rowKey(q) === rowKey(p)).length
        const on = tunedHz !== undefined && Math.abs(tunedHz - p.hz) < Math.max(300, p.widthHz)
        return (
          <button key={`${rowKey(p)}.${same}`}
                  onClick={() => void tuneTo({ hz: Math.round(p.hz / 100) * 100, mode: suggestMode(p.hz, p.widthHz) })}
                  title={`Tune to ${freqText(p.hz)} · ${p.snrDb.toFixed(0)} dB above the noise · ${describeWidth(p.widthHz)} · there for ${Math.round(p.seconds)} s`}
                  style={{
                    ...mono, display: 'grid', gridTemplateColumns: '84px 1fr 52px', gap: 8, alignItems: 'center', width: '100%',
                    padding: '4px 6px', marginTop: 2, textAlign: 'left', cursor: 'pointer', fontSize: fs(10),
                    background: on ? 'linear-gradient(180deg, #1a2e38 0%, #0e1e28 100%)' : '#0a0d0f',
                    border: `1px solid ${on ? 'var(--accent-dim)' : 'var(--border)'}`, color: on ? 'var(--accent)' : 'var(--text-primary)',
                  }}>
            <span>{freqText(p.hz)}</span>
            <span style={{ height: 6, background: '#06090b', border: '1px solid var(--border)' }}>
              <span style={{ display: 'block', height: '100%', width: `${Math.min(100, p.snrDb / 50 * 100)}%`, background: on ? 'var(--accent)' : 'var(--accent-dim)' }} />
            </span>
            <span style={{ fontSize: fs(8), color: 'var(--text-dim)', textAlign: 'right' }}>
              {p.widthHz >= 1000 ? `${(p.widthHz / 1000).toFixed(1)}k` : `${Math.round(p.widthHz)}`} Hz
            </span>
            {(() => { const w = who(p.hz); return w ? <span style={{ gridColumn: '1 / 4', fontSize: fs(9), color: 'var(--text-secondary)' }}>{w}</span> : null })()}
          </button>
        )
      })}
      </div>
    </RackModule>
  )
}
