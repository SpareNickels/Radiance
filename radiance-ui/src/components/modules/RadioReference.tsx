import { useMemo, useState } from 'react'
import RackModule from '../rack/RackModule'
import { fs } from '../../lib/fs'
import { REF_CATEGORIES, REF_BLURBS, REFERENCE, searchReference, type RefCategory, type RefEntry } from '../../content/radioReference'

const mono = { fontFamily: 'var(--font-mono)' } as const

/** Terms for listening, in two levels: a front page of categories, then the entries in one. Search looks across everything. */
export default function RadioReference() {
  const [query, setQuery] = useState('')
  const [cat, setCat]     = useState<RefCategory | null>(null)
  const searching = query.trim().length > 0
  const rows = useMemo(() => searching ? searchReference(query, null) : cat ? searchReference('', cat) : [], [query, cat, searching])
  const counts = useMemo(() => Object.fromEntries(REF_CATEGORIES.map(c => [c, REFERENCE.filter(r => r.cat === c).length])), [])
  const letters = cat === 'Phonetic' && !searching      // the spelling alphabet reads better as a grid than a list

  const entry = (r: RefEntry, showCat: boolean) => (
    <div key={`${r.cat}-${r.term}`} style={{ padding: '4px 2px', borderBottom: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <b style={{ color: 'var(--accent)', letterSpacing: 0.5 }}>{r.term}</b>
        {showCat && (
          <button onClick={() => { setQuery(''); setCat(r.cat) }} title={`Open ${r.cat}`}
                  style={{ ...mono, fontSize: fs(8), letterSpacing: 1.5, textTransform: 'uppercase', color: 'var(--text-dim)', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}>{r.cat}</button>
        )}
      </div>
      <div>{r.def}</div>
    </div>
  )

  return (
    <RackModule moduleId="RadioReference" title="Radio Reference" meta={<span>{cat && !searching ? `${rows.length}` : searching ? `${rows.length} found` : `${REFERENCE.length} terms`}</span>}>
      <div style={{ position: 'relative', marginBottom: 6 }}>
        <input className="ctrl-input" value={query} placeholder="Search everything, e.g. QSY, gray line, S9…" maxLength={60}
               aria-label="Search the reference" onChange={e => setQuery(e.target.value)}
               onKeyDown={e => { if (e.key === 'Escape') setQuery('') }}
               style={{ width: '100%', boxSizing: 'border-box', paddingRight: 26 }} />
        {query && (
          <button onClick={() => setQuery('')} aria-label="Clear search" title="Clear search"
                  style={{ position: 'absolute', right: 2, top: 0, bottom: 0, width: 24, background: 'none', border: 'none', cursor: 'pointer',
                           color: 'var(--text-dim)', fontSize: fs(11), padding: 0 }}>✕</button>
        )}
      </div>

      {cat && !searching && (
        <button onClick={() => setCat(null)} aria-label="Back to categories"
                style={{ ...mono, fontSize: fs(10), color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer', padding: '2px 0 6px', textAlign: 'left' }}>
          ‹ Reference <span style={{ color: 'var(--text-dim)' }}>/</span> {cat}
        </button>
      )}

      <div style={{ maxHeight: 280, overflowY: 'auto', ...mono, fontSize: fs(10), lineHeight: 1.45, color: 'var(--text-secondary)' }}>
        {!searching && !cat ? (
          <div role="list">
            {REF_CATEGORIES.map(c => (
              <button key={c} role="listitem" onClick={() => setCat(c)}
                      style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', ...mono, fontSize: fs(10), color: 'inherit',
                               background: 'none', border: 'none', borderBottom: '1px solid var(--border)', padding: '6px 2px', cursor: 'pointer' }}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ color: 'var(--accent)', letterSpacing: 0.5 }}>{c}</b>
                  <span style={{ display: 'block', color: 'var(--text-dim)' }}>{REF_BLURBS[c]}</span>
                </span>
                <span style={{ color: 'var(--text-dim)' }}>{counts[c]}</span>
                <span style={{ color: 'var(--accent-dim)' }}>›</span>
              </button>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div style={{ color: 'var(--text-dim)', padding: '6px 2px' }}>Nothing matches. Try a shorter word.</div>
        ) : letters ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 4 }}>
            {rows.map(r => <div key={r.term}><b style={{ color: 'var(--accent)' }}>{r.term}</b> {r.def}</div>)}
          </div>
        ) : rows.map(r => entry(r, searching))}
      </div>
    </RackModule>
  )
}
