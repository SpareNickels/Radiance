import { useEffect, useState } from 'react'
import { useReceiverStore, selectStatus } from '../../store/receiverStore'
import {
  availability, fetchCatalog, getCatalog, locationOf, KIND_LABEL, type ReceiverKind, kindOf, fetchConfigFavorites, fetchHealth, fetchRelayEnabled, loadSavedFavorites, refKey, saveFavorites,
  type Catalog, type Health, type HealthReport, type ReceiverRef,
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
import CatalogBrowser from '../rack/CatalogBrowser'
import { Switch, Segmented } from '../ui/Controls'

const LS_RECENT = 'radiance.kiwi.recent'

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
  const limits      = useKiwiDetails(s => s.details)
  const target      = useKiwiDetails(s => s.target)
  const spanHz      = useReceiverStore(s => s.state.hardware.sampleRateHz)
  const connect     = useReceiverStore(s => s.kiwiConnect)
  const disconnect  = useReceiverStore(s => s.kiwiDisconnect)

  const httpsPage = typeof location !== 'undefined' && location.protocol === 'https:'

  const [tab, setTab]           = useState<Tab>('favorites')
  const [host, setHost]         = useState('')
  const [port, setPort]         = useState(8073)
  const [secure, setSecure]     = useState(httpsPage)
  const [password, setPassword] = useState('')
  const [manualKind, setManualKind] = useState<ReceiverKind | null>(null)   // null: follow the catalog, else KiwiSDR
  const [recent, setRecent]     = useState<ReceiverRef[]>(loadRecent)
  const [saved, setSaved]       = useState<ReceiverRef[]>(loadSavedFavorites)
  const [configFavs, setConfigFavs] = useState<ReceiverRef[]>([])
  const [catalog, setCatalog]   = useState<Catalog | null | 'missing'>(null)
  const [health, setHealth]     = useState<HealthReport | null>(null)
  const [browsing, setBrowsing] = useState(false)
  const [relayOk, setRelayOk] = useState(false)
  // ?relay=1 forces the relay for plain receivers (to test it from an http:// page).
  const forceRelay = typeof location !== 'undefined' && new URLSearchParams(location.search).has('relay')

  // Saved and recent receivers only remember a name and address; the catalog knows where they are.
  const [known, setKnown] = useState<Map<string, ReceiverRef>>(new Map())
  useEffect(() => { void getCatalog().then(c => c && setKnown(new Map(c.receivers.map(r => [refKey(r), r])))) }, [])
  useEffect(() => { void fetchConfigFavorites().then(setConfigFavs) }, [])
  useEffect(() => { void fetchRelayEnabled().then(setRelayOk) }, [])
  useEffect(() => {
    if (tab === 'catalog' && catalog === null) void fetchCatalog().then(c => setCatalog(c ?? 'missing'))
  }, [tab, catalog])
  useEffect(() => { if (tab !== 'manual') void fetchHealth().then(setHealth) }, [tab])

  const live = backend === 'kiwi' && (status === 'Receiving' || status === 'Connecting')

  function go(r: ReceiverRef) {
    const h = r.host.trim().replace(/^(wss?|https?):\/\//, '').replace(/\/.*$/, '')
    if (!h) return
    const relay = !r.secure && relayOk && (httpsPage || forceRelay)
    connect({ host: h, port: r.port, secure: r.secure, kind: kindOf(r), relay, password: password || undefined, ident: 'Radiance' })
    const next = [{ name: r.name || h, host: h, port: r.port, secure: r.secure, kind: r.kind },
      ...recent.filter(x => refKey(x) !== `${h}:${r.port}`)].slice(0, 6)
    setRecent(next)
    localStorage.setItem(LS_RECENT, JSON.stringify(next))
  }

  const isSaved = (r: ReceiverRef) => saved.some(s => refKey(s) === refKey(r))
  function toggleSaved(r: ReceiverRef) {
    const next = isSaved(r)
      ? saved.filter(s => refKey(s) !== refKey(r))
      : [...saved, { name: r.name, host: r.host, port: r.port, secure: r.secure, kind: r.kind, place: r.place }]
    setSaved(next)
    saveFavorites(next)
  }

  // The receiver we are connected to, as a saveable entry: the catalog's record if it has one, else what we connected with.
  const currentKey = target ? `${target.host}:${target.port}` : ''
  const current: ReceiverRef | null = live && target
    ? known.get(currentKey) ?? recent.find(r => refKey(r) === currentKey)
      ?? { name: limits.name || target.host, host: target.host, port: target.port, secure: target.secure }
    : null

  // Typed addresses the catalog already knows keep their type; anything else is a KiwiSDR unless you say otherwise.
  const typedKind: ReceiverKind = manualKind ?? (known.get(`${host.trim()}:${port}`) ? kindOf(known.get(`${host.trim()}:${port}`)!) : 'kiwi')
  const connectTyped = () => go({ name: host, host, port, secure, kind: typedKind })

  const hmap = health?.receivers
  const blocked = (r: ReceiverRef) => httpsPage && !r.secure && !relayOk
  const mixed = httpsPage && !secure && !relayOk

  // Recent entries fill in the Manual tab (host, port, TLS) instead of connecting straight away.
  function fillManual(r: ReceiverRef) {
    setHost(r.host); setPort(r.port); setSecure(r.secure); setManualKind(kindOf(r)); setTab('manual')
  }

  function Row({ r, star = true, fill = false }: { r: ReceiverRef; star?: boolean; fill?: boolean }) {
    const h: Health | undefined = hmap?.[refKey(r)]
    const avail = availability(h)
    const dim = blocked(r) || avail === 'down'
    const loc = locationOf(known.get(refKey(r)) ?? r)
    return (
      <div style={{
        display: 'flex', alignItems: 'center', gap: 6, padding: '4px 4px', borderBottom: '1px solid #11181d',
        opacity: dim ? 0.4 : 1,
      }}>
        <div style={{ flex: 1, minWidth: 0, cursor: dim ? 'not-allowed' : 'pointer' }}
             title={fill ? `Fill the Manual tab with ${refKey(r)}`
               : dim ? 'Plain ws:// receiver — blocked on an HTTPS page' : r.notes ?? (!r.secure && httpsPage ? `Connect to ${refKey(r)} via relay` : `Connect to ${refKey(r)}`)}
             onClick={() => { if (fill) fillManual(r); else if (!dim) go(r) }}>
          {loc && (
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(11), color: 'var(--accent)',
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {r.secure ? '🔒 ' : (httpsPage && relayOk ? '⇄ ' : '')}{loc}
            </div>
          )}
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(10), color: 'var(--text-primary)',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {loc ? <span style={{ fontSize: fs(8), letterSpacing: 1.2, textTransform: 'uppercase', color: 'var(--text-dim)', marginRight: 6 }}>Name</span>
                 : (r.secure ? '🔒 ' : (httpsPage && relayOk ? '⇄ ' : ''))}{r.name || r.host}
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(8), color: 'var(--text-dim)',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {refKey(r)}{!loc && r.place ? ` · ${r.place}` : ''}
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
            {current && (
              <button style={{ ...btn, color: isSaved(current) ? 'var(--warn)' : 'var(--text-secondary)' }}
                      title={isSaved(current) ? 'Remove this receiver from your favorites' : 'Add this receiver to your favorites'}
                      aria-pressed={isSaved(current)} onClick={() => toggleSaved(current)}>
                {isSaved(current) ? '★ Favorite' : '☆ Favorite'}
              </button>
            )}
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
            <div style={{ marginTop: 8 }}>
              {catalog === null && <div style={{ ...sectionLabel }}>Loading catalog…</div>}
              {catalog === 'missing' && (
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--warn)', padding: '4px 2px' }}>
                  No catalog snapshot found. Run <code>npm run catalog</code> in <code>radiance-ui</code> to create it.
                </div>
              )}
              {catalog && catalog !== 'missing' && (
                <>
                  <button className="rc-open" onClick={() => setBrowsing(true)}>
                    <span>Browse {catalog.receivers.length} receivers</span>
                    <span className="rc-open-sub">Search by place, see who has room, sort by signal or distance</span>
                  </button>
                  {browsing && (
                    <CatalogBrowser catalog={catalog} health={health} blocked={blocked}
                                    isSaved={isSaved} onToggleSaved={toggleSaved} onConnect={go} onClose={() => setBrowsing(false)} />
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'manual' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 64px', gap: 4, marginTop: 8 }}>
              <input style={field} placeholder="receiver.example.org" value={host}
                     onChange={e => { setHost(e.target.value); setManualKind(null) }}
                     onKeyDown={e => e.key === 'Enter' && connectTyped()} />
              <input style={field} type="number" value={port} onChange={e => { setPort(+e.target.value || 8073); setManualKind(null) }} />
              <div style={{ gridColumn: '1 / 3' }}>
                <Segmented<ReceiverKind> value={typedKind} onChange={setManualKind} hint="The kind of web receiver at this address. Receivers from the catalog are recognized automatically"
                                         options={[['kiwi', KIND_LABEL.kiwi], ['openwebrx', KIND_LABEL.openwebrx]]} />
              </div>
              <input style={{ ...field, gridColumn: '1 / 2' }} type="password" placeholder="password (if any)"
                     value={password} onChange={e => setPassword(e.target.value)} />
              <label style={{ ...btn, border: 'none', display: 'flex', alignItems: 'center', gap: 8 }} title="Use an encrypted connection (wss)">
                <Switch checked={secure} onChange={setSecure} label="Secure connection" /> Secure
              </label>
              <button style={btn} onClick={() => connectTyped()}>▶ Connect</button>
              {mixed && (
                <div style={{ gridColumn: '1 / 3', fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--warn)' }}>
                  This page is HTTPS, so browsers block plain ws:// receivers. Turn on “Secure” for receivers that offer an encrypted connection.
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
