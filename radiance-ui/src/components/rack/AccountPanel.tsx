import { useAuth } from '../../lib/auth'

/** For someone using Radiance from another device: who they are, and sign out (or, for a guest, sign in). */
export default function AccountPanel() {
  const me = useAuth(s => s.me)
  const logout = useAuth(s => s.logout)
  const showLogin = useAuth(s => s.showLogin)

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
        <span className="st-note" style={{ margin: 0 }}>{me?.user?.role === 'owner' ? 'Owner: can tune the radio' : me?.user?.canTune ? 'Viewer: can listen, watch and retune the radio' : 'Viewer: can listen and watch'}</span>
      </div>
      <div className="st-row"><button className="rack-tool-btn" onClick={() => void logout()}>Sign out</button></div>
      <div className="st-note">Passwords are changed by whoever runs this Radiance, at the computer it runs on.</div>
    </>
  )
}
