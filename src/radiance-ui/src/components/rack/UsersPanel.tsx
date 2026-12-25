import { useEffect, useState } from 'react'
import { Toggle } from '../ui/Controls'
import GoogleSetup from './GoogleSetup'
import { addPerson, editPerson, loadPeople, removePerson, saveAuth, type AuthSettings, type PeopleState, type PersonRow } from '../../lib/manage'

type Access = 'listen' | 'tune' | 'owner'
const ACCESS: [Access, string][] = [['listen', 'Listener'], ['tune', 'Operator'], ['owner', 'Owner']]
/** Said under the choice, since a name alone does not tell what it allows. */
const MEANS: Record<Access, string> = {
  listen: 'Listens, and tunes within what the radio is covering.',
  tune:   'Can also take the controls when they are free, or ask for them.',
  owner:  'Can take the controls at any time, and manages the radio and people.',
}
const accessOf = (u: { role: string; canTune: boolean }): Access => u.role === 'owner' ? 'owner' : u.canTune ? 'tune' : 'listen'
const accessLabel = (u: PersonRow) => ACCESS.find(([a]) => a === accessOf(u))![1]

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
      <div className="st-note" style={{ marginTop: 0 }}>Accounts for other devices. You, at this computer, never need to sign in.</div>
      {users.map(u => (
        <div key={u.id} className="usr-row">
          <div className="usr-main">
            <span className="usr-name">{u.displayName !== u.username ? `${u.displayName} · ${u.username}` : u.username}</span>
            <span className="usr-meta">
              {accessLabel(u)}{u.disabled ? ' · disabled' : ` · last in ${when(u.lastLoginUtc)}`}
            </span>
          </div>
          <button className={`rack-tool-btn ${editing === u.id ? 'active' : ''}`} onClick={() => setEditing(editing === u.id ? null : u.id)}>Edit</button>
          {editing === u.id && <PersonForm key={u.id} user={u} onDone={() => { setEditing(null); void load() }} />}
        </div>
      ))}
      <div className="st-row" style={{ gap: 6 }}>
        <button className={`rack-tool-btn ${adding ? 'active' : ''}`} onClick={() => setAdding(a => !a)}>Add a person…</button>
      </div>
      {adding && <PersonForm onDone={() => { setAdding(false); void load() }} />}

      <div className="st-section">Sign in with Google</div>
      <div className="st-note" style={{ marginTop: 0 }}>{settings.googleEnabled ? 'On' : 'Off'}</div>
      <div className="st-row" style={{ gap: 6 }}>
        <button className={`rack-tool-btn ${google ? 'active' : ''}`} onClick={() => setGoogle(g => !g)}>{settings.googleClientId ? 'Google settings…' : 'Set up Google…'}</button>
      </div>
      {google && <GoogleSetup settings={settings} onChange={s => setSettings(s)} onClose={() => setGoogle(false)} />}

      <div className="st-section">Guests</div>
      <Toggle label="Let anyone listen without signing in" checked={settings.allowGuests} onChange={setGuests}
              hint="Guests cannot tune. Only for a private address (home network or Tailscale)." />

      {members.length > 0 && <>
        <div className="st-section">Joined by Google domain</div>
        {members.map(m => (
          <div key={m.email} className="usr-row"><div className="usr-main"><span className="usr-name">{m.name || m.email}</span><span className="usr-meta">{m.email} · last in {when(m.lastLoginUtc)}</span></div></div>
        ))}
      </>}
      {error && <div className="login-error" role="alert">{error}</div>}
    </>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="usr-field"><span>{label}</span>{children}</label>
}

/** One form to add a person or edit one. Access is a single choice, so role and tuning can never disagree. */
function PersonForm({ user, onDone }: { user?: PersonRow; onDone: () => void }) {
  const [f, setF] = useState({
    username: '', displayName: user?.displayName ?? '', email: user?.email ?? '', password: '',
    access: (user ? accessOf(user) : 'listen') as Access,
  })
  const [err, setErr] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = (k: 'username' | 'displayName' | 'email' | 'password') => (e: React.ChangeEvent<HTMLInputElement>) => setF(p => ({ ...p, [k]: e.target.value }))
  const body = { role: f.access === 'owner' ? 'owner' : 'viewer', canTune: f.access === 'tune' }
  const result = (r: { error?: string }) => { if (r.error) setErr(r.error); else onDone() }
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (user) result(await editPerson(user.id, { displayName: f.displayName, email: f.email, password: f.password || null, ...body }))
    else result(await addPerson({ username: f.username, displayName: f.displayName, email: f.email || null, password: f.password || null, ...body }))
  }
  return (
    <form className="bk-box usr-edit" onSubmit={save}>
      {!user && <Field label="Username"><input className="st-input" value={f.username} onChange={set('username')} autoCapitalize="none" required /></Field>}
      <Field label="Name"><input className="st-input" value={f.displayName} onChange={set('displayName')} placeholder="optional" /></Field>
      <Field label="Access">
        <select className="st-input" value={f.access} onChange={e => setF(p => ({ ...p, access: e.target.value as Access }))}>
          {ACCESS.map(([a, label]) => <option key={a} value={a}>{label}</option>)}
        </select>
      </Field>
      <div className="st-note">{MEANS[f.access]}</div>
      <Field label={user ? 'New password' : 'Password'}><input className="st-input" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" placeholder={user ? 'leave empty to keep' : '8 or more characters'} /></Field>
      <Field label="Google address"><input className="st-input" type="email" value={f.email} onChange={set('email')} placeholder="optional" /></Field>
      {err && <div className="login-error" role="alert">{err}</div>}
      <div className="st-row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="rack-tool-btn" type="submit">{user ? 'Save' : 'Add'}</button>
        {user && <button className="rack-tool-btn" type="button" onClick={async () => result(await editPerson(user.id, { disabled: !user.disabled }))}>{user.disabled ? 'Enable' : 'Disable'}</button>}
        {user && (confirmDelete
          ? <button className="rack-tool-btn" type="button" onClick={async () => result(await removePerson(user.id))}>Delete for good?</button>
          : <button className="rack-tool-btn" type="button" onClick={() => setConfirmDelete(true)}>Delete</button>)}
        {!user && <button className="rack-tool-btn" type="button" onClick={onDone}>Cancel</button>}
      </div>
    </form>
  )
}
