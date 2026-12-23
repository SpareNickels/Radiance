import { useEffect, useRef, useState } from 'react'
import { useReceiverStore, selectStatus, selectOnWeb } from '../../store/receiverStore'
import {
  availability, fetchCatalog, getCatalog, locationOf, KIND_LABEL, type ReceiverKind, kindOf, fetchConfigFavorites, fetchHealth, fetchRelayEnabled, loadSavedFavorites, refKey, saveFavorites, RECENT_KEY,
  type Catalog, type Health, type HealthReport, type ReceiverRef,
} from '../../lib/receiverCatalog'
import WebDetailsPanel from './WebDetailsPanel'
import RackModule from '../rack/RackModule'
import VfdScreen from '../rack/VfdScreen'
import { fs } from '../../lib/fs'
import { useModuleSize } from '../../lib/moduleSize'
import { DriverProblems } from '../rack/DriverHelp'
import { useLocalAvailable, useSourceChoice, type SourceChoice } from '../../backends/capabilities'
import { useWebDetails } from '../../backends/web/webDetails'
import { fmtMins } from '../../lib/duration'
import LocalRadio from './LocalRadio'
import { useModuleSetting } from '../../store/settingsStore'
import CatalogBrowser from '../rack/CatalogBrowser'
import { Segmented } from '../ui/Controls'


type Tab = 'favorites' | 'catalog' | 'manual'

function loadRecent(): ReceiverRef[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') } catch { return [] }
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

export default function RadioPicker() {
  const status      = useReceiverStore(selectStatus)
  const onWeb       = useReceiverStore(selectOnWeb)
  const webHost    = useReceiverStore(s => s.webHost)
  const webError   = useReceiverStore(s => s.webError)
  const webPage    = useReceiverStore(s => s.webPage)
  const limits      = useWebDetails(s => s.details)
  const target      = useWebDetails(s => s.target)
  const spanHz      = useReceiverStore(s => s.state.hardware.sampleRateHz)
  const connect     = useReceiverStore(s => s.connectWeb)
  const disconnect  = useReceiverStore(s => s.disconnectWeb)

  const httpsPage = typeof location !== 'undefined' && location.protocol === 'https:'

  const [tab, setTab]           = useState<Tab>(() => loadSavedFavorites().length || loadRecent().length ? 'favorites' : 'catalog')
  const [host, setHost]         = useState('')
  const [port, setPort]         = useState(8073)
  // Whether a typed address is known to be encrypted (from a recent entry); otherwise we try both ways.
  const [secureHint, setSecureHint] = useState<boolean | undefined>(undefined)
  // The other way to try a typed address if the first fails (wss vs ws), used once.
  const retry = useRef<ReceiverRef | null>(null)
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

  const live = onWeb && (status === 'Receiving' || status === 'Connecting')

  function go(r: ReceiverRef) {
    retry.current = null
    const h = r.host.trim().replace(/^(wss?|https?):\/\//, '').replace(/\/.*$/, '')
    if (!h) return
    const relay = !r.secure && relayOk && (httpsPage || forceRelay)
    connect({ host: h, port: r.port, secure: r.secure, kind: kindOf(r), relay, password: password || undefined, ident: 'Radiance' })
    const next = [{ name: r.name || h, host: h, port: r.port, secure: r.secure, kind: r.kind },
      ...recent.filter(x => refKey(x) !== `${h}:${r.port}`)].slice(0, 6)
    setRecent(next)
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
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
  // The address may say which it is ("wss://…"), the catalog or a recent entry may know; otherwise start with what suits
  // this page (encrypted on an HTTPS page, plain otherwise) and, if that fails, try the other way once.
  function connectTyped() {
    const typed = host.trim()
    const said = /^(wss|https):\/\//i.test(typed) ? true : /^(ws|http):\/\//i.test(typed) ? false : undefined
    const known1 = known.get(`${typed.replace(/^(wss?|https?):\/\//i, '').replace(/\/.*$/, '')}:${port}`)?.secure
    const sure = said ?? secureHint ?? known1
    const first = sure ?? httpsPage
    const ref = (secure: boolean): ReceiverRef => ({ name: host, host, port, secure, kind: typedKind })
    go(ref(first))
    const plainBlocked = httpsPage && !relayOk         // a plain connection can't be made from an HTTPS page without the relay
    if (sure === undefined && !(first && plainBlocked)) retry.current = ref(!first)
  }
  // The first attempt failed: try the other way.
  useEffect(() => {
    if (status === 'Error' && retry.current) go(retry.current)
    else if (status === 'Receiving') retry.current = null
  }, [status])  // eslint-disable-line react-hooks/exhaustive-deps

  const hmap = health?.receivers
  const blocked = (r: ReceiverRef) => httpsPage && !r.secure && !relayOk
  const mixed = httpsPage && !relayOk

  // Recent entries fill in the Manual tab (host, port, TLS) instead of connecting straight away.
  function fillManual(r: ReceiverRef) {
    setHost(r.host); setPort(r.port); setSecureHint(r.secure); setManualKind(kindOf(r)); setTab('manual')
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

  const { size } = useModuleSize('RadioPicker')
  const { choice, setChoice } = useSourceChoice()
  const localAvailable = useLocalAvailable()
  // Which panel is showing. Looking at the other side must not disconnect you, so this is separate from
  // the radio that is actually in use (`choice`).
  const [looking, setLooking] = useState<SourceChoice | null>(null)
  const pick = (c: SourceChoice) => { setLooking(c); setChoice(c) }
  const webOn = onWeb && (status === 'Receiving' || status === 'Connecting')
  const localOn = !webOn && status === 'Receiving'
  // The Local/Web switch only appears once there is a local radio to switch to (or one is in use, or the user
  // asked to look at the local setup). Everyone else just sees the web receivers.
  const showSwitch = localAvailable || localOn || looking === 'local'
  const shown: SourceChoice = showSwitch ? (looking ?? choice) : 'web'
  const [showDetails] = useModuleSetting('RadioPicker', 'details', true)

  return (
    <RackModule
      moduleId="RadioPicker"
      title="Radio"
      condensed
      options={[{ key: 'details', label: 'Receiver details', type: 'toggle', default: true }]}
      meta={<><div className={`faceplate-led ${status === 'Receiving' && onWeb ? '' : status === 'Error' ? 'danger' : 'off'}`} />
        {size === 'minimized' && live && <span>{webHost}</span>}</>}
    >
      {/* Which kind of radio: the one attached to this computer, or a web SDR. */}
      {showSwitch && (
        <div style={{ display: 'flex', gap: 2, padding: 2, marginBottom: 8, borderRadius: 3, background: '#0a0d0f', border: '1px solid var(--border)' }}>
          <button style={tabBtn(shown === 'local')} onClick={() => pick('local')}
                  title="The radio attached to the machine running Radiance. Looking at it does not disconnect a web receiver">
            {localOn && <span className="src-dot" />}LOCAL
          </button>
          <button style={tabBtn(shown === 'web')} onClick={() => pick('web')} title="A receiver on the internet">
            {webOn && <span className="src-dot" />}WEB
          </button>
        </div>
      )}

      <DriverProblems />

      {shown === 'local' ? <LocalRadio /> : <>
      <VfdScreen
        palette="amber"
        header={<span>{live ? (webHost ?? '') : 'NO RECEIVER'}</span>}
      >
        <div className="vfd-row-active" style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>{onWeb ? status.toUpperCase() : 'IDLE'}</span>
          <span>{live ? `SPAN ${fmtSpan(spanHz / 1000)}` : '—'}</span>
        </div>
        {live && (limits.ipLimitMins || limits.inactivityMins) && (
          <div className="vfd-text-secondary" style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2 }}
               title="Set by the receiver's owner. The daily limit is per IP address; the idle limit disconnects you after that long without activity">
            <span>{limits.ipLimitMins ? `DAILY LIMIT ${fmtMins(limits.ipLimitMins).toUpperCase()}` : ''}</span>
            <span>{limits.inactivityMins ? `IDLE ${fmtMins(limits.inactivityMins).toUpperCase()}` : ''}</span>
          </div>
        )}
        {webError && <div className="vfd-text-dim">{webError}</div>}
        {webError && webPage && <a className="vfd-text-dim" href={webPage} target="_blank" rel="noreferrer">Open the receiver’s own page ↗</a>}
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
          {size === 'full' && showDetails && <WebDetailsPanel />}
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
                  Nothing here yet. Browse the Catalog and tap ☆ to keep a radio here.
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
                     onChange={e => { setHost(e.target.value); setSecureHint(undefined); setManualKind(null) }}
                     onKeyDown={e => e.key === 'Enter' && connectTyped()} />
              <input style={field} type="number" value={port} onChange={e => { setPort(+e.target.value || 8073); setSecureHint(undefined); setManualKind(null) }} />
              <div style={{ gridColumn: '1 / 3' }}>
                <Segmented<ReceiverKind> value={typedKind} onChange={setManualKind} hint="The kind of web receiver at this address. Receivers from the catalog are recognized automatically"
                                         options={[['kiwi', KIND_LABEL.kiwi], ['openwebrx', KIND_LABEL.openwebrx]]} />
              </div>
              <input style={{ ...field, gridColumn: '1 / 3' }} type="password" placeholder="password (if any)"
                     value={password} onChange={e => setPassword(e.target.value)} />
              <button style={{ ...btn, gridColumn: '1 / 3' }} onClick={() => connectTyped()}>▶ Connect</button>
              {mixed && (
                <div style={{ gridColumn: '1 / 3', fontFamily: 'var(--font-mono)', fontSize: fs(9), color: 'var(--warn)' }}>
                  This page is HTTPS, so browsers block receivers that only offer a plain (ws://) connection. Receivers with an encrypted connection work.
                </div>
              )}
            </div>
          )}
        </>
      )}
      {!showSwitch && !live && (
        <button style={{ ...btn, border: 'none', background: 'none', marginTop: 10, padding: '2px 0', letterSpacing: 0.5, textTransform: 'none', color: 'var(--text-dim)', textDecoration: 'underline', textUnderlineOffset: 3 }}
                title="Use a radio plugged into the computer running Radiance" onClick={() => setLooking('local')}>
          Radio plugged into this computer?
        </button>
      )}
      </>}
    </RackModule>
  )
}
