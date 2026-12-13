import { useState } from 'react'
import { useAppUpdate } from '../../lib/appUpdate'

/** A small "update" badge in the top bar when the tray app has found a newer Radiance. Informational: installing happens at the computer. */
export default function UpdateBadge() {
  const u = useAppUpdate()
  const [open, setOpen] = useState(false)
  if (!u.available) return null
  return (
    <>
      <button className="update-badge" onClick={() => setOpen(true)} title={`Radiance ${u.version} is available`} aria-label={`Update available: ${u.version}`}>
        <span aria-hidden>↑</span><span className="update-badge__text">Update</span>
      </button>
      {open && (
        <div className="wn-backdrop" onClick={() => setOpen(false)}>
          <div className="wn-card" style={{ maxWidth: 420 }} role="dialog" aria-label="Update available" onClick={e => e.stopPropagation()}>
            <div className="st-head"><span>Update available</span></div>
            <p className="md-p">Radiance <b>{u.version}</b> is ready. You are running {u.current}.</p>
            <p className="md-p">To install it, go to the computer that runs Radiance, click the Radiance icon in the notification area (near the clock), and choose <b>Update</b>. Radiance restarts, so anyone listening reconnects after a few seconds.</p>
            <div className="wn-row"><button className="rack-tool-btn" onClick={() => setOpen(false)} autoFocus>Close</button></div>
          </div>
        </div>
      )}
    </>
  )
}
