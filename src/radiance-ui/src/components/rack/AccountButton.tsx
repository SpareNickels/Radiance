import { useEffect, useRef, useState } from 'react'
import { roleLabel, useAuth } from '../../lib/auth'

/**
 * The top bar's account corner. A guest gets a "Sign in" button and a signed-in person their initial, which opens who
 * they are and "Sign out". At the server computer nobody has to sign in, so it says they are being treated as the owner.
 * A server without sign-in shows nothing.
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

  if (!me) return null
  if (me.guest) return (
    <button className="rack-tool-btn account-signin" onClick={showLogin} title="You are a guest. Sign in to do more">Sign in</button>
  )
  if (!me.user) return null
  // "local" is the server's name for someone at its own computer who has not signed in.
  const atServer = me.user.id === 'local'
  const label = atServer ? 'You are the owner: this is the computer that runs Radiance' : `Signed in as ${me.user.name}`

  return (
    <div className="account" ref={box}>
      <button className={atServer ? 'account-btn account-btn--owner' : 'account-btn'} onClick={() => setOpen(o => !o)} aria-expanded={open}
              aria-label={label} title={label}>
        {atServer ? 'Owner' : me.user.name.charAt(0).toUpperCase()}
      </button>
      {open && (
        <div className="account-menu" role="dialog" aria-label="Your account">
          {atServer ? (
            <>
              <div className="account-name">Owner</div>
              <div className="account-role">This is the computer that runs Radiance, so you have full control here without signing in.</div>
            </>
          ) : (
            <>
              <div className="account-name">{me.user.name}</div>
              <div className="account-role">{roleLabel(me.user)}</div>
              <button className="rack-tool-btn" onClick={() => void logout()}>Sign out</button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
