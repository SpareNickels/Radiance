import { useState } from 'react'
import { api, useAuth } from '../../lib/auth'

/** For someone signed in from another device: who they are, a new password, and sign out. */
export default function AccountPanel() {
  const me = useAuth(s => s.me)
  const logout = useAuth(s => s.logout)
  const showLogin = useAuth(s => s.showLogin)
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const change = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(''); setErr('')
    const r = await api('POST', '/api/auth/password', { current: cur, new: next })
    if (r.error) setErr(r.error); else { setMsg('Password changed. Your other devices are signed out.'); setCur(''); setNext('') }
  }

  if (me?.guest) return (
    <>
      <div className="st-section st-section--first">Guest</div>
      <div className="st-note">You are using Radiance as a guest: you can listen and watch, but not tune the radio. Sign in to do more.</div>
      <div className="st-row"><button className="rack-tool-btn" onClick={showLogin}>Sign in…</button></div>
    </>
  )

  return (
    <>
      <div className="st-section st-section--first">Signed in</div>
      <div className="st-row">
        <span>{me?.user?.name}</span>
        <span className="st-note" style={{ margin: 0 }}>{me?.user?.role === 'owner' ? 'Owner: can tune the radio' : 'Viewer: can listen and watch'}</span>
      </div>
      <div className="st-row"><button className="rack-tool-btn" onClick={() => void logout()}>Sign out</button></div>

      <div className="st-section">Change password</div>
      <form onSubmit={change}>
        <label className="usr-field"><span>Current</span><input className="st-input" type="password" value={cur} onChange={e => setCur(e.target.value)} autoComplete="current-password" required /></label>
        <label className="usr-field"><span>New</span><input className="st-input" type="password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" placeholder="at least 8 characters" required /></label>
        {err && <div className="login-error" role="alert">{err}</div>}
        {msg && <div className="st-note">{msg}</div>}
        <div className="st-row"><button className="rack-tool-btn" type="submit" disabled={!cur || !next}>Change password</button></div>
      </form>
    </>
  )
}
