import { useState } from 'react'
import Logo from '../ui/Logo'
import { useAuth } from '../../lib/auth'

const NOTES: Record<string, string> = {
  denied: 'That Google account is not on the list for this Radiance. Ask its owner to add your address.',
  failed: 'Google sign-in did not finish. Try again.',
  unavailable: 'Google sign-in is not set up on this Radiance.',
}

/** Shown to anyone who is not at the computer running Radiance and has not signed in yet. */
export default function LoginScreen() {
  const me = useAuth(s => s.me)
  const login = useAuth(s => s.login)
  const back = useAuth(s => s.refresh)
  const [user, setUser] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState(() => NOTES[new URLSearchParams(location.search).get('signin') ?? ''] ?? '')
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr('')
    const problem = await login(user, pw)
    if (problem) { setErr(problem); setPw('') }
    setBusy(false)
  }

  return (
    <div className="login-wrap">
      <div className="login-card" role="dialog" aria-label="Sign in">
        <div className="login-brand"><Logo size={56} animate /><div>RADIANCE</div></div>
        {me?.needsSetup ? (
          <p className="login-text">
            Nobody has been added to this Radiance yet. Open it on the computer it runs on, then go to <b>Settings → Users</b> to add yourself.
          </p>
        ) : (
          <form onSubmit={submit}>
            <label className="login-field">
              <span>Username</span>
              <input value={user} onChange={e => setUser(e.target.value)} autoComplete="username" autoCapitalize="none" autoFocus required />
            </label>
            <label className="login-field">
              <span>Password</span>
              <input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password" required />
            </label>
            {err && <div className="login-error" role="alert">{err}</div>}
            <button className="rack-tool-btn login-go" type="submit" disabled={busy || !user || !pw}>{busy ? 'Signing in…' : 'Sign in'}</button>
            {me?.google && (
              <>
                <div className="login-or"><span>or</span></div>
                <a className="rack-tool-btn login-go" href="/api/auth/google/start">Sign in with Google</a>
              </>
            )}
          </form>
        )}
        {me?.guest && <button className="rack-tool-btn login-go" type="button" onClick={() => { history.replaceState(null, '', location.pathname); void back() }}>Continue as a guest</button>}
        {me?.needsSetup && err && <div className="login-error" role="alert">{err}</div>}
      </div>
    </div>
  )
}
