import { useEffect, useRef, useState } from 'react'
import { roleLabel, useAuth } from '../../lib/auth'

/**
 * The top bar's sign-in corner, for someone using Radiance from another device: a guest gets a "Sign in" button, a
 * signed-in person gets their initial, which opens who they are and "Sign out". At the server computer, or on a
 * server without sign-in, there is nothing to show.
 */
export default function AccountButton() {
  const me = useAuth(s => s.me)
  const logout = useAuth(s => s.logout)
  const showLogin = useAuth(s => s.showLogin)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    // Capture, because the rack's own pointer handling may stop the event before it reaches the document.
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc) }
  }, [open])

  if (!me || me.local) return null
  if (me.guest) return (
    <button className="rack-tool-btn account-signin" onClick={showLogin} title="You are a guest. Sign in to do more">Sign in</button>
  )
  if (!me.user) return null

  return (
    <div className="account" ref={box}>
      <button className="account-btn" onClick={() => setOpen(o => !o)} aria-expanded={open}
              aria-label={`Signed in as ${me.user.name}`} title={`Signed in as ${me.user.name}`}>
        {me.user.name.charAt(0).toUpperCase()}
      </button>
      {open && (
        <div className="account-menu" role="dialog" aria-label="Your account">
          <div className="account-name">{me.user.name}</div>
          <div className="account-role">{roleLabel(me.user)}</div>
          <button className="rack-tool-btn" onClick={() => void logout()}>Sign out</button>
        </div>
      )}
    </div>
  )
}
