import { useState } from 'react'
import { canOpenServerSettings, openServerSettings, useAuth } from '../../lib/auth'

/** Shows the tray's server window. Drawn only for an owner on the server computer. */
export default function ServerSettingsButton({ tab, label }: { tab?: 'general' | 'radio'; label: string }) {
  const shown = useAuth(a => canOpenServerSettings(a.me))
  const [note, setNote] = useState('')
  if (!shown) return null
  return (
    <div>
      <div className="st-actions">
        <button className="rack-tool-btn" onClick={() => void openServerSettings(tab).then(e => setNote(e ?? 'Opened on this computer.'))}>{label}</button>
      </div>
      {note && <div className="st-note" role="status">{note}</div>}
    </div>
  )
}
