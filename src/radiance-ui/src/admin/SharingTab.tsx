import { useEffect, useState } from 'react'
import { host, type SharingSettings } from '../lib/host'
import { Segmented, Toggle } from '../components/ui/Controls'

/** The usual choices for a number, plus whatever the settings file holds if someone typed something else. */
const choices = (usual: number[], now: number, name: (n: number) => string) =>
  [...new Set([...usual, now])].sort((a, b) => (a || Infinity) - (b || Infinity)).map(n => [n, name(n)] as [number, string])

export default function SharingTab() {
  const [settings, setSettings] = useState<SharingSettings | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { host<SharingSettings>('sharing').then(setSettings, e => setError(e.message)) }, [])
  if (!settings) return <div className="st-note">{error || 'Loading…'}</div>

  const set = async (change: Partial<SharingSettings>) => {
    setError('')
    try { setSettings(await host<SharingSettings>('sharingSave', { ...settings, ...change })) }
    catch (e) { setError((e as Error).message) }
  }

  return (
    <>
      <div className="st-section st-section--first">The controls</div>
      <Segmented label="Free them after being left" value={settings.idleMinutes}
                 options={choices([2, 5, 15, 60], settings.idleMinutes, n => `${n} min`)}
                 onChange={v => void set({ idleMinutes: v })} />
      <Segmented label="Longest turn for an operator" value={settings.maxTurnMinutes}
                 options={choices([15, 30, 60, 0], settings.maxTurnMinutes, n => n ? `${n} min` : 'No limit')}
                 onChange={v => void set({ maxTurnMinutes: v })} />
      <Segmented label="Time to answer a request" value={settings.answerSeconds}
                 options={choices([15, 30, 60], settings.answerSeconds, n => `${n} s`)}
                 onChange={v => void set({ answerSeconds: v })} />
      <Toggle label="Only owners can pick up free controls" checked={settings.onlyOwnersTakeFree} onChange={v => void set({ onlyOwnersTakeFree: v })} />
      <div className="st-note">Operators then use the controls only when an owner hands them over.</div>

      <div className="st-section">Listeners</div>
      <Segmented label="Demodulators per person" value={settings.maxDemodsPerPerson}
                 options={choices([1, 2, 4, 8, 0], settings.maxDemodsPerPerson, n => n ? String(n) : 'No limit')}
                 onChange={v => void set({ maxDemodsPerPerson: v })} />
      <div className="st-note">Each one uses some of this computer. Owners have no limit.</div>
      <Toggle label="Show the radio's location only to people who sign in" checked={settings.locationNeedsSignIn} onChange={v => void set({ locationNeedsSignIn: v })} />

      <div className="st-section">This computer</div>
      <Toggle label="Require sign-in here too" checked={settings.requireSignInHere} onChange={v => void set({ requireSignInHere: v })} />
      <div className="st-note">Otherwise whoever uses this computer counts as the owner.</div>
      <div className="st-note">Changes apply within a few seconds. Sign-in and location changes reach open pages when they reload.</div>
      {error && <div className="login-error" role="alert">{error}</div>}
    </>
  )
}
