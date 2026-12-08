import { useEffect, useState } from 'react'
import RackModule from '../rack/RackModule'
import { useModuleSize } from '../../lib/moduleSize'
import { bandAt, BANDS } from '../../lib/bands'
import { useReceiverStore } from '../../store/receiverStore'
import {
  useTuneHistory, sourceKey, restoreEntry, undo, redo, clearHistory, type HistoryEntry,
} from '../../store/tuneHistory'
import { tuneTo } from '../../lib/radio'

const ago = (t: number, now: number) => {
  const s = Math.max(0, Math.round((now - t) / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`
}

/** Where you have been. Entries are only added once a tuning has settled, so this reads as a trail, not a log of every step. */
export default function TuneHistory() {
  const status = useReceiverStore(s => s.connectionStatus)
  useReceiverStore(s => s.kiwiHost)            // re-read the receiver key when the receiver changes
  const src = status === 'Receiving' ? sourceKey() : null
  const h = useTuneHistory(s => (src ? s.sources[src] : undefined))
  const bands = useTuneHistory(s => s.bands)
  const { size } = useModuleSize('TuneHistory')
  const cond = size === 'condensed'

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(i) }, [])

  const entries = h?.entries ?? []
  const cursor = h?.cursor ?? -1
  const shown: [HistoryEntry, number][] = entries.map((e, i) => [e, i] as [HistoryEntry, number]).reverse().slice(0, cond ? 3 : 30)
  const stacked = BANDS.filter(b => bands[b.name] && b.kind !== 'time')

  return (
    <RackModule moduleId="TuneHistory" title="History" condensed meta={<span>{entries.length ? `${entries.length}` : ''}</span>}>
      <div className="th-bar">
        <button className="rack-tool-btn" disabled={cursor <= 0 && !entries.length} onClick={undo} title="Back to the previous tuning (Ctrl+Z)">↶ Undo</button>
        <button className="rack-tool-btn" disabled={cursor >= entries.length - 1} onClick={redo} title="Forward again (Ctrl+Shift+Z or Ctrl+Y)">Redo ↷</button>
        {!cond && <button className="rack-tool-btn th-clear" disabled={!entries.length} onClick={clearHistory} title="Forget this receiver's history">Clear</button>}
      </div>

      {!src && <div className="th-empty">Connect to a receiver to start a trail.</div>}
      {src && entries.length === 0 && <div className="th-empty">Tunings appear here once they have stayed put for a few seconds.</div>}

      <div className="th-list">
        {shown.map(([e, i]) => (
          <button key={e.id} className={`th-row ${i === cursor ? 'current' : ''}`} onClick={() => restoreEntry(i)}
                  title={i === cursor ? 'Where you are now' : 'Go back to this tuning'}>
            <span className="th-freq">{(e.hz / 1e6).toFixed(4)}</span>
            <span className="th-mode">{e.mode}</span>
            <span className="th-band">{bandAt(e.hz / 1000)?.name ?? ''}</span>
            <span className="th-ago">{i === cursor ? 'now' : ago(e.t, now)}</span>
          </button>
        ))}
      </div>

      {!cond && stacked.length > 0 && (
        <>
          <div className="th-head">Last used in each band</div>
          <div className="th-bands">
            {stacked.map(b => {
              const s = bands[b.name]
              return (
                <button key={b.name} className="th-band-chip" disabled={!src}
                        title={`${(s.hz / 1e6).toFixed(4)} MHz ${s.mode}`}
                        onClick={() => void tuneTo({ hz: s.hz, mode: s.mode, lowHz: s.lo, highHz: s.hi })}>{b.name}</button>
              )
            })}
          </div>
        </>
      )}
    </RackModule>
  )
}
