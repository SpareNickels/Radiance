import { useMemo, useState } from 'react'
import { useKiwiDetails } from '../../backends/kiwi/kiwiDetails'
import { useReceiverStore, selectActiveDemod } from '../../store/receiverStore'
import { useMemories, memoriesFor, useRadioKey, type Memory } from '../../store/memoryStore'
import { bandAt } from '../../lib/bands'
import { tuneTo } from '../../lib/radio'
import RackModule from '../rack/RackModule'
import VfdScreen from '../rack/VfdScreen'
import PixelText from '../ui/PixelText'
import ScrollPixelText from '../ui/ScrollPixelText'
import { fs } from '../../lib/fs'
import { useModuleSetting } from '../../store/settingsStore'

const btnStyle: React.CSSProperties = {
  background: 'linear-gradient(180deg, #1a2830 0%, #0e1820 100%)',
  borderTop: '1px solid #2a3a47', borderLeft: '1px solid #2a3a47',
  borderRight: '1px solid #0a1418', borderBottom: '1px solid #0a1418',
  borderRadius: 3, cursor: 'pointer',
  fontFamily: 'var(--font-mono)', fontSize: fs(9), letterSpacing: 1,
  padding: '3px 10px', color: 'var(--text-secondary)',
}
const tabBtn = (on: boolean, disabled = false): React.CSSProperties => ({
  ...btnStyle, flex: 1, textAlign: 'center', padding: '4px 6px',
  color: on ? 'var(--accent)' : 'var(--text-dim)', borderColor: on ? 'var(--accent-dim)' : undefined,
  opacity: disabled ? 0.4 : 1, cursor: disabled ? 'default' : 'pointer',
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
})

type Scope = 'global' | 'radio'

const fmtMHz = (hz: number) => (hz / 1e6).toFixed(hz % 1000 === 0 ? 3 : 4)

/** Saved frequencies. Global ones work on any receiver; per-radio ones are tied to one receiver and remember its view. */
export default function MemoryPanel() {
  const demod     = useReceiverStore(selectActiveDemod)
  const backend   = useReceiverStore(s => s.backend)
  const kiwiHost  = useReceiverStore(s => s.kiwiHost)
  const zoom      = useReceiverStore(s => s.kiwiZoom)
  const viewHz    = useReceiverStore(s => s.state.view.viewCenterHz)
  const setView   = useReceiverStore(s => s.kiwiSetView)
  const radio     = useRadioKey()
  const fixedSlice = useKiwiDetails(s => s.details.zoomMax === 0)   // OpenWebRX: no zoom to remember; recalling switches band instead

  const [scopeSel, setScopeSel] = useSetScope()
  // A radio-scope list only exists while connected to that radio.
  const scope: Scope = scopeSel === 'radio' && radio ? 'radio' : 'global'
  const key = scope === 'radio' ? radio! : 'global'

  const store  = useMemories()
  const items  = useMemo(() => memoriesFor(store, key), [store, key])
  const [terminal] = useModuleSetting('MemoryPanel', 'terminal', true)
  const [label, setLabel] = useState('')
  const [note, setNote]   = useState('')
  const live = !!demod

  const current = (m: Memory) => !!demod && Math.abs(demod.frequencyHz - m.hz) < 1 && demod.mode === m.mode

  async function recall(m: Memory) {
    if (!live) return
    await tuneTo({ hz: m.hz, mode: m.mode, lowHz: m.lowHz, highHz: m.highHz })
    if (backend === 'kiwi' && !fixedSlice && m.zoom !== undefined) setView(m.zoom, m.viewHz ?? m.hz)
  }

  function save() {
    if (!demod) return
    const band = bandAt(demod.frequencyHz / 1000)
    const m: Omit<Memory, 'id' | 'created'> = {
      label: label.trim() || (band ? `${band.name} ${fmtMHz(demod.frequencyHz)}` : `${fmtMHz(demod.frequencyHz)} MHz`),
      hz: demod.frequencyHz, mode: demod.mode, lowHz: demod.filterLowHz, highHz: demod.filterHighHz,
      note: note.trim() || undefined,
      ...(scope === 'radio' && backend === 'kiwi' && !fixedSlice ? { zoom, viewHz } : {}),
    }
    store.add(key, m, scope === 'radio' ? kiwiHost ?? undefined : undefined)
    setLabel(''); setNote('')
  }

  const sorted = useMemo(() => [...items].sort((a, b) => a.hz - b.hz), [items])

  return (
    <RackModule
      moduleId="MemoryPanel"
      title="Memory"
      options={[{ key: 'terminal', label: 'Terminal look', type: 'toggle', default: true }]}
      titleStyle="brushedaluminum"
      meta={<span>{items.length} {scope === 'global' ? 'global' : 'this radio'}</span>}
    >
      <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
        <button style={tabBtn(scope === 'global')} onClick={() => setScopeSel('global')}
                title="Frequencies that work on any receiver">Global</button>
        <button style={tabBtn(scope === 'radio', !radio)} disabled={!radio} onClick={() => setScopeSel('radio')}
                title={radio ? `Saved for ${radio} only, including its zoom and view` : 'Connect to a receiver to use its own memories'}>
          {radio ? kiwiHost : 'This radio'}
        </button>
      </div>

      <VfdScreen
        palette="green"
        terminal={terminal}
        maxHeight={240}
        header={
          terminal ? (
            <>
              <span style={{ flex: 1 }}><PixelText text="LABEL" cell={1.5} /></span>
              <PixelText text="MHZ  MODE" cell={1.5} />
              <span style={{ width: 20 }} />
            </>
          ) : (
          <>
            <span style={{ flex: 1 }}>LABEL</span>
            <span style={{ width: 84, textAlign: 'right' }}>MHZ</span>
            <span style={{ width: 40, textAlign: 'right' }}>MODE</span>
            <span style={{ width: 20 }} />
          </>)
        }
      >
        {sorted.length === 0 && (
          <div className="vfd-text-dim" style={{ padding: '8px 6px' }}>
            {terminal ? <PixelText text={scope === 'global' ? '> NOTHING SAVED' : '> NO MEMORIES YET'} />
              : scope === 'global' ? 'Nothing saved. Tune somewhere and press Save.' : 'No memories for this receiver yet.'}
          </div>
        )}
        {sorted.map(m => (
          <div key={m.id} className={`vfd-row-hover vfd-divider ${current(m) ? 'vfd-row-active' : ''}`}
               title={[m.note, live ? 'Click to tune' : 'Connect to a receiver to tune'].filter(Boolean).join(' — ')}
               style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 6px', minHeight: 22, cursor: live ? 'pointer' : 'default', opacity: live ? 1 : 0.6 }}
               onClick={() => void recall(m)}>
            {terminal ? (<>
              <ScrollPixelText text={`${current(m) ? '>' : ' '} ${m.label}`} />
              <PixelText text={`${fmtMHz(m.hz)} ${m.mode.padEnd(3)}`} />
            </>) : (<>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {m.label}{m.zoom !== undefined && <span style={{ opacity: 0.6 }}> {'⌕'}{m.zoom}</span>}
              </span>
              <span style={{ width: 84, textAlign: 'right' }}>{fmtMHz(m.hz)}</span>
              <span style={{ width: 40, textAlign: 'right' }}>{m.mode}</span>
            </>)}
            <button style={{ width: 20, background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', opacity: 0.6, padding: 0 }}
                    title="Delete" onClick={e => { e.stopPropagation(); store.remove(key, m.id) }}>✕</button>
          </div>
        ))}
        {terminal && <div className="vfd-text-secondary" style={{ padding: '4px 6px', display: 'flex', alignItems: 'center', gap: 4 }}>
          <PixelText text={`${scope === 'global' ? '~' : kiwiHost}$`} />
          <span className="vfd-cursor" style={{ width: 8, height: 14, background: 'currentColor', boxShadow: '0 0 6px currentColor' }} />
        </div>}
      </VfdScreen>

      <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <input className="ctrl-input" value={label} placeholder="Label (optional)" maxLength={40}
               onChange={e => setLabel(e.target.value)} onKeyDown={e => e.key === 'Enter' && save()}
               style={{ width: '100%', boxSizing: 'border-box' }} />
        <input className="ctrl-input" value={note} placeholder="Note (optional)" maxLength={120}
               onChange={e => setNote(e.target.value)} onKeyDown={e => e.key === 'Enter' && save()}
               style={{ width: '100%', boxSizing: 'border-box' }} />
        <button style={{ ...btnStyle, opacity: live ? 1 : 0.4, cursor: live ? 'pointer' : 'default' }} disabled={!live} onClick={save}>
          ✦ Save {demod ? `${fmtMHz(demod.frequencyHz)} ${demod.mode}` : 'current frequency'} to {scope === 'global' ? 'global' : kiwiHost}
        </button>
      </div>
    </RackModule>
  )
}

// Which scope tab the user last picked (persisted per module in the settings store).
function useSetScope(): [Scope, (s: Scope) => void] {
  const [v, set] = useModuleSetting<Scope>('MemoryPanel', 'scope', 'global')
  return [v, set]
}
