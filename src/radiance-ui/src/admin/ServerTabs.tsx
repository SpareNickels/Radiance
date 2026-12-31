import { useEffect, useState } from 'react'
import { host, onHostEvent, type TrayState } from '../lib/host'
import { Segmented, Toggle } from '../components/ui/Controls'
import { loadPeople, saveAuth } from '../lib/manage'

/** The tray's current settings, kept in step as they change. Null until the tray answers. */
function useTray() {
  const [state, setState] = useState<TrayState | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { host<TrayState>('state').then(setState, e => setError(e.message)) }, [])
  const call = async (cmd: string, args?: Record<string, unknown>) => {
    setError('')
    try { const r = await host<TrayState | null>(cmd, args); if (r) setState(r); return r }
    catch (e) { setError((e as Error).message); return null }
  }
  return { state, error, call }
}

/** Where people reach Radiance from outside. Kept with the sign-in options, which the server reads. */
function PublicAddress() {
  const [saved, setSaved] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    void loadPeople().then(r => {
      if (r.error) { setError(r.error); return }
      const a = r.data!.settings.publicAddress ?? ''
      setSaved(a); setTyped(a)
    })
  }, [])
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setNote(''); setError('')
    const r = await saveAuth({ publicAddress: typed })
    if (r.error) { setError(r.error); return }
    const a = r.data!.settings.publicAddress ?? ''
    setSaved(a); setTyped(a); setNote('Saved. Open pages use it when they reload.')
  }
  return (
    <form onSubmit={save}>
      <label className="usr-field"><span>Public address</span><input className="st-input" value={typed} onChange={e => setTyped(e.target.value)} placeholder="https://radiance.example.com" autoCapitalize="none" /></label>
      <div className="st-row"><button className="rack-tool-btn" type="submit" disabled={saved === null || typed === saved}>Save</button></div>
      <div className="st-note">If Radiance is behind a tunnel or proxy, shared links use this address. Leave it empty to use whatever address the page is on.</div>
      {note && <div className="st-note">{note}</div>}
      {error && <div className="login-error" role="alert">{error}</div>}
    </form>
  )
}

export function GeneralTab() {
  const { state, error, call } = useTray()
  const [typed, setPort] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  if (!state) return <div className="st-note">{error || 'Loading…'}</div>
  const port = typed ?? String(state.port)
  const set = (k: string, v: unknown) => call('save', { [k]: v })
  const changePort = async () => {
    const n = parseInt(port, 10)
    if (!(n >= 1024 && n <= 65000)) { setSaved('Pick a number from 1024 to 65000.'); return }
    setSaved('')
    const r = await call('save', { port: n })
    if (r) setSaved('Port changed. Radiance is restarting on it.')
  }
  return (
    <>
      <div className="st-section st-section--first">Address</div>
      <div className="st-row">
        <span>Port</span>
        <input className="st-input" type="number" min={1024} max={65000} value={port} onChange={e => setPort(e.target.value)} style={{ width: 90 }} />
        <button className="rack-tool-btn" onClick={() => void changePort()} disabled={port === String(state.port)}>Change</button>
      </div>
      {saved && <div className="st-note">{saved}</div>}
      <Toggle label="Use the address radiance.localhost" checked={state.useAlias} onChange={v => void set('useAlias', v)} />
      <div className="st-note">Saved layouts belong to an address and to where Radiance opens, so changing the port or address starts fresh there. Now serving at {state.address}</div>
      <PublicAddress />

      <div className="st-section">Opening</div>
      <Segmented label="Open Radiance" value={state.openMode}
                 options={[['window', 'Own window'], ['app', 'App window'], ['browser', 'Browser tab']] as ['window' | 'app' | 'browser', string][]}
                 onChange={v => void set('openMode', v)} />
      <Toggle label="Start Radiance when I sign in to Windows" checked={state.startWithWindows} onChange={v => void set('startWithWindows', v)} />
      <div className="st-row"><button className="rack-tool-btn" onClick={() => void call('restartServer')}>Restart server</button></div>
      {error && <div className="login-error" role="alert">{error}</div>}
    </>
  )
}

export function UpdatesTab({ checkNow }: { checkNow: boolean }) {
  const { state, error, call } = useTray()
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [checked, setChecked] = useState(false)
  const check = async () => { setBusy(true); await call('check'); setChecked(true); setBusy(false) }
  useEffect(() => onHostEvent((e, v) => { if (e === 'progress') setProgress(v as number) }), [])
  useEffect(() => {
    if (!checkNow) return
    const t = setTimeout(() => void check(), 0)      // opened from "Check for updates…": look straight away
    return () => clearTimeout(t)
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!state) return <div className="st-note">{error || 'Loading…'}</div>
  const install = async () => { setBusy(true); setProgress(0); await call('update'); setBusy(false); setProgress(null) }
  return (
    <>
      <div className="st-section st-section--first">Version</div>
      <div className={`adm-versions${state.pending ? ' has-update' : ''}`}>
        <div><span className="adm-ver-k">Current version</span><span className="adm-ver-v">{state.version}</span></div>
        {state.pending
          ? <div className="adm-ver-new"><span className="adm-ver-k">New version available</span><span className="adm-ver-v">{state.pending.version}</span></div>
          : <div><span className="adm-ver-k">Status</span><span className="adm-ver-v">{checked && !error ? 'Up to date' : 'Not checked yet'}</span></div>}
      </div>
      {!state.installed && <div className="st-note">This copy was not installed with the installer, so it cannot update itself.</div>}
      <div className="st-row">
        <button className="rack-tool-btn" disabled={busy || !state.installed} onClick={() => void check()}>{busy && progress === null ? 'Checking…' : 'Check for updates'}</button>
        {state.pending && <button className="rack-tool-btn" disabled={busy} onClick={() => void install()}>Update to {state.pending.version} and restart</button>}
      </div>
      {progress !== null && <div className="st-note">Downloading… {progress}%</div>}
      {state.pending && <div className="st-section">What's new</div>}
      {state.pending && <pre className="adm-notes">{state.pending.notes || 'No release notes.'}</pre>}
      <div className="st-section">Automatic</div>
      <Toggle label="Check for updates automatically" checked={state.checkForUpdates} disabled={!state.installed} hint="About every six hours"
              onChange={v => void call('save', { checkForUpdates: v })} />
      <Toggle label="Include pre-release versions" checked={state.prerelease} disabled={!state.installed} onChange={v => void call('save', { prerelease: v })} />
      {state.updateSource && <div className="st-note">Updates come from a custom location: {state.updateSource}</div>}
      {error && <div className="login-error" role="alert">{error}</div>}
    </>
  )
}

export function DataTab() {
  const { state, error, call } = useTray()
  if (!state) return <div className="st-note">{error || 'Loading…'}</div>
  return (
    <>
      <div className="st-section st-section--first">Where things are kept</div>
      <div className="st-note">Your settings, downloaded catalogs and logs are kept here. Updating and uninstalling leave them alone unless you ask.</div>
      <input className="st-input" readOnly value={state.dataPath} style={{ width: '100%' }} onFocus={e => e.currentTarget.select()} />
      <div className="st-row">
        <button className="rack-tool-btn" onClick={() => void call('openData')}>Open this folder</button>
        <button className="rack-tool-btn" onClick={() => void call('openLog')}>Open server log</button>
      </div>
      <div className="st-section">Uninstall</div>
      <div className="st-row"><button className="rack-tool-btn" disabled={!state.installed} onClick={() => void call('uninstall')}>Uninstall Radiance…</button></div>
      <div className="st-note">Asks whether to keep or delete your data first.</div>
      {error && <div className="login-error" role="alert">{error}</div>}
    </>
  )
}
