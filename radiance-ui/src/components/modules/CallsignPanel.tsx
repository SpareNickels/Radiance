import { useEffect, useMemo, useState } from 'react'
import RackModule from '../rack/RackModule'
import { fs } from '../../lib/fs'
import { useModuleSize } from '../../lib/moduleSize'
import { useModuleSetting, useReadoutStyle } from '../../store/settingsStore'
import Readout, { READOUT_OPTION } from '../ui/Readout'
import { useSettings } from '../../store/settingsStore'
import { useCallsign, showCallsign } from '../../store/callsignStore'
import {
  distanceBearing, isUsCall, loadPrefixTable, lookupCall, lookupUs, looksLikeCallsign, normalizeCall,
  onPrefixTableReady, prefixTableReady, type UsLicense,
} from '../../lib/callsign'
import { DEMO } from '../../lib/demo'
import { gridToLatLon, useRadioLocation } from '../../lib/location'

const mono = { fontFamily: 'var(--font-mono)' } as const
const CONTINENT: Record<string, string> = { NA: 'North America', SA: 'South America', EU: 'Europe', AF: 'Africa', AS: 'Asia', OC: 'Oceania', AN: 'Antarctica' }
const usCache = new Map<string, UsLicense | null>()

function Row({ k, v, warn }: { k: string; v?: string | number; warn?: boolean }) {
  if (v === undefined || v === '') return null
  return (
    <div style={{ display: 'flex', gap: 8, padding: '2px 0', alignItems: 'baseline' }}>
      <span style={{ ...mono, fontSize: fs(8), letterSpacing: 1.5, textTransform: 'uppercase', color: 'var(--text-dim)', flex: '0 0 62px' }}>{k}</span>
      <span style={{ ...mono, fontSize: fs(10), color: warn ? 'var(--warn)' : 'var(--text-secondary)', minWidth: 0, overflowWrap: 'anywhere' }}>{v}</span>
    </div>
  )
}

const Ext = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" style={{ ...mono, fontSize: fs(9), color: 'var(--accent-dim)' }}>{children}</a>
)

/** Look up a callsign: where it is from, and for US stations who holds the license. */
export default function CallsignPanel() {
  const { size } = useModuleSize('CallsignPanel')
  const cond = size === 'condensed'
  const current = useCallsign(s => s.current)
  const history = (useSettings(s => s.modules.CallsignPanel?.history) as string[] | undefined) ?? []
  const [useUs] = useModuleSetting('CallsignPanel', 'usLookup', true)
  const look = useReadoutStyle('CallsignPanel')
  const [text, setText] = useState('')
  const [, bump] = useState(0)
  const loc = useRadioLocation()
  const [us, setUs] = useState<UsLicense | null | undefined>(undefined)   // undefined = loading / not asked

  useEffect(() => { void loadPrefixTable(); return onPrefixTableReady(() => bump(n => n + 1)) }, [])

  const info = useMemo(() => current ? lookupCall(current) : null, [current, prefixTableReady()])   // eslint-disable-line react-hooks/exhaustive-deps
  const wantsUs = !DEMO && !!current && useUs && isUsCall(info)   // the demo asks nobody online

  useEffect(() => {
    if (!current || !wantsUs) { setUs(undefined); return }
    if (usCache.has(current)) { setUs(usCache.get(current)); return }
    setUs(undefined)
    let live = true
    void lookupUs(current).then(r => { usCache.set(current, r); if (live) setUs(r) })
    return () => { live = false }
  }, [current, wantsUs])

  function submit() {
    const c = normalizeCall(text)
    if (c) { showCallsign(c); setText('') }
  }

  // A license record gives a precise grid; otherwise we can only aim at the middle of the country.
  const exactPos = us?.status === 'VALID' ? gridToLatLon(us.grid) : null
  const target = exactPos ?? (info ? { lat: info.lat, lon: info.lon } : null)
  const dist = target && loc ? distanceBearing(loc.lat, loc.lon, target.lat, target.lon) : null
  const expired = us?.expiryDate ? new Date(us.expiryDate) < new Date() : false

  return (
    <RackModule moduleId="CallsignPanel" title="Callsign" condensed
      options={[{ key: 'usLookup', label: 'US license lookup', type: 'toggle', default: true }, READOUT_OPTION]}
      meta={current ? <span>{current}</span> : undefined}>
      <div style={{ display: 'flex', gap: 4 }}>
        <input className="ctrl-input" value={text} placeholder="Callsign, e.g. W1AW" maxLength={14} spellCheck={false}
               style={{ flex: 1, textTransform: 'uppercase' }}
               onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && submit()} />
        <button className="rack-tool-btn" disabled={!text.trim()} onClick={submit}>Look up</button>
      </div>
      {!cond && history.length > 0 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 5 }}>
          {history.map(c => (
            <button key={c} className={`rack-tool-btn ${c === current ? 'active' : ''}`} style={{ padding: '1px 6px' }} onClick={() => showCallsign(c)}>{c}</button>
          ))}
        </div>
      )}

      {!current && (
        <div style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', marginTop: 8, lineHeight: 1.5 }}>
          Type a callsign, or click one in the decoder output.
        </div>
      )}

      {current && (
        <div style={{ marginTop: 8, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            <Readout look={look} px={22} text={current} />
            {info && <span style={{ ...mono, fontSize: fs(11), color: 'var(--text-primary)' }}>{info.country}</span>}
          </div>
          {!info && (
            <div style={{ ...mono, fontSize: fs(9), color: 'var(--warn)', marginTop: 4 }}>
              {prefixTableReady() ? (looksLikeCallsign(current) ? 'No country found for this prefix.' : 'That does not look like a callsign.') : 'Loading the prefix table…'}
            </div>
          )}
          {info && !cond && (
            <div style={{ marginTop: 4 }}>
              {info.dxcc > 0 && <Row k="Where" v={`${CONTINENT[info.continent] ?? info.continent} · DXCC ${info.dxcc}`} />}
              {info.dxcc > 0 && <Row k="Zones" v={`CQ ${info.cqZone} · ITU ${info.ituZone}`} />}
              {dist && <Row k="From you" v={`${exactPos ? '' : '≈ '}${Math.round(dist.km).toLocaleString()} km at ${Math.round(dist.bearing)}° from the receiver (${loc!.grid})${exactPos ? '' : ', to the middle of the country'}`} />}
              {!dist && <Row k="From you" v="Receiver location unknown" />}
            </div>
          )}
          {wantsUs && !cond && (
            <div style={{ marginTop: 6, paddingTop: 5, borderTop: '1px solid var(--border)' }}>
              {us === undefined && <div style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)' }}>Asking callook.info…</div>}
              {us === null && <div style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)' }}>US license data is unavailable right now.</div>}
              {us && us.status !== 'VALID' && <div style={{ ...mono, fontSize: fs(9), color: 'var(--warn)' }}>{us.status === 'INVALID' ? 'No US license found for this callsign.' : 'The license database is updating; try again shortly.'}</div>}
              {us && us.status === 'VALID' && (
                <>
                  <Row k="Name" v={us.name} />
                  <Row k="Class" v={[us.type === 'CLUB' ? 'Club' : undefined, us.operClass].filter(Boolean).join(' · ')} />
                  <Row k="QTH" v={us.cityState} />
                  <Row k="Grid" v={us.grid} />
                  <Row k="Expires" v={us.expiryDate ? `${us.expiryDate}${expired ? ' (expired)' : ''}` : undefined} warn={expired} />
                  <Row k="Trustee" v={[us.trusteeCall, us.trusteeName].filter(Boolean).join(' · ')} />
                </>
              )}
            </div>
          )}
          {!cond && !DEMO && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
              <Ext href={`https://www.qrz.com/db/${encodeURIComponent(current.split('/')[0])}`}>QRZ</Ext>
              <Ext href={`https://www.hamqth.com/${encodeURIComponent(current.split('/')[0])}`}>HamQTH</Ext>
              {us?.ulsUrl && <Ext href={us.ulsUrl}>FCC</Ext>}
            </div>
          )}
          {!cond && wantsUs && (
            <div style={{ ...mono, fontSize: fs(8), color: 'var(--text-dim)', marginTop: 6 }}>
              US lookups send the callsign to callook.info (turn off in ⚙). Country data is built in.
            </div>
          )}
        </div>
      )}
    </RackModule>
  )
}
