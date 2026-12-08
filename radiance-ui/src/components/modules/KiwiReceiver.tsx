import { useEffect, useMemo, useState } from 'react'
import { useReceiverStore, selectStatus } from '../../store/receiverStore'
import {
  availability, fetchCatalog, fetchConfigFavorites, fetchHealth, fetchRelayEnabled, loadSavedFavorites, refKey, saveFavorites,
  searchCatalog, sortCatalog,
  type Catalog, type CatalogSort, type Health, type HealthReport, type ReceiverRef,
} from '../../lib/receiverCatalog'
import KiwiDetailsPanel from './KiwiDetailsPanel'
import RackModule from '../rack/RackModule'
import VfdScreen from '../rack/VfdScreen'
import { fs } from '../../lib/fs'
import { useModuleSize } from '../../lib/moduleSize'
import { useLocalAvailable, useSourceChoice, type SourceChoice } from '../../backends/capabilities'
import { useKiwiDetails } from '../../backends/kiwi/kiwiDetails'
import { fmtMins } from '../../lib/duration'
import LocalRadio from './LocalRadio'
import { useModuleSetting } from '../../store/settingsStore'

const LS_RECENT = 'radiance.kiwi.recent'
const MAX_ROWS = 60

type Tab = 'favorites' | 'catalog' | 'manual'

function loadRecent(): ReceiverRef[] {
  try { return JSON.parse(localStorage.getItem(LS_RECENT) ?? '[]') } catch { return [] }
}

const field: React.CSSProperties = {
  background: '#0a0d0f', border: '1px solid var(--border)', color: 'var(--text-primary)',
  fontFamily: 'var(--font-mono)', fontSize: fs(11), padding: '3px 6px', outline: 'none', minWidth: 0,
}
const btn: React.CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 1.5, textTransform: 'uppercase',
  padding: '4px 8px', background: '#0a0d0f', border: '1px solid var(--border)',
  color: 'var(--text-secondary)', cursor: 'pointer',
}
const tabBtn = (on: boolean): React.CSSProperties => ({
  flex: 1, textAlign: 'center', padding: '5px 0', borderRadius: 2, cursor: 'pointer', userSelect: 'none',
  fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 1,
  background: on ? 'linear-gradient(180deg, #1a2e38 0%, #0e1e28 100%)' : 'transparent',
  border: on ? '1px solid var(--border-bright)' : '1px solid transparent',
  color: on ? 'var(--accent)' : 'var(--text-dim)',
})
const sectionLabel: React.CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: fs(8), letterSpacing: 2, textTransform: 'uppercase',
  color: 'var(--text-dim)', margin: '8px 0 3px',
}

function fmtSpan(khz: number) {
  return khz >= 1000 ? `${(khz / 1000).toFixed(2)} MHz` : `${khz.toFixed(1)} kHz`
}

export default function KiwiReceiver() {
  const status      = useReceiverStore(selectStatus)
  const backend     = useReceiverStore(s => s.backend)
  const kiwiHost    = useReceiverStore(s => s.kiwiHost)
  const kiwiError   = useReceiverStore(s => s.kiwiError)
  const spanHz      = useReceiverStore(s => s.state.hardware.sampleRateHz)
  const connect     = useReceiverStore(s => s.kiwiConnect)
  const disconnect  = useReceiverStore(s => s.kiwiDisconnect)

  const httpsPage = typeof location !== 'undefined' && location.protocol === 'https:'

  const [tab, setTab]           = useState<Tab>('favorites')
  const [host, setHost]         = useState('')
  const [port, setPort]         = useState(8073)
  const [secure, setSecure]     = useState(httpsPage)
  const [password, setPassword] = useState('')
  const [recent, setRecent]     = useState<ReceiverRef[]>(loadRecent)
  const [saved, setSaved]       = useState<ReceiverRef[]>(loadSavedFavorites)
  const [configFavs, setConfigFavs] = useState<ReceiverRef[]>([])
  const [catalog, setCatalog]   = useState<Catalog | null | 'missing'>(null)
  const [health, setHealth]     = useState<HealthReport | null>(null)
  const [showAll, setShowAll]   = useState(false)
  const [sortBy, setSortBy]     = useState<CatalogSort>('best')
  const [query, setQuery]       = useState('')
  const [relayOk, setRelayOk] = useState(false)
  // ?relay=1 forces the relay for plain receivers (to test it from an http:// page).
  const forceRelay = typeof location !== 'undefined' && new URLSearchParams(location.search).has('relay')
  const [onlySecure, setOnlySecure] = useState(httpsPage)

  useEffect(() => { void fetchConfigFavorites().then(setConfigFavs) }, [])
  useEffect(() => { void fetchRelayEnabled().then(ok => { setRelayOk(ok); if (ok) setOnlySecure(false) }) }, [])
  useEffect(() => {
    if (tab === 'catalog' && catalog === null) void fetchCatalog().then(c => setCatalog(c ?? 'missing'))
  }, [tab, catalog])
  useEffect(() => { if (tab !== 'manual') void fetchHealth().then(setHealth) }, [tab])

  const live = backend === 'kiwi' && (status === 'Receiving' || status === 'Connecting')

  function go(r: ReceiverRef) {
    const h = r.host.trim().replace(/^(wss?|https?):\/\//, '').replace(/\/.*$/, '')
    if (!h) return
    const relay = !r.secure && relayOk && (httpsPage || forceRelay)
    connect({ host: h, port: r.port, secure: r.secure, relay, password: password || undefined, ident: 'Radiance' })
    const next = [{ name: r.name || h, host: h, port: r.port, secure: r.secure },
      ...recent.filter(x => refKey(x) !== `${h}:${r.port}`)].slice(0, 6)
    setRecent(next)
    localStorage.setItem(LS_RECENT, JSON.stringify(next))
  }

  const isSaved = (r: ReceiverRef) => saved.some(s => refKey(s) === refKey(r))
  function toggleSaved(r: ReceiverRef) {
    const next = isSaved(r)
      ? saved.filter(s => refKey(s) !== refKey(r))
      : [...saved, { name: r.name, host: r.host, port: r.port, secure: r.secure, place: r.place }]
    setSaved(next)
    saveFavorites(next)
  }

  const hmap = health?.receivers
  const matches = useMemo(() => {
    if (!catalog || catalog === 'missing') return []
    let list = searchCatalog(catalog.receivers, query, onlySecure)
    // Without a health report everything is shown; with one, hide what is known not to work.
    if (hmap && !showAll) list = list.filter(r => { const a = availability(hmap[refKey(r)]); return a === 'ok' || a === 'unknown' })
    return sortCatalog(list, hmap, sortBy)
  }, [catalog, query, onlySecure, hmap, showAll, sortBy])
  const hiddenCount = useMemo(() => {
    if (!catalog || catalog === 'missing' || !hmap || showAll) return 0
    return searchCatalog(catalog.receivers, query, onlySecure).length - matches.length
  }, [catalog, hmap, showAll, query, onlySecure, matches.length])

  const blocked = (r: ReceiverRef) => httpsPage && !r.secure && !relayOk
  const mixed = httpsPage && !secure && !relayOk

  // Recent entries fill in the Manual tab (host, port, TLS) instead of connecting straight away.
  function fillManual(r: ReceiverRef) {
    setHost(r.host); setPort(r.port); setSecure(r.secure); setTab('manual')
  }

  function Row({ r, star = true, fill = false }: { r: ReceiverRef; star?: boolean; fill?: boolean }) {
    const h: Health | undefined = hmap?.[refKey(r)]
    const avail = availability(h)
    const dim = blocked(r) || avail === 'down'
    return (
      <div style={{
        display: 'flex', alignItems: 'center', gap: 6, padding: '4px 4px', borderBottom: '1px solid #11181d',
        opacity: dim ? 0.4 : 1,
      }}>
        <div style={{ flex: 1, minWidth: 0, cursor: dim ? 'not-allowed' : 'pointer' }}
             title={fill ? `Fill the Manual tab with ${refKey(r)}`
               : dim ? 'Plain ws:// receiver — blocked on an HTTPS page' : r.notes ?? (!r.secure && httpsPage ? `Connect to ${refKey(r)} via relay` : `Connect to ${refKey(r)}`)}
             onClick={() => { if (fill) fillManual(r); else if (!dim) go(r) }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(10), color: 'var(--text-primary)',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {r.secure ? '🔒 ' : (httpsPage && relayOk ? '⇄ ' : '')}{r.name || r.host}
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {refKey(r)}{r.place ? ` · ${r.place}` : ''}
          </div>
          {h && avail !== 'unknown' && (
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                          color: avail === 'ok' ? 'var(--text-secondary)' : 'var(--warn)' }}>
              {avail === 'down' ? `unreachable${h.err ? ` (${h.err})` : ''}`
                : avail === 'private' ? 'private · likely needs a password'
                : avail === 'full' ? `full · ${h.users}/${h.max}`
                : `${h.users ?? '?'}/${h.max ?? '?'} listening`}
              {avail !== 'down' && h.snr !== undefined ? ` · SNR ${Math.round(h.snr)} dB` : ''}
              {avail !== 'down' && h.gps ? ' · GPS' : ''}
            </div>
          )}
        </div>
        {star && (
          <button style={{ ...btn, padding: '2px 6px', color: isSaved(r) ? 'var(--warn)' : 'var(--text-dim)' }}
                  title={isSaved(r) ? 'Remove from favorites' : 'Add to favorites'}
                  onClick={() => toggleSaved(r)}>{isSaved(r) ? '★' : '☆'}</button>
        )}
      </div>
    )
  }

  const { size } = useModuleSize('KiwiReceiver')
  const { choice, setChoice } = useSourceChoice()
  const localAvailable = useLocalAvailable()
  // Which panel is showing. Looking at the other side must not disconnect you, so this is separate from
  // the radio that is actually in use (`choice`).
  const [looking, setLooking] = useState<SourceChoice | null>(null)
  const shown: SourceChoice = looking ?? choice
  const pick = (c: SourceChoice) => { setLooking(c); setChoice(c) }
  const webOn = backend === 'kiwi' && (status === 'Receiving' || status === 'Connecting')
  const localOn = !webOn && status === 'Receiving'
  const limits = useKiwiDetails(s => s.details)
  const [showDetails] = useModuleSetting('KiwiReceiver', 'details', true)

  return (
    <RackModule
      moduleId="KiwiReceiver"
      title="Radio"
      condensed
      options={[{ key: 'details', label: 'Receiver details', type: 'toggle', default: true }]}
      meta={<><div className={`faceplate-led ${status === 'Receiving' && backend === 'kiwi' ? '' : status === 'Error' ? 'danger' : 'off'}`} />
        {size === 'minimized' && live && <span>{kiwiHost}</span>}</>}
    >
      {/* Which kind of radio: the one attached to this computer, or a web SDR. */}
      <div style={{ display: 'flex', gap: 2, padding: 2, marginBottom: 8, borderRadius: 3, background: '#0a0d0f', border: '1px solid var(--border)' }}>
        <button style={tabBtn(shown === 'local')} onClick={() => pick('local')}
                title={localAvailable ? 'The radio attached to the machine running Radiance. Looking at it does not disconnect a web receiver' : 'No local radio detected: open to see why'}>
          {localOn && <span className="src-dot" />}LOCAL{localAvailable ? '' : ' ·  none'}
        </button>
        <button style={tabBtn(shown === 'web')} onClick={() => pick('web')} title="A KiwiSDR on the internet">
          {webOn && <span className="src-dot" />}WEB
        </button>
      </div>

      {shown === 'local' ? <LocalRadio /> : <>
      <VfdScreen
        palette="amber"
        header={<span>{live ? (kiwiHost ?? '') : 'NO RECEIVER'}</span>}
      >
        <div className="vfd-row-active" style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>{backend === 'kiwi' ? status.toUpperCase() : 'IDLE'}</span>
          <span>{live ? `SPAN ${fmtSpan(spanHz / 1000)}` : '—'}</span>
        </div>
        {live && (limits.ipLimitMins || limits.inactivityMins) && (
          <div className="vfd-text-secondary" style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2 }}
               title="Set by the receiver's owner. The daily limit is per IP address; the idle limit disconnects you after that long without activity">
            <span>{limits.ipLimitMins ? `DAILY LIMIT ${fmtMins(limits.ipLimitMins).toUpperCase()}` : ''}</span>
            <span>{limits.inactivityMins ? `IDLE ${fmtMins(limits.inactivityMins).toUpperCase()}` : ''}</span>
          </div>
        )}
        {kiwiError && <div className="vfd-text-dim">{kiwiError}</div>}
      </VfdScreen>

      {live ? (
        <>
          <div style={{ display: 'flex', gap: 4, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button style={btn} onClick={disconnect}>■ Disconnect</button>
          </div>
          {size === 'full' && showDetails && <KiwiDetailsPanel />}
        </>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 2, padding: 2, marginTop: 8, borderRadius: 3, background: '#0a0d0f', border: '1px solid var(--border)' }}>
            <button style={tabBtn(tab === 'favorites')} onClick={() => setTab('favorites')}>FAVORITES</button>
            <button style={tabBtn(tab === 'catalog')} onClick={() => setTab('catalog')}>
              CATALOG{catalog && catalog !== 'missing' ? ` ${catalog.receivers.length}` : ''}
            </button>
            <button style={tabBtn(tab === 'manual')} onClick={() => setTab('manual')}>MANUAL</button>
          </div>

          {tab === 'favorites' && (
            <div style={{ marginTop: 4 }}>
              {configFavs.length === 0 && saved.length === 0 && recent.length === 0 && (
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-dim)', padding: '8px 2px' }}>
                  Nothing here yet. Browse the Catalog and tap ☆, or edit <code>public/receivers.config.json</code>.
                </div>
              )}
              {configFavs.length > 0 && <div style={sectionLabel}>From config</div>}
              {configFavs.map(r => <Row key={`c-${refKey(r)}`} r={r} />)}
              {saved.length > 0 && <div style={sectionLabel}>Starred</div>}
              {saved.map(r => <Row key={`s-${refKey(r)}`} r={r} />)}
              {recent.length > 0 && <div style={sectionLabel}>Recent</div>}
              {recent.map(r => <Row key={`r-${refKey(r)}`} r={r} fill />)}
            </div>
          )}

          {tab === 'catalog' && (
            <div style={{ marginTop: 6 }}>
              {catalog === null && <div style={{ ...sectionLabel }}>Loading catalog…</div>}
              {catalog === 'missing' && (
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--warn)', padding: '4px 2px' }}>
                  No catalog snapshot found. Run <code>npm run catalog</code> in <code>radiance-ui</code> to create it.
                </div>
              )}
              {catalog && catalog !== 'missing' && (
                <>
                  <input style={{ ...field, width: '100%', boxSizing: 'border-box' }} value={query}
                         placeholder="search: city, country, name…" onChange={e => setQuery(e.target.value)} />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '4px 0' }}>
                    <label style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-dim)', display: 'flex', gap: 4, alignItems: 'center' }}>
                      <input type="checkbox" checked={onlySecure} onChange={e => setOnlySecure(e.target.checked)} />
                      TLS only
                    </label>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-dim)' }}>
                      {matches.length > MAX_ROWS ? `first ${MAX_ROWS} of ${matches.length}` : `${matches.length} match${matches.length === 1 ? '' : 'es'}`}
                      {' · '}snapshot {catalog.fetched.slice(0, 10)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '0 0 4px', flexWrap: 'wrap' }}>
                    <label style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-dim)', display: 'flex', gap: 4, alignItems: 'center' }}
                           title={health ? `Status checked ${health.checked.slice(0, 16).replace('T', ' ')} UTC` : 'No health report: run npm run catalog:check'}>
                      <input type="checkbox" checked={showAll} disabled={!health} onChange={e => setShowAll(e.target.checked)} />
                      Show unavailable{hiddenCount ? ` (${hiddenCount} hidden)` : ''}
                    </label>
                    <select value={sortBy} onChange={e => setSortBy(e.target.value as CatalogSort)} style={{ ...field, marginLeft: 'auto', padding: '2px 4px' }}
                            title="Order of receivers that are available">
                      <option value="best">Best signal</option>
                      <option value="free">Most free slots</option>
                      <option value="name">Name</option>
                    </select>
                  </div>
                  <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid var(--border)', background: '#070a0c' }}>
                    {matches.slice(0, MAX_ROWS).map(r => <Row key={refKey(r)} r={r} />)}
                    {matches.length === 0 && (
                      <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--text-dim)', padding: 8 }}>No receivers match.</div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'manual' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 64px', gap: 4, marginTop: 8 }}>
              <input style={field} placeholder="kiwi.example.org" value={host}
                     onChange={e => setHost(e.target.value)}
                     onKeyDown={e => e.key === 'Enter' && go({ name: host, host, port, secure })} />
              <input style={field} type="number" value={port} onChange={e => setPort(+e.target.value || 8073)} />
              <input style={{ ...field, gridColumn: '1 / 2' }} type="password" placeholder="password (if any)"
                     value={password} onChange={e => setPassword(e.target.value)} />
              <label style={{ ...btn, border: 'none', display: 'flex', alignItems: 'center', gap: 4 }}>
                <input type="checkbox" checked={secure} onChange={e => setSecure(e.target.checked)} /> wss
              </label>
              <button style={btn} onClick={() => go({ name: host, host, port, secure })}>▶ Connect</button>
              {mixed && (
                <div style={{ gridColumn: '1 / 3', fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--warn)' }}>
                  This page is HTTPS, so browsers block plain ws:// receivers. Tick “wss” for receivers that offer TLS.
                </div>
              )}
            </div>
          )}
        </>
      )}
      </>}
    </RackModule>
  )
}
