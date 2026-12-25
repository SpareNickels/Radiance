import { useMemo, useState } from 'react'
import { useWebDetails } from '../../backends/web/webDetails'
import { useReceiverStore, selectTuned, selectOnWeb } from '../../store/receiverStore'
import { useMemories, useRadioKey, allTags, parseTags, type Memory } from '../../store/memoryStore'
import { bandAt } from '../../lib/bands'
import { tuneTo } from '../../lib/radio'
import { useOutOfReach, OUT_OF_REACH } from '../../hooks/useOutOfReach'
import { connectToRadio } from '../../lib/connectRadio'
import RackModule from '../rack/RackModule'
import VfdScreen from '../rack/VfdScreen'
import PixelText from '../ui/PixelText'
import ScrollPixelText from '../ui/ScrollPixelText'
import { fs } from '../../lib/fs'
import { useModuleSetting } from '../../store/settingsStore'

const btnStyle: React.CSSProperties = {
  background: 'linear-gradient(180deg, #1a2830 0%, #0e1820 100%)',
  borderTop: '1px solid #2a3a47', borderLeft: '1px solid #2a3a47',
  borderRight: '1px solid #0a1418', borderBottom: '1px solid #0a1418',
  borderRadius: 3, cursor: 'pointer',
  fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 1,
  padding: '3px 10px', color: 'var(--text-secondary)',
}
const tabBtn = (on: boolean, disabled = false): React.CSSProperties => ({
  ...btnStyle, flex: 1, textAlign: 'center', padding: '4px 6px',
  color: on ? 'var(--accent)' : 'var(--text-dim)', borderColor: on ? 'var(--accent-dim)' : undefined,
  opacity: disabled ? 0.4 : 1, cursor: disabled ? 'default' : 'pointer',
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
})
const chip = (on: boolean): React.CSSProperties => ({
  fontFamily: 'var(--font-mono)', fontSize: fs(9), padding: '1px 7px', borderRadius: 9, cursor: 'pointer', whiteSpace: 'nowrap',
  background: on ? 'var(--accent-glow)' : 'transparent',
  border: `1px solid ${on ? 'var(--accent-dim)' : 'var(--border)'}`,
  color: on ? 'var(--accent)' : 'var(--text-dim)',
})
const fieldStyle: React.CSSProperties = { width: '100%', boxSizing: 'border-box' }

type Scope = 'all' | 'radio' | 'global'

const fmtMHz = (hz: number) => (hz / 1e6).toFixed(hz % 1000 === 0 ? 3 : 4)
const radioLabel = (m: Pick<Memory, 'radio' | 'radioName'>) => m.radioName || m.radio?.replace(/:\d+$/, '') || ''

/** Saved frequencies. One list: a memory can be tied to the receiver it was saved on (and remember that
 *  receiver's zoom and view) or work on any receiver. Filter by radio and tag, or search labels and notes. */
export default function MemoryPanel() {
  const demod     = useReceiverStore(selectTuned)
  const outOfReach = useOutOfReach()
  const onWeb     = useReceiverStore(selectOnWeb)
  const webHost  = useReceiverStore(s => s.webHost)
  const radio     = useRadioKey()
  const fixedSlice = useWebDetails(s => s.details.zoomMax === 0)   // OpenWebRX: no zoom to remember; recalling switches band instead
  const radioName = useWebDetails(s => s.details.name)

  const [scopeSel, setScope] = useModuleSetting<Scope>('MemoryPanel', 'scope', 'all')
  // "This radio" only exists while connected to one.
  const scope: Scope = scopeSel === 'radio' ? (radio ? 'radio' : 'all') : scopeSel === 'global' ? 'global' : 'all'

  const items  = useMemories(s => s.items)
  const add    = useMemories(s => s.add)
  const update = useMemories(s => s.update)
  const remove = useMemories(s => s.remove)
  const [terminal] = useModuleSetting('MemoryPanel', 'terminal', true)
  const [query, setQuery]   = useState('')
  const [tag, setTag]       = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [ask, setAsk]       = useState<Memory | null>(null)      // a memory on another radio waiting for a yes
  const live = !!demod

  const tags = useMemo(() => allTags(items), [items])
  const activeTag = tag && tags.includes(tag) ? tag : null

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter(m => {
      if (scope === 'radio' && m.radio !== radio) return false
      if (scope === 'global' && m.radio) return false
      if (activeTag && !(m.tags ?? []).includes(activeTag)) return false
      if (!q) return true
      const hay = [m.label, m.note, m.mode, fmtMHz(m.hz), radioLabel(m), m.radio, ...(m.tags ?? [])].join(' ').toLowerCase()
      return q.split(/\s+/).every(w => hay.includes(w))
    })
  }, [items, scope, radio, activeTag, query])

  // Groups: each radio (the connected one first), then everything that works anywhere. A single scope is one flat list.
  const groups = useMemo(() => {
    const by = (a: Memory, b: Memory) => a.hz - b.hz
    if (scope !== 'all') return [{ key: scope, title: '', rows: [...shown].sort(by) }]
    const map = new Map<string, Memory[]>()
    for (const m of shown) { const k = m.radio ?? ''; map.set(k, [...(map.get(k) ?? []), m]) }
    const keys = [...map.keys()].filter(k => k).sort((a, b) => (a === radio ? -1 : b === radio ? 1 : radioLabel(map.get(a)![0]).localeCompare(radioLabel(map.get(b)![0]))))
    if (map.has('')) keys.push('')
    return keys.map(k => ({ key: k || 'global', title: k ? radioLabel(map.get(k)![0]) : 'Global', rows: map.get(k)!.sort(by) }))
  }, [shown, scope, radio])

  const current = (m: Memory) => !!demod && Math.abs(demod.frequencyHz - m.hz) < 1 && demod.mode === m.mode
  const otherRadio = (m: Memory) => !!m.radio && m.radio !== radio
  const rowEnabled = (m: Memory) => otherRadio(m) || live

  async function recall(m: Memory) {
    if (otherRadio(m)) { setAsk(m); return }          // never switch receivers without asking
    if (!live) return
    await tuneTo({ hz: m.hz, mode: m.mode, lowHz: m.lowHz, highHz: m.highHz })
    if (onWeb && !fixedSlice && m.zoom !== undefined)
      useReceiverStore.getState().web.setView(m.zoom, m.viewHz ?? m.hz)
  }

  async function connectAndTune(m: Memory) {
    setAsk(null)
    if (m.radio && await connectToRadio(m.radio, m.hz, m.mode)) setScope('all')
  }

  /** Saves what is playing now. In "This radio" it is tied to that receiver; elsewhere it works on any. */
  function save() {
    if (!demod) return
    const s = useReceiverStore.getState()
    const band = bandAt(demod.frequencyHz / 1000)
    const tie = scope === 'radio' && !!radio
    const m: Omit<Memory, 'id' | 'created'> = {
      label: band ? `${band.name} ${fmtMHz(demod.frequencyHz)}` : `${fmtMHz(demod.frequencyHz)} MHz`,
      hz: demod.frequencyHz, mode: demod.mode, lowHz: demod.filterLowHz, highHz: demod.filterHighHz,
      ...(activeTag ? { tags: [activeTag] } : {}),
      ...(tie ? { radio: radio!, radioName: radioName || webHost || undefined, ...(onWeb && !fixedSlice ? { zoom: s.webZoom, viewHz: s.state.view.viewCenterHz } : {}) } : {}),
    }
    add(m)
    // Open the new one for editing, so a label, tags and a note are one tap away.
    const made = useMemories.getState().items.at(-1)
    if (made) setEditing(made.id)
  }

  const editMem = editing ? items.find(m => m.id === editing) : undefined
  const host = radio ? webHost : null

  return (
    <RackModule
      moduleId="MemoryPanel"
      title="Memory"
      options={[{ key: 'terminal', label: 'Terminal look', type: 'toggle', default: true }]}
      titleStyle="brushedaluminum"
      meta={<span>{shown.length === items.length ? items.length : `${shown.length}/${items.length}`}</span>}
    >
      <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
        <button style={tabBtn(scope === 'all')} onClick={() => setScope('all')}
                title="Every memory, grouped by radio">All</button>
        <button style={tabBtn(scope === 'radio', !radio)} disabled={!radio} onClick={() => setScope('radio')}
                title={radio ? `Only memories saved on ${radio}` : 'Connect to a receiver to see its memories'}>This radio</button>
        <button style={tabBtn(scope === 'global')} onClick={() => setScope('global')}
                title="Memories that work on any receiver">Global</button>
      </div>
      <input className="ctrl-input" value={query} placeholder="Search labels, notes, tags, radios…" maxLength={60}
             aria-label="Search memories" onChange={e => setQuery(e.target.value)} style={{ ...fieldStyle, marginBottom: 6 }} />
      {tags.length > 0 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
          {tags.map(t => <button key={t} style={chip(t === activeTag)} onClick={() => setTag(t === activeTag ? null : t)}>{t}</button>)}
        </div>
      )}

      <VfdScreen
        palette="green"
        terminal={terminal}
        maxHeight={240}
        header={
          terminal ? (
            <>
              <span style={{ flex: 1 }}><PixelText text="LABEL" cell={1.5} /></span>
              <PixelText text="MHZ  MODE" cell={1.5} />
              <span style={{ width: 20 }} />
            </>
          ) : (
          <>
            <span style={{ flex: 1 }}>LABEL</span>
            <span style={{ width: 84, textAlign: 'right' }}>MHZ</span>
            <span style={{ width: 40, textAlign: 'right' }}>MODE</span>
            <span style={{ width: 20 }} />
          </>)
        }
      >
        {shown.length === 0 && (
          <div className="vfd-text-dim" style={{ padding: '8px 6px' }}>
            {terminal ? <PixelText text={items.length ? '> NO MATCHES' : '> NOTHING SAVED'} />
              : items.length ? 'No memories match.' : 'Nothing saved. Tune somewhere and press Save.'}
          </div>
        )}
        {groups.map(g => (
          <div key={g.key}>
            {g.title && (
              <div className="vfd-text-secondary" style={{ padding: '4px 6px 1px', opacity: 0.8 }}>
                {terminal ? <PixelText text={`> ${g.title}${g.key === radio ? ' *' : ''}`} cell={1.5} /> : `${g.title}${g.key === radio ? ' (connected)' : ''}`}
              </div>
            )}
            {g.rows.map(m => (
              <div key={m.id} className={`vfd-row-hover vfd-divider ${current(m) ? 'vfd-row-active' : ''}`}
                   title={[!otherRadio(m) && outOfReach(m.hz) ? OUT_OF_REACH : '', m.note, m.tags?.length ? `#${m.tags.join(' #')}` : '',
                     otherRadio(m) ? `Connects to ${radioLabel(m)} to tune` : live ? 'Click to tune' : 'Connect to a receiver to tune'].filter(Boolean).join(' — ')}
                   style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 6px', minHeight: 22, cursor: rowEnabled(m) ? 'pointer' : 'default', opacity: !rowEnabled(m) ? 0.6 : !otherRadio(m) && outOfReach(m.hz) ? 0.4 : 1 }}
                   onClick={() => void recall(m)}>
                {terminal ? (<>
                  <ScrollPixelText text={`${current(m) ? '>' : ' '} ${m.label}`} />
                  <PixelText text={`${fmtMHz(m.hz)} ${m.mode.padEnd(3)}`} />
                </>) : (<>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {m.label}{m.zoom !== undefined && <span style={{ opacity: 0.6 }}> {'⌕'}{m.zoom}</span>}
                    {m.tags?.length ? <span style={{ opacity: 0.5 }}> #{m.tags.join(' #')}</span> : null}
                  </span>
                  <span style={{ width: 84, textAlign: 'right' }}>{fmtMHz(m.hz)}</span>
                  <span style={{ width: 40, textAlign: 'right' }}>{m.mode}</span>
                </>)}
                <button style={{ width: 20, background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', opacity: editing === m.id ? 1 : 0.6, padding: 0 }}
                        title="Edit tags, note and radio" aria-label="Edit"
                        onClick={e => { e.stopPropagation(); setEditing(editing === m.id ? null : m.id) }}>✎</button>
              </div>
            ))}
          </div>
        ))}
        {terminal && <div className="vfd-text-secondary" style={{ padding: '4px 6px', display: 'flex', alignItems: 'center', gap: 4 }}>
          <PixelText text={`${host ?? '~'}$`} />
          <span className="vfd-cursor" style={{ width: 8, height: 14, background: 'currentColor', boxShadow: '0 0 6px currentColor' }} />
        </div>}
      </VfdScreen>

      <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {ask ? (
          <div role="alertdialog" aria-label="Switch receiver" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontFamily: 'var(--font-mono)', fontSize: fs(10), color: 'var(--text-secondary)' }}>
            <span>
              {radio ? `Disconnect from ${webHost} and connect` : 'Connect'} to <b style={{ color: 'var(--accent)' }}>{radioLabel(ask)}</b> and
              tune <b style={{ color: 'var(--accent)' }}>{fmtMHz(ask.hz)} {ask.mode}</b>?
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button style={{ ...btnStyle, flex: 1, color: 'var(--accent)' }} onClick={() => void connectAndTune(ask)}>Connect &amp; tune</button>
              <button style={{ ...btnStyle, flex: 1 }} onClick={() => setAsk(null)}>Cancel</button>
            </div>
          </div>
        ) : editMem ? (
          <EditStrip key={editMem.id} m={editMem} tags={tags} radio={radio} radioName={radioName || webHost || undefined}
                     onChange={p => update(editMem.id, p)}
                     onTie={() => {
                       const s = useReceiverStore.getState()
                       update(editMem.id, editMem.radio
                         ? { radio: undefined, radioName: undefined, zoom: undefined, viewHz: undefined }
                         : { radio: radio!, radioName: radioName || webHost || undefined, ...(onWeb && !fixedSlice ? { zoom: s.webZoom, viewHz: s.state.view.viewCenterHz } : {}) })
                     }}
                     onDelete={() => { remove(editMem.id); setEditing(null) }}
                     onClose={() => setEditing(null)} />
        ) : (
          <button style={{ ...btnStyle, opacity: live ? 1 : 0.4, cursor: live ? 'pointer' : 'default' }} disabled={!live} onClick={save}>
            ✦ Save {demod ? `${fmtMHz(demod.frequencyHz)} ${demod.mode}` : 'current frequency'}{scope === 'radio' && host ? ` to ${host}` : ''}
          </button>
        )}
      </div>
    </RackModule>
  )
}

/** Label, tags, note and radio for one memory. Changes apply as you type (tags when you leave the box). */
function EditStrip({ m, tags, radio, radioName, onChange, onTie, onDelete, onClose }: {
  m: Memory; tags: string[]; radio: string | null; radioName?: string
  onChange: (p: Partial<Memory>) => void; onTie: () => void; onDelete: () => void; onClose: () => void
}) {
  const [tagText, setTagText] = useState((m.tags ?? []).join(', '))
  const commitTags = () => { const t = parseTags(tagText); onChange({ tags: t.length ? t : undefined }); setTagText(t.join(', ')) }
  const tied = !!m.radio
  const canTie = tied || !!radio
  const suggestions = tags.filter(t => !parseTags(tagText).includes(t))
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <input className="ctrl-input" value={m.label} placeholder="Label" maxLength={40} aria-label="Label"
             onChange={e => onChange({ label: e.target.value })} style={fieldStyle} />
      <input className="ctrl-input" value={tagText} placeholder="Tags, comma separated (e.g. dx, brazil)" maxLength={80} aria-label="Tags"
             onChange={e => setTagText(e.target.value)} onBlur={commitTags}
             onKeyDown={e => { if (e.key === 'Enter') { commitTags(); (e.target as HTMLInputElement).blur() } }} style={fieldStyle} />
      {suggestions.length > 0 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {suggestions.slice(0, 8).map(t => (
            <button key={t} style={chip(false)} onClick={() => { const n = [...parseTags(tagText), t]; onChange({ tags: n }); setTagText(n.join(', ')) }}>+ {t}</button>
          ))}
        </div>
      )}
      <input className="ctrl-input" value={m.note ?? ''} placeholder="Note" maxLength={120} aria-label="Note"
             onChange={e => onChange({ note: e.target.value || undefined })} style={fieldStyle} />
      <div style={{ display: 'flex', gap: 4 }}>
        <button style={{ ...btnStyle, flex: 2, opacity: canTie ? 1 : 0.4, cursor: canTie ? 'pointer' : 'default', color: tied ? 'var(--accent)' : undefined, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                disabled={!canTie} onClick={onTie} aria-pressed={tied}
                title={tied ? 'Saved on this radio, with its zoom and view. Click to make it work on any radio' : canTie ? `Tie to ${radioName ?? radio}, with its zoom and view` : 'Connect to a receiver to tie a memory to it'}>
          {tied ? `☑ Tied to ${radioLabel(m)}` : `☐ Tie to ${radio ? radioName ?? radio : 'a radio'}`}
        </button>
        <button style={{ ...btnStyle, flex: 1 }} onClick={onDelete} title="Delete this memory">Delete</button>
        <button style={{ ...btnStyle, flex: 1, color: 'var(--accent)' }} onClick={onClose}>Done</button>
      </div>
    </div>
  )
}
