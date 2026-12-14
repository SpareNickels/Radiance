import { useEffect, useState } from 'react'
import { Toggle } from '../ui/Controls'
import GoogleSetup from './GoogleSetup'
import { addPerson, editPerson, loadPeople, removePerson, saveAuth, type AuthSettings, type PeopleState, type PersonRow } from '../../lib/manage'

const when = (iso: string | null) => iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'never'

/**
 * People who may sign in to this Radiance, and how. Shown only in the tray's server window, which writes the files the server reads:
 * the server itself cannot be asked to change any of this. A change takes effect on the server within a couple of seconds.
 */
export default function UsersPanel() {
  const [state, setState] = useState<PeopleState | null>(null)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [google, setGoogle] = useState(false)

  const apply = (r: Awaited<ReturnType<typeof loadPeople>>) => { if (r.error) setError(r.error); else { setError(''); setState(r.data!) } }
  const load = () => loadPeople().then(apply)
  useEffect(() => { void loadPeople().then(apply) }, [])

  const setGuests = async (on: boolean) => apply(await saveAuth({ allowGuests: on }))

  if (error && !state) return <div className="st-note">{error}</div>
  if (!state) return <div className="st-note">Loading…</div>
  const { users, members, settings } = state
  const setSettings = (s: AuthSettings) => setState({ ...state, settings: s })

  return (
    <>
      <div className="st-section st-section--first">People</div>
      <div className="st-note" style={{ marginTop: 0 }}>Whoever is at the computer running Radiance is the owner without signing in. These accounts are for using it from other devices. Changes reach the server within a couple of seconds.</div>
      {users.length === 0 && <div className="st-note">Nobody yet. Add yourself, and anyone else you want to let in.</div>}
      {users.map(u => (
        <div key={u.id} className="usr-row">
          <div className="usr-main">
            <span className="usr-name">{u.displayName !== u.username ? `${u.displayName} · ${u.username}` : u.username}</span>
            <span className="usr-meta">
              {u.role === 'owner' ? 'Owner' : u.canTune ? 'Viewer, may retune' : 'Viewer'}
              {u.hasPassword ? ' · password' : ''}{u.email ? ` · Google ${u.email}` : ''}
              {u.disabled ? ' · disabled' : ` · last in ${when(u.lastLoginUtc)}`}
              {u.addedBy === 'google' ? ' · joined by domain' : ''}
            </span>
          </div>
          <button className={`rack-tool-btn ${editing === u.id ? 'active' : ''}`} onClick={() => setEditing(editing === u.id ? null : u.id)}>Edit</button>
          {editing === u.id && <EditUser key={u.id} user={u} onDone={() => { setEditing(null); void load() }} />}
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

      {members.length > 0 && <>
        <div className="st-section">Joined through a Google domain</div>
        {members.map(m => (
          <div key={m.email} className="usr-row"><div className="usr-main"><span className="usr-name">{m.name || m.email}</span><span className="usr-meta">{m.email} · last in {when(m.lastLoginUtc)}</span></div></div>
        ))}
        <div className="st-note">They are viewers for as long as their domain stays on the list. To keep one out, add them above and disable them.</div>
      </>}
      {error && <div className="login-error" role="alert">{error}</div>}
    </>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="usr-field"><span>{label}</span>{children}</label>
}

function AddUser({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ username: '', displayName: '', email: '', password: '', role: 'viewer', canTune: false })
  const [err, setErr] = useState('')
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(p => ({ ...p, [k]: e.target.value }))
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const r = await addPerson({ ...f, email: f.email || null, password: f.password || null })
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
      {f.role === 'viewer' && (
        <label className="st-row" style={{ gap: 6 }}>
          <input type="checkbox" checked={f.canTune} onChange={e => setF(p => ({ ...p, canTune: e.target.checked }))} />
          <span>May retune the radio</span>
        </label>
      )}
      {f.role === 'viewer' && <div className="bk-hint">Lets them move the radio's span (its center frequency and width) for everyone listening. Without it they can still listen anywhere inside the span.</div>
      }
      <div className="bk-hint">Give a password, a Google address, or both.</div>
      {err && <div className="login-error" role="alert">{err}</div>}
      <div className="st-row" style={{ gap: 6 }}>
        <button className="rack-tool-btn" type="submit">Add</button>
        <button className="rack-tool-btn" type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  )
}

function EditUser({ user, onDone }: { user: PersonRow; onDone: () => void }) {
  const [f, setF] = useState({ displayName: user.displayName, email: user.email ?? '', role: user.role, password: '', canTune: user.canTune })
  const [err, setErr] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(p => ({ ...p, [k]: e.target.value }))
  const send = async (body: Record<string, unknown>) => { const r = await editPerson(user.id, body); if (r.error) setErr(r.error); else onDone() }
  const save = (e: React.FormEvent) => { e.preventDefault(); void send({ displayName: f.displayName, email: f.email, role: f.role, canTune: f.canTune, password: f.password || null }) }
  const remove = async () => { const r = await removePerson(user.id); if (r.error) setErr(r.error); else onDone() }
  return (
    <form className="bk-box usr-edit" onSubmit={save}>
      <Field label="Name"><input className="st-input" value={f.displayName} onChange={set('displayName')} /></Field>
      <Field label="Google address"><input className="st-input" type="email" value={f.email} onChange={set('email')} placeholder="none" /></Field>
      <Field label="Role">
        <select className="st-input" value={f.role} onChange={set('role')}>
          <option value="viewer">Viewer</option><option value="owner">Owner</option>
        </select>
      </Field>
      {f.role === 'viewer' && (
        <label className="st-row" style={{ gap: 6 }}>
          <input type="checkbox" checked={f.canTune} onChange={e => setF(p => ({ ...p, canTune: e.target.checked }))} />
          <span>May retune the radio</span>
        </label>
      )}
      {f.role === 'viewer' && <div className="bk-hint">Lets them move the radio's span (its center frequency and width) for everyone listening. Without it they can still listen anywhere inside the span.</div>
      }
      <Field label="New password"><input className="st-input" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" placeholder="leave empty to keep" /></Field>
      <div className="bk-hint">Changing the password, role or Google address signs them out of their open sessions.</div>
      {err && <div className="login-error" role="alert">{err}</div>}
      <div className="st-row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="rack-tool-btn" type="submit">Save</button>
        <button className="rack-tool-btn" type="button" onClick={() => void send({ disabled: !user.disabled })}>{user.disabled ? 'Enable' : 'Disable'}</button>
        {confirmDelete
          ? <button className="rack-tool-btn" type="button" onClick={() => void remove()}>Delete for good?</button>
          : <button className="rack-tool-btn" type="button" onClick={() => setConfirmDelete(true)}>Delete</button>}
      </div>
    </form>
  )
}
