import { useEffect, useState } from 'react'
import { host, type KnownRadio } from '../lib/host'
import { gridToLatLon, latLonToGrid } from '../lib/location'
import { Switch } from '../components/ui/Controls'
import StartupSettings from './StartupSettings'
import type { ChoiceProfile, RadioProfile } from '../types/radio'

// What the owner says about each radio on this computer. It is drawn from what the radio reports, so it suits any make.

const blank = (option: string, choice: string): ChoiceProfile => ({ option, choice, label: null, hidden: false, noPower: false })

function Form({ radio, onSaved }: { radio: KnownRadio; onSaved: (all: KnownRadio[]) => void }) {
  const [draft, setDraft] = useState<RadioProfile>(() => radio.profile ?? { name: null, place: null, grid: null, choices: [] })
  const [note, setNote] = useState('')

  const edit = (change: Partial<RadioProfile>) => { setDraft(d => ({ ...d, ...change })); setNote('') }
  const choice = (option: string, value: string) => draft.choices.find(c => c.option === option && c.choice === value) ?? blank(option, value)
  const editChoice = (next: ChoiceProfile) =>
    edit({ choices: [...draft.choices.filter(c => c.option !== next.option || c.choice !== next.choice), next] })

  const sockets = radio.capabilities.options.filter(o => o.connector)
  const powered = radio.capabilities.options.filter(o => o.caution)
  const badGrid = !!draft.grid?.trim() && !/^[A-Ra-r]{2}\d{2}([A-Xa-x]{2})?$/.test(draft.grid.trim())
  const center = draft.grid && !badGrid ? gridToLatLon(draft.grid) : null

  function fromThisComputer() {
    const failed = () => setNote('The location was not available. Type a grid square instead.')
    if (!navigator.geolocation) { failed(); return }
    navigator.geolocation.getCurrentPosition(
      // Cut down to a grid square before it goes anywhere: the exact position is never kept.
      pos => edit({ grid: latLonToGrid(pos.coords.latitude, pos.coords.longitude).slice(0, 6) }),
      failed, { maximumAge: 600_000, timeout: 10_000 })
  }

  async function save() {
    try { onSaved(await host<KnownRadio[]>('radioSave', { id: radio.id, profile: draft })); setNote('Saved.') }
    catch (e) { setNote((e as Error).message) }
  }

  return (
    <>
      <div className="st-section">Name and place</div>
      <label className="st-row"><span className="st-label">Name</span>
        <input className="st-input" maxLength={40} placeholder={radio.capabilities.model} value={draft.name ?? ''} onChange={e => edit({ name: e.target.value })} />
      </label>
      <label className="st-row"><span className="st-label">City</span>
        <input className="st-input" maxLength={60} placeholder="New York" value={draft.place ?? ''} onChange={e => edit({ place: e.target.value })} />
      </label>
      <div className="st-row"><span className="st-label">Grid square</span>
        <input className="st-input" maxLength={6} placeholder="FN30" aria-label="Grid square" value={draft.grid ?? ''} onChange={e => edit({ grid: e.target.value })} />
        <button className="rack-tool-btn" onClick={fromThisComputer}>Use this computer</button>
      </div>
      {badGrid && <div className="login-error" role="alert">A grid square looks like FN30 or FN30as.</div>}
      <div className="st-note">
        {center && `Centered near ${center.lat.toFixed(1)}, ${center.lon.toFixed(1)}. `}
        Listeners can see the city and grid square. A grid square covers a few kilometers or more; it is never an address.
      </div>

      {sockets.map(o => (
        <div key={o.id}>
          <div className="st-section">{o.label} connectors</div>
          {(o.choices ?? []).map(value => {
            const c = choice(o.id, value)
            return (
              <div key={value} className="adm-socket">
                <div className="st-row">
                  <Switch checked={!c.hidden} label={`Offer ${value}`} onChange={on => editChoice({ ...c, hidden: !on })} />
                  <span className="st-label">{value}</span>
                  <input className="st-input" maxLength={30} placeholder="Label, e.g. Balcony loop" aria-label={`Label for ${value}`}
                         disabled={c.hidden} value={c.label ?? ''} onChange={e => editChoice({ ...c, label: e.target.value })} />
                </div>
                {powered.length > 0 && !c.hidden && (
                  <label className="adm-check">
                    <input type="checkbox" checked={c.noPower} onChange={e => editChoice({ ...c, noPower: e.target.checked })} />
                    Never power it (keeps {powered.map(p => p.label).join(', ')} off)
                  </label>
                )}
              </div>
            )
          })}
          <div className="st-note">Switch off the connectors with nothing plugged in.</div>
        </div>
      ))}

      <StartupSettings caps={radio.capabilities} choices={draft.choices} value={draft.startup ?? null} onChange={startup => edit({ startup })} />

      <div className="st-actions">
        <button className="rack-tool-btn" disabled={badGrid} onClick={() => void save()}>Save</button>
      </div>
      {note && <div className="st-note" role="status">{note}</div>}
    </>
  )
}

export default function RadioTab() {
  const [radios, setRadios] = useState<KnownRadio[] | null>(null)
  const [picked, setPicked] = useState('')
  const [error, setError] = useState('')
  const load = () => { setError(''); host<KnownRadio[]>('radios').then(setRadios, e => setError((e as Error).message)) }
  useEffect(() => { host<KnownRadio[]>('radios').then(setRadios, e => setError((e as Error).message)) }, [])
  if (!radios) return <div className="st-note">{error || 'Loading…'}</div>

  const radio = radios.find(r => r.id === picked) ?? radios[0]
  if (!radio) {
    return (
      <>
        <div className="st-note">Connect a radio once in Radiance and it appears here.</div>
        <div className="st-actions"><button className="rack-tool-btn" onClick={load}>Look again</button></div>
      </>
    )
  }
  return (
    <>
      <div className="st-section st-section--first">Radio</div>
      <div className="st-row">
        <select className="st-input" aria-label="Radio" value={radio.id} onChange={e => setPicked(e.target.value)}>
          {radios.map(r => <option key={r.id} value={r.id}>{r.profile?.name || r.capabilities.model} · {r.capabilities.serial}</option>)}
        </select>
      </div>
      {/* Keyed by the radio, so that choosing another starts from what is saved for that one. */}
      <Form key={radio.id} radio={radio} onSaved={setRadios} />
    </>
  )
}
