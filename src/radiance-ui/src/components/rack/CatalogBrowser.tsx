import { useMemo, useState } from 'react'
import {
  availability, countryOf, distanceFrom, locationOf, freeSlots, kindOf, KIND_LABEL, rangeLabel, refKey, searchCatalog, sortCatalog,
  type Catalog, type CatalogSort, type ReceiverKind, type Health, type HealthReport, type Origin, type ReceiverRef,
} from '../../lib/receiverCatalog'
import { Segmented } from '../ui/Controls'

const PAGE = 48

interface Props {
  catalog: Catalog
  health: HealthReport | null
  /** Plain ws:// receivers cannot be reached from this page at all. */
  blocked: (r: ReceiverRef) => boolean
  isSaved: (r: ReceiverRef) => boolean
  onToggleSaved: (r: ReceiverRef) => void
  onConnect: (r: ReceiverRef) => void
  onClose: () => void
}

const fmtKm = (km: number) => km < 100 ? `${Math.round(km)} km` : km < 1000 ? `${Math.round(km / 10) * 10} km` : `${(Math.round(km / 100) * 100).toLocaleString()} km`

function countBy(list: ReceiverRef[], key: (r: ReceiverRef) => string): [string, number][] {
  const m = new Map<string, number>()
  for (const r of list) { const k = key(r); if (k) m.set(k, (m.get(k) ?? 0) + 1) }
  return [...m].sort((a, b) => a[0].localeCompare(b[0]))
}

/** Browse every known web receiver as cards, with a few plain-language filters. */
export default function CatalogBrowser({ catalog, health, blocked, isSaved, onToggleSaved, onConnect, onClose }: Props) {
  const [query, setQuery]       = useState('')
  const [kind, setKind]         = useState<'all' | ReceiverKind>('all')
  const [filtersOpen, setFiltersOpen] = useState(true)   // collapsible to leave more room for the list
  const [country, setCountry]   = useState('')
  const [region, setRegion]     = useState('')
  const [sort, setSort]         = useState<CatalogSort>('suggested')
  const [origin, setOrigin]     = useState<Origin | null>(null)
  const [locNote, setLocNote]   = useState('')
  const [shown, setShown]       = useState(PAGE)
  const hmap = health?.receivers

  // "Nearest" needs to know where you are. Asked for only when you choose it, kept only until you leave.
  function chooseSort(s: CatalogSort) {
    setSort(s); setShown(PAGE)
    if (s !== 'near' || origin) return
    if (!navigator.geolocation) { setLocNote('This browser cannot share your location.'); return }
    setLocNote('Finding you…')
    navigator.geolocation.getCurrentPosition(
      p => { setOrigin({ lat: Math.round(p.coords.latitude * 10) / 10, lon: Math.round(p.coords.longitude * 10) / 10 }); setLocNote('') },
      () => { setLocNote('Location is off, so distances are not shown. You can allow it in your browser.'); setSort('suggested') },
      { maximumAge: 3600_000, timeout: 10_000 },
    )
  }

  // A dot on the filter button when something other than the defaults is narrowing or ordering the list.
  const filtersActive = kind !== 'all' || !!country || !!region || sort !== 'suggested'
  const kinds = useMemo(() => new Set(catalog.receivers.map(kindOf)), [catalog])
  const base = useMemo(() => searchCatalog(catalog.receivers, query).filter(r => !blocked(r) && (kind === 'all' || kindOf(r) === kind)), [catalog, query, blocked, kind])
  // Country and region choices come from the receivers themselves, with how many each has.
  const countries = useMemo(() => countBy(base, countryOf), [base])
  const regions = useMemo(() => countBy(base.filter(r => !country || countryOf(r) === country), r => r.region ?? ''), [base, country])
  const matches = useMemo(() => {
    let list = base
    if (country) list = list.filter(r => countryOf(r) === country)
    if (region)  list = list.filter(r => r.region === region)
    if (hmap) list = list.filter(r => {
      const a = availability(hmap[refKey(r)])
      return a === 'ok' || a === 'unknown'          // full, private and unreachable receivers stay out of the list
    })
    return sortCatalog(list, hmap, sort, origin)
  }, [base, hmap, sort, origin, country, region])

  const hiddenBlocked = useMemo(() => searchCatalog(catalog.receivers, query).filter(blocked).length, [catalog, query, blocked])

  return (
    <div className="settings-backdrop about-backdrop" onClick={onClose}>
      <div className="settings-panel rc-panel" role="dialog" aria-label="Receiver catalog" onClick={e => e.stopPropagation()}>
        <div className="st-head">
          <span>Receivers</span>
          <button className="rack-tool-btn" onClick={onClose}>Close</button>
        </div>

        <div className="rc-searchrow">
          <input className="rc-search" value={query} placeholder="Search a place, country or name…"
                 onChange={e => { setQuery(e.target.value); setShown(PAGE) }} />
          <button type="button" className={`rc-filterbtn${filtersOpen ? ' open' : ''}${filtersActive ? ' on' : ''}`} aria-expanded={filtersOpen}
                  aria-label={filtersOpen ? 'Hide filters' : 'Show filters'} title={filtersOpen ? 'Hide filters' : `Show filters${filtersActive ? ' (some are on)' : ''}`}
                  onClick={() => setFiltersOpen(o => !o)}>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M1.5 2.5h13L9.5 8.5v4.5l-3 1.5V8.5z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></svg>
            {filtersActive && <i className="rc-filterdot" />}
          </button>
        </div>
        <div className={`rc-fold${filtersOpen ? '' : ' closed'}`} aria-hidden={!filtersOpen}><div className="rc-fold-in">

        {kinds.size > 1 && (
          <>
            <div className="rc-sortlabel">Type</div>
            <Segmented<'all' | ReceiverKind> value={kind} onChange={k => { setKind(k); setShown(PAGE) }} hint="KiwiSDR and OpenWebRX are two different kinds of web receiver"
                                           options={[['all', 'All'], ['kiwi', KIND_LABEL.kiwi], ['openwebrx', KIND_LABEL.openwebrx]]} />
          </>
        )}

        {countries.length > 1 && (
          <div className="rc-where-pick">
            <label>
              <span className="rc-sortlabel">Country</span>
              <select className="rc-select" value={country} onChange={e => { setCountry(e.target.value); setRegion(''); setShown(PAGE) }}>
                <option value="">All countries</option>
                {countries.map(([c, n]) => <option key={c} value={c}>{c} ({n})</option>)}
              </select>
            </label>
            <label>
              <span className="rc-sortlabel">Region</span>
              <select className="rc-select" value={region} disabled={!country} onChange={e => { setRegion(e.target.value); setShown(PAGE) }}>
                <option value="">{country ? 'All regions' : 'Any region'}</option>
                {regions.map(([c, n]) => <option key={c} value={c}>{c} ({n})</option>)}
              </select>
            </label>
          </div>
        )}

        <div className="rc-sortlabel">Sort by</div>
        <Segmented<CatalogSort> value={sort} onChange={chooseSort} hint="Suggested mixes up the good receivers so they share the load. Or order by signal strength, free slots, nearest to you, place (country then region), or name"
                                options={[['suggested', 'Suggested'], ['best', 'Signal'], ['free', 'Free'], ['near', 'Near'], ['place', 'Place'], ['name', 'A–Z']]} />
        </div></div>
        {locNote && <div className="rc-note">{locNote}</div>}

        <div className="rc-count">
          {matches.length} receiver{matches.length === 1 ? '' : 's'}
          {health ? ` · status checked ${health.checked.slice(0, 10)}` : ' · no status check yet, so some may be offline'}
        </div>

        <div className="rc-list">
          {matches.slice(0, shown).map(r => (
            <Card key={refKey(r)} r={r} h={hmap?.[refKey(r)]} km={distanceFrom(origin, r)}
                  saved={isSaved(r)} onStar={() => onToggleSaved(r)} onConnect={() => { onConnect(r); onClose() }} />
          ))}
          {matches.length === 0 && <div className="rc-empty">No receivers match. Try removing a filter.</div>}
          {matches.length > shown && <button className="rack-tool-btn rc-more" onClick={() => setShown(n => n + PAGE)}>Show more ({matches.length - shown} left)</button>}
        </div>

        {hiddenBlocked > 0 && (
          <div className="rc-note">{hiddenBlocked} receiver{hiddenBlocked === 1 ? ' is' : 's are'} not shown because this page is secure and they only offer a plain connection.</div>
        )}
      </div>
    </div>
  )
}

function Card({ r, h, km, saved, onStar, onConnect }: {
  r: ReceiverRef; h?: Health; km: number | null; saved: boolean; onStar: () => void; onConnect: () => void
}) {
  const a = availability(h)
  const free = freeSlots(h)
  const state = a === 'ok' ? 'ok' : a === 'unknown' ? 'unknown' : a === 'down' ? 'off' : 'warn'
  const stats = [
    a === 'down' ? 'not answering'
      : a === 'private' ? 'private, may need a password'
      : a === 'full' ? `full · ${h?.users}/${h?.max}`
      : free !== null ? `${free} of ${h?.max} free` : null,
    a !== 'down' && h?.snr !== undefined ? `SNR ${Math.round(h.snr)} dB` : null,
    a !== 'down' && h?.gps ? 'GPS' : null,
    a !== 'down' ? rangeLabel(h) : null,
  ].filter(Boolean)
  // Where it is comes first. The owner's name for the receiver is labeled, and the place text is only repeated when it adds something.
  const loc = locationOf(r)
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const placeAdds = !!r.place && !norm(r.name || '').includes(norm(r.place)) && !norm(r.place).includes(norm(r.name || '')) && norm(r.place) !== norm(loc)
  const where = [kindOf(r) === 'openwebrx' ? 'OpenWebRX' : 'KiwiSDR', km !== null ? fmtKm(km) : null].filter(Boolean).join(' · ')
  return (
    <div className={`rc-card rc-${state}`}>
      <button type="button" className="rc-main" onClick={onConnect} title={`Connect to ${refKey(r)}`} disabled={a === 'down'}>
        <span className="rc-loc"><i className="rc-dot" />{loc || r.place || 'Location unknown'}</span>
        <span className="rc-name"><span className="rc-tag">Name</span>{r.name || r.host}</span>
        {placeAdds && <span className="rc-where"><span className="rc-tag">Near</span>{r.place}</span>}
        <span className="rc-where">{where}</span>
        {stats.length > 0 && <span className="rc-stats">{stats.join(' · ')}</span>}
      </button>
      <button type="button" className={`rc-star${saved ? ' on' : ''}`} onClick={onStar}
              aria-label={saved ? 'Remove from favorites' : 'Add to favorites'} title={saved ? 'Remove from favorites' : 'Add to favorites'}>{saved ? '★' : '☆'}</button>
    </div>
  )
}
