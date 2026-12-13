import { useState } from 'react'
import { api } from '../../lib/auth'
import { Toggle } from '../ui/Controls'

export interface AuthSettings {
  remoteAdmin: boolean
  allowGuests: boolean
  googleEnabled: boolean
  googleClientId: string | null
  googleHasSecret: boolean
  allowedDomains: string[]
}

/** Step-by-step: make a Google sign-in client, paste its ID and secret, choose who may use it. */
export default function GoogleSetup({ settings, onChange, onClose }: { settings: AuthSettings; onChange: (s: AuthSettings) => void; onClose: () => void }) {
  const [address, setAddress] = useState(() => location.protocol === 'https:' && !location.hostname.endsWith('.localhost') ? location.origin : '')
  const [id, setId] = useState(settings.googleClientId ?? '')
  const [secret, setSecret] = useState('')
  const [domains, setDomains] = useState(settings.allowedDomains.join(', '))
  const [on, setOn] = useState(settings.googleEnabled)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState(false)

  const redirect = address.trim() ? `${address.trim().replace(/\/+$/, '')}/signin-google` : ''
  const ok = /^https:\/\/[^/\s]+$/i.test(address.trim().replace(/\/+$/, '')) || /^http:\/\/localhost(:\d+)?$/i.test(address.trim().replace(/\/+$/, ''))

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setSaved(false)
    const r = await api<AuthSettings>('PUT', '/api/auth/settings', {
      googleClientId: id, googleClientSecret: secret || undefined, googleEnabled: on,
      allowedDomains: domains.split(/[\s,;]+/).filter(Boolean),
    })
    if (r.error) { setErr(r.error); return }
    onChange(r.data!); setSecret(''); setSaved(true)
  }

  return (
    <form className="bk-box gsu" onSubmit={save}>
      <div className="bk-title">Set up Google sign-in</div>
      <div className="bk-hint">
        Google needs to know your Radiance by name before it will sign anyone in. It takes about five minutes, once, and costs nothing.
        Nothing about your people is sent to us: they sign in with Google directly to your own Radiance.
      </div>

      <ol className="gsu-steps">
        <li>
          <b>Choose the address people will use</b> to reach Radiance. Google only accepts <b>https</b> addresses, such as the one
          Tailscale or a Cloudflare Tunnel gives you. A plain home-network address like <code>http://192.168…</code> does not work.
          <input className="st-input" value={address} onChange={e => setAddress(e.target.value)} placeholder="https://radiance.example.com" />
          {address && !ok && <div className="login-error">That is not an https address.</div>}
        </li>
        <li>
          Open <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noreferrer noopener">Google Cloud, Auth platform</a> and
          make a project (any name). In <b>Branding</b> give it a name such as “Radiance” and your email, and under <b>Audience</b> pick
          <b> External</b> (or <b>Internal</b> if everyone is in your Google Workspace). Press <b>Publish app</b>: sign-in alone needs no review.
        </li>
        <li>
          In <a href="https://console.cloud.google.com/auth/clients/create" target="_blank" rel="noreferrer noopener">Clients</a>, create a client of
          type <b>Web application</b>. Under <b>Authorized redirect URIs</b> add:
          {redirect && ok
            ? <div className="gsu-copy"><code>{redirect}</code><button type="button" className="rack-tool-btn" onClick={() => void navigator.clipboard?.writeText(redirect)}>Copy</button></div>
            : <div className="bk-hint">(enter the address in step 1 and it appears here)</div>}
        </li>
        <li>Copy the <b>Client ID</b> and <b>Client secret</b> Google shows you into these boxes.</li>
      </ol>

      <label className="usr-field"><span>Client ID</span><input className="st-input" value={id} onChange={e => setId(e.target.value)} placeholder="1234…apps.googleusercontent.com" autoCapitalize="none" /></label>
      <label className="usr-field"><span>Client secret</span><input className="st-input" type="password" value={secret} onChange={e => setSecret(e.target.value)}
        placeholder={settings.googleHasSecret ? 'saved: type to replace' : 'GOCSPX-…'} autoComplete="off" /></label>

      <div className="st-section">Who may sign in</div>
      <div className="bk-hint">
        People you add in the list above, using the Google address you gave them. To let in a whole club or company, list its domain
        too: anyone with a verified address there joins as a viewer. Public services such as gmail.com are not allowed.
      </div>
      <label className="usr-field"><span>Domains</span><input className="st-input" value={domains} onChange={e => setDomains(e.target.value)} placeholder="optional: myclub.org" autoCapitalize="none" /></label>

      <Toggle label="Show “Sign in with Google”" checked={on} onChange={setOn} hint="Turn off to go back to passwords only. Your settings are kept." />
      {err && <div className="login-error" role="alert">{err}</div>}
      {saved && <div className="st-note">Saved.</div>}
      <div className="st-row" style={{ gap: 6 }}>
        <button className="rack-tool-btn" type="submit">Save</button>
        <button className="rack-tool-btn" type="button" onClick={onClose}>Close</button>
      </div>
    </form>
  )
}
