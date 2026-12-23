import { useState } from 'react'
import { useReceiverStore, selectRadio, selectOnWeb, type RadioInfo } from '../../store/receiverStore'
import { canRetune } from '../../lib/auth'
import { useControls } from '../../lib/controls'
import { gridToLatLon, latLonToGrid } from '../../lib/location'
import RackModule from '../rack/RackModule'
import { fs } from '../../lib/fs'
import type { ChoiceProfile, RadioProfile } from '../../types/radio'

// What the owner says about the radio on this computer. It is drawn from what the radio reports, so it suits any make.

const text: React.CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: fs(9), lineHeight: 1.5, color: 'var(--text-dim)' }
const field: React.CSSProperties = {
  background: '#0a0d0f', border: '1px solid var(--border)', borderRadius: 2, color: 'var(--text-primary)',
  fontFamily: 'var(--font-mono)', fontSize: fs(10), padding: '3px 6px', outline: 'none', flex: 1, minWidth: 0,
}
const heading: React.CSSProperties = { ...text, fontSize: fs(8), letterSpacing: 2, textTransform: 'uppercase', margin: '10px 0 4px' }
const button: React.CSSProperties = { ...text, color: 'var(--text-secondary)', background: '#0a0d0f', border: '1px solid var(--border)', padding: '3px 8px', cursor: 'pointer' }

const blank = (option: string, choice: string): ChoiceProfile => ({ option, choice, label: null, hidden: false, noPower: false })

function Form({ radio }: { radio: RadioInfo }) {
  const save = useReceiverStore(s => s.saveRadioProfile)
  const mayChange = canRetune()
  useControls(s => s.state)   // redraw when the controls change hands
  const [draft, setDraft] = useState<RadioProfile>(() => radio.profile ?? { name: null, place: null, grid: null, choices: [] })
  const [note, setNote] = useState('')

  const edit = (change: Partial<RadioProfile>) => { setDraft(d => ({ ...d, ...change })); setNote('') }
  const choice = (option: string, value: string) => draft.choices.find(c => c.option === option && c.choice === value) ?? blank(option, value)
  const editChoice = (next: ChoiceProfile) =>
    edit({ choices: [...draft.choices.filter(c => c.option !== next.option || c.choice !== next.choice), next] })

  const choiceOptions = radio.capabilities.options.filter(o => o.kind === 'Choice')
  const powered = radio.capabilities.options.filter(o => o.caution)
  const badGrid = !!draft.grid?.trim() && !/^[A-Ra-r]{2}\d{2}([A-Xa-x]{2})?$/.test(draft.grid.trim())

  function fromBrowser() {
    if (!navigator.geolocation) { setNote('This browser cannot share your location.'); return }
    navigator.geolocation.getCurrentPosition(
      // Cut down to a grid square before it goes anywhere: the exact position is never kept.
      pos => edit({ grid: latLonToGrid(pos.coords.latitude, pos.coords.longitude).slice(0, 6) }),
      () => setNote('Location was not shared. Type a grid square instead.'),
      { maximumAge: 600_000, timeout: 10_000 })
  }

  async function submit() {
    try { await save(draft); setNote('Saved.') }
    catch (e) { setNote(e instanceof Error ? e.message.replace(/^.*HubException: /, '') : String(e)) }
  }

  return (
    <>
      <div style={text}>{radio.capabilities.model} · {radio.serial}</div>

      <div className="ctrl-row" style={{ marginTop: 6 }}>
        <span className="ctrl-label">Name</span>
        <input style={field} maxLength={40} placeholder={radio.capabilities.model} value={draft.name ?? ''} onChange={e => edit({ name: e.target.value })} />
      </div>

      <div style={heading}>Where it is</div>
      <div style={{ ...text, marginBottom: 4 }}>Everyone who listens can see this. A grid square covers a few kilometers or more; it is never an address.</div>
      <div className="ctrl-row" style={{ marginBottom: 4 }}>
        <span className="ctrl-label">City</span>
        <input style={field} maxLength={60} placeholder="New York" value={draft.place ?? ''} onChange={e => edit({ place: e.target.value })} />
      </div>
      <div className="ctrl-row" style={{ marginBottom: 4 }}>
        <span className="ctrl-label">Grid square</span>
        <input style={field} maxLength={6} placeholder="FN30" value={draft.grid ?? ''} onChange={e => edit({ grid: e.target.value })} />
        <button style={button} onClick={fromBrowser} title="Work out the grid square from this device's location">Use mine</button>
      </div>
      {draft.grid && !badGrid && gridToLatLon(draft.grid) && (
        <div style={text}>Centered near {gridToLatLon(draft.grid)!.lat.toFixed(1)}, {gridToLatLon(draft.grid)!.lon.toFixed(1)}</div>
      )}
      {badGrid && <div style={{ ...text, color: 'var(--warn)' }}>A grid square looks like FN30 or FN30as.</div>}

      {choiceOptions.map(o => (
        <div key={o.id}>
          <div style={heading}>{o.label}</div>
          {(o.choices ?? []).map(value => {
            const c = choice(o.id, value)
            return (
              <div key={value} style={{ marginBottom: 6 }}>
                <div className="ctrl-row">
                  <input type="checkbox" checked={!c.hidden} title="Offer this one" aria-label={`Offer ${value}`}
                         onChange={e => editChoice({ ...c, hidden: !e.target.checked })} />
                  <span className="ctrl-label">{value}</span>
                  <input style={field} maxLength={30} placeholder="Label, e.g. Balcony loop" aria-label={`Label for ${value}`}
                         value={c.label ?? ''} onChange={e => editChoice({ ...c, label: e.target.value })} />
                </div>
                {powered.length > 0 && !c.hidden && (
                  <label style={{ ...text, display: 'flex', gap: 4, marginLeft: 20 }}>
                    <input type="checkbox" checked={c.noPower} onChange={e => editChoice({ ...c, noPower: e.target.checked })} />
                    Never power it (keeps {powered.map(p => p.label).join(', ')} off)
                  </label>
                )}
              </div>
            )
          })}
        </div>
      ))}

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}>
        <button style={{ ...button, opacity: mayChange && !badGrid ? 1 : 0.4 }} disabled={!mayChange || badGrid} onClick={() => void submit()}>Save</button>
        <span style={text} role="status">{mayChange ? note : 'Take the controls to change the setup.'}</span>
      </div>
    </>
  )
}

export default function RadioSetup() {
  const radio = useReceiverStore(selectRadio)
  const onWeb = useReceiverStore(selectOnWeb)
  return (
    <RackModule moduleId="RadioSetup" title="Radio Setup" titleStyle="brushedaluminum">
      {/* Keyed by the radio, so that connecting another starts from what is saved for that one. */}
      {radio && !onWeb
        ? <Form key={`${radio.backend}:${radio.serial}`} radio={radio} />
        : <div style={text}>Connect the radio on this computer to set it up.</div>}
    </RackModule>
  )
}
