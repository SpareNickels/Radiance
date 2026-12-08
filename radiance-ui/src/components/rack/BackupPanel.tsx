import { useRef, useState } from 'react'
import {
  SECTIONS, buildBackup, parseBackup, applyBackup, sectionSummary, backupFileName,
  type Backup, type Section,
} from '../../lib/backup'

/** Back up or restore everything set up in this browser, a part at a time. */
export default function BackupPanel() {
  const [mode, setMode] = useState<'idle' | 'export' | 'import'>('idle')
  const [picked, setPicked] = useState<Set<Section>>(new Set(SECTIONS.map(s => s.id)))
  const [incoming, setIncoming] = useState<Backup | null>(null)
  const [memMode, setMemMode] = useState<'merge' | 'replace'>('merge')
  const [msg, setMsg] = useState('')
  const file = useRef<HTMLInputElement>(null)

  const toggle = (id: Section) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const close = () => { setMode('idle'); setIncoming(null) }

  const download = () => {
    const text = JSON.stringify(buildBackup([...picked]), null, 2)
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: backupFileName() })
    a.click(); URL.revokeObjectURL(url)
    setMsg('Backup saved'); close()
  }

  const open = async (f?: File) => {
    if (!f) return
    const r = parseBackup(await f.text())
    if (!r.ok) { setMsg(r.error); return }
    const has = Object.keys(sectionSummary(r.backup)) as Section[]
    setIncoming(r.backup); setPicked(new Set(has)); setMsg(''); setMode('import')
  }

  const restore = () => {
    if (!incoming) return
    applyBackup(incoming, [...picked], memMode)
    setMsg('Restored. Reloading…')
    setTimeout(() => location.reload(), 400)
  }

  const summary = incoming ? sectionSummary(incoming) : {}
  const rows = mode === 'import' ? SECTIONS.filter(s => summary[s.id]) : SECTIONS

  return (
    <div>
      <div className="st-row" style={{ gap: 6 }}>
        <button className={`rack-tool-btn ${mode === 'export' ? 'active' : ''}`}
                onClick={() => { setPicked(new Set(SECTIONS.map(s => s.id))); setMode(mode === 'export' ? 'idle' : 'export'); setMsg('') }}>Back up…</button>
        <button className="rack-tool-btn" onClick={() => file.current?.click()}>Restore…</button>
        <input ref={file} type="file" accept="application/json,.json" hidden
               onChange={e => { void open(e.target.files?.[0]); e.target.value = '' }} />
      </div>

      {mode !== 'idle' && (
        <div className="bk-box">
          <div className="bk-title">{mode === 'export' ? 'What to include' : 'What to restore from this file'}</div>
          {rows.map(s => (
            <label key={s.id} className="bk-row">
              <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} />
              <span className="bk-main">
                <span>{s.label}</span>
                <span className="bk-hint">{mode === 'import' ? summary[s.id] : s.hint}</span>
              </span>
            </label>
          ))}
          {mode === 'import' && picked.has('memories') && (
            <div className="bk-row" style={{ gap: 6 }}>
              <span className="bk-hint" style={{ flex: 1 }}>Memories already here</span>
              <div className="st-seg">
                <button className={`rack-tool-btn ${memMode === 'merge' ? 'active' : ''}`} onClick={() => setMemMode('merge')}>Keep and add</button>
                <button className={`rack-tool-btn ${memMode === 'replace' ? 'active' : ''}`} onClick={() => setMemMode('replace')}>Replace</button>
              </div>
            </div>
          )}
          {mode === 'import' && <div className="bk-hint" style={{ padding: '4px 0' }}>
            Other parts you tick replace what is here. The page reloads when done.
          </div>}
          <div className="st-row" style={{ gap: 6, justifyContent: 'flex-end' }}>
            <button className="rack-tool-btn" onClick={close}>Cancel</button>
            {mode === 'export'
              ? <button className="rack-tool-btn active" disabled={picked.size === 0} onClick={download}>Download</button>
              : <button className="rack-tool-btn active" disabled={picked.size === 0} onClick={restore}>Restore</button>}
          </div>
        </div>
      )}
      {msg && <div className="st-note">{msg}</div>}
    </div>
  )
}
