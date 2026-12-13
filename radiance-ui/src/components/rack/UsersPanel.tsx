import { useEffect, useState } from 'react'
import { api, useAuth } from '../../lib/auth'
import { Toggle } from '../ui/Controls'
import GoogleSetup, { type AuthSettings } from './GoogleSetup'

interface UserRow {
  id: string; username: string; displayName: string; email: string | null; role: 'owner' | 'viewer'
  disabled: boolean; hasPassword: boolean; lastLoginUtc: string | null; addedBy: string | null
}

const when = (iso: string | null) => iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'never'

/** People who may sign in to this Radiance, and how. Owners only. */
export default function UsersPanel() {
  const me = useAuth(s => s.me)
  const [users, setUsers] = useState<UserRow[] | null>(null)
  const [settings, setSettings] = useState<AuthSettings | null>(null)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [google, setGoogle] = useState(false)

  const fetchAll = () => Promise.all([api<UserRow[]>('GET', '/api/users'), api<AuthSettings>('GET', '/api/auth/settings')])
  const apply = ([u, s]: Awaited<ReturnType<typeof fetchAll>>) => {
    if (u.error) setError(u.error); else { setError(''); setUsers(u.data!) }
    if (s.data) setSettings(s.data)
  }
  const load = () => fetchAll().then(apply)
  useEffect(() => { void fetchAll().then(apply) }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const setRemoteAdmin = async (on: boolean) => {
    const r = await api<AuthSettings>('PUT', '/api/auth/settings', { remoteAdmin: on })
    if (r.error) setError(r.error); else setSettings(r.data!)
  }

  const setGuests = async (on: boolean) => {
    const r = await api<AuthSettings>('PUT', '/api/auth/settings', { allowGuests: on })
    if (r.error) setError(r.error); else setSettings(r.data!)
  }

  if (error && !users) return <div className="st-note">{error}</div>
  if (!users || !settings) return <div className="st-note">Loading…</div>

  return (
    <>
      <div className="st-section st-section--first">People</div>
      {me?.local && <div className="st-note" style={{ marginTop: 0 }}>You are at the computer running Radiance, so you are the owner without signing in. These accounts are for using it from other devices.</div>}
      {users.length === 0 && <div className="st-note">Nobody yet. Add yourself, and anyone else you want to let in.</div>}
      {users.map(u => (
        <div key={u.id} className="usr-row">
          <div className="usr-main">
            <span className="usr-name">{u.displayName !== u.username ? `${u.displayName} · ${u.username}` : u.username}</span>
            <span className="usr-meta">
              {u.role === 'owner' ? 'Owner' : 'Viewer'}
              {u.hasPassword ? ' · password' : ''}{u.email ? ` · Google ${u.email}` : ''}
              {u.disabled ? ' · disabled' : ` · last in ${when(u.lastLoginUtc)}`}
              {u.addedBy === 'google' ? ' · joined by domain' : ''}
            </span>
          </div>
          <button className={`rack-tool-btn ${editing === u.id ? 'active' : ''}`} onClick={() => setEditing(editing === u.id ? null : u.id)}>Edit</button>
          {editing === u.id && <EditUser key={u.id} user={u} self={me?.user?.id === u.id} onDone={() => { setEditing(null); void load() }} />}
        </div>
      ))}
      <div className="st-row" style={{ gap: 6 }}>
        <button className={`rack-tool-btn ${adding ? 'active' : ''}`} onClick={() => setAdding(a => !a)}>Add a person…</button>
      </div>
      {adding && <AddUser onDone={() => { setAdding(false); void load() }} />}

      <div className="st-section">Sign in with Google</div>
      <div className="st-note" style={{ marginTop: 0 }}>
        {settings.googleEnabled
          ? <>On. Anyone with a Google address listed above{settings.allowedDomains.length ? <>, or on {settings.allowedDomains.join(', ')},</> : null} can sign in with one click. Passwords still work.</>
          : 'Off. People sign in with a username and password.'}
      </div>
      <div className="st-row" style={{ gap: 6 }}>
        <button className={`rack-tool-btn ${google ? 'active' : ''}`} onClick={() => setGoogle(g => !g)}>{settings.googleClientId ? 'Google settings…' : 'Set up Google…'}</button>
      </div>
      {google && <GoogleSetup settings={settings} onChange={s => setSettings(s)} onClose={() => setGoogle(false)} />}

      <div className="st-section">Guests</div>
      <Toggle label="Anyone who can reach this Radiance can listen and watch" checked={settings.allowGuests} onChange={setGuests}
              hint="Guests need no sign-in and cannot tune the radio. Only turn this on if the address is private (your home network or Tailscale)." />

      <div className="st-section">Managing from other devices</div>
      <Toggle label="Owners can manage from anywhere" checked={settings.remoteAdmin} onChange={setRemoteAdmin}
              hint="Off: adding people and changing sign-in is done only at the computer running Radiance" />
      <div className="st-note">Leave this off unless you need it. Anyone who gets into an owner's account could otherwise add themselves more access.</div>
      {error && <div className="login-error" role="alert">{error}</div>}
    </>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="usr-field"><span>{label}</span>{children}</label>
}

function AddUser({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ username: '', displayName: '', email: '', password: '', role: 'viewer' })
  const [err, setErr] = useState('')
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(p => ({ ...p, [k]: e.target.value }))
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = await api('POST', '/api/users', { ...f, email: f.email || null, password: f.password || null })
    if (r.error) setErr(r.error); else onDone()
  }
  return (
    <form className="bk-box" onSubmit={save}>
      <div className="bk-title">New person</div>
      <Field label="Username"><input className="st-input" value={f.username} onChange={set('username')} autoCapitalize="none" required /></Field>
      <Field label="Name (optional)"><input className="st-input" value={f.displayName} onChange={set('displayName')} /></Field>
      <Field label="Password"><input className="st-input" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" placeholder="at least 8 characters" /></Field>
      <Field label="Google address"><input className="st-input" type="email" value={f.email} onChange={set('email')} placeholder="optional: lets them use Google" /></Field>
      <Field label="Role">
        <select className="st-input" value={f.role} onChange={set('role')}>
          <option value="viewer">Viewer: listens and watches</option>
          <option value="owner">Owner: tunes the radio and manages people</option>
        </select>
      </Field>
      <div className="bk-hint">Give a password, a Google address, or both.</div>
      {err && <div className="login-error" role="alert">{err}</div>}
      <div className="st-row" style={{ gap: 6 }}>
        <button className="rack-tool-btn" type="submit">Add</button>
        <button className="rack-tool-btn" type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  )
}

function EditUser({ user, self, onDone }: { user: UserRow; self: boolean; onDone: () => void }) {
  const [f, setF] = useState({ displayName: user.displayName, email: user.email ?? '', role: user.role, password: '' })
  const [err, setErr] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(p => ({ ...p, [k]: e.target.value }))
  const send = async (body: object) => { const r = await api('PUT', `/api/users/${user.id}`, body); if (r.error) setErr(r.error); else onDone() }
  const save = (e: React.FormEvent) => { e.preventDefault(); void send({ displayName: f.displayName, email: f.email, role: f.role, password: f.password || null }) }
  const remove = async () => { const r = await api('DELETE', `/api/users/${user.id}`); if (r.error) setErr(r.error); else onDone() }
  return (
    <form className="bk-box usr-edit" onSubmit={save}>
      <Field label="Name"><input className="st-input" value={f.displayName} onChange={set('displayName')} /></Field>
      <Field label="Google address"><input className="st-input" type="email" value={f.email} onChange={set('email')} placeholder="none" /></Field>
      <Field label="Role">
        <select className="st-input" value={f.role} onChange={set('role')} disabled={self}>
          <option value="viewer">Viewer</option><option value="owner">Owner</option>
        </select>
      </Field>
      <Field label="New password"><input className="st-input" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" placeholder="leave empty to keep" /></Field>
      <div className="bk-hint">Changing the password, role or Google address signs them out of their open sessions.</div>
      {err && <div className="login-error" role="alert">{err}</div>}
      <div className="st-row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="rack-tool-btn" type="submit">Save</button>
        {!self && <button className="rack-tool-btn" type="button" onClick={() => void send({ disabled: !user.disabled })}>{user.disabled ? 'Enable' : 'Disable'}</button>}
        {!self && (confirmDelete
          ? <button className="rack-tool-btn" type="button" onClick={() => void remove()}>Delete for good?</button>
          : <button className="rack-tool-btn" type="button" onClick={() => setConfirmDelete(true)}>Delete</button>)}
      </div>
    </form>
  )
}
