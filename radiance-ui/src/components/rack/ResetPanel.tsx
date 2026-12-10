import { useState } from 'react'
import { useLayoutStore } from '../../store/layoutStore'
import { downloadBackup, SECTIONS } from '../../lib/backup'
import { RESET_ITEMS, resetSummary, applyReset, type ResetId } from '../../lib/resetData'

/** Put chosen parts of Radiance back to how a new install starts. Says what is there and what will change. */
export default function ResetPanel() {
  const viewport = useLayoutStore(s => s.viewport)
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<Set<ResetId>>(new Set())
  const [typed, setTyped] = useState('')
  const [msg, setMsg] = useState('')

  const everything = picked.size === RESET_ITEMS.length
  const needsWord = everything
  const ready = picked.size > 0 && (!needsWord || typed.trim().toLowerCase() === 'reset')
  const summary = open ? resetSummary(viewport) : null
  const toggle = (id: ResetId) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const close = () => { setOpen(false); setPicked(new Set()); setTyped('') }

  const run = () => {
    applyReset([...picked])
    setMsg('Reset. Reloading…')
    setOpen(false)
    setTimeout(() => location.reload(), 400)
  }

  return (
    <div>
      <div className="st-row" style={{ gap: 6 }}>
        <button className={`rack-tool-btn ${open ? 'active' : ''}`} onClick={() => open ? close() : setOpen(true)}>Reset…</button>
      </div>

      {open && summary && (
        <div className="bk-box" role="group" aria-label="Reset Radiance">
          <div className="bk-title">What to reset</div>
          {RESET_ITEMS.map(s => (
            <label key={s.id} className="bk-row">
              <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} />
              <span className="bk-main">
                <span>{s.label}</span>
                <span className="bk-hint">{s.hint}</span>
                <span className="bk-hint" style={{ color: 'var(--accent-dim)' }}>Now: {summary[s.id]}</span>
              </span>
            </label>
          ))}
          <div className="bk-hint" style={{ padding: '4px 0' }}>
            This cannot be undone. Only this browser is changed. The page reloads when done.
          </div>
          <div className="st-row" style={{ gap: 6 }}>
            <button className="rack-tool-btn" onClick={() => { downloadBackup(SECTIONS.map(s => s.id)); setMsg('Backup saved') }}>
              Download a backup first
            </button>
          </div>
          {needsWord && (
            <div className="st-row" style={{ gap: 6 }}>
              <span className="bk-hint">Everything is selected. Type “reset” to confirm</span>
              <input className="ctrl-input" value={typed} onChange={e => setTyped(e.target.value)} aria-label="Type reset to confirm"
                     style={{ width: 80 }} />
            </div>
          )}
          <div className="st-row" style={{ gap: 6, justifyContent: 'flex-end' }}>
            <button className="rack-tool-btn" onClick={close}>Cancel</button>
            <button className="rack-tool-btn danger" disabled={!ready} onClick={run}>
              Reset {picked.size ? `${picked.size} ${picked.size === 1 ? 'part' : 'parts'}` : ''}
            </button>
          </div>
        </div>
      )}
      {msg && <div className="st-note">{msg}</div>}
    </div>
  )
}
