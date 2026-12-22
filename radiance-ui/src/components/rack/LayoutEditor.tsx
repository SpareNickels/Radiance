import { isOwner, useAuth } from '../../lib/auth'
import { useState } from 'react'
import { useLayoutStore, MAX_COLUMNS, editDirty } from '../../store/layoutStore'
import { MODULE_REGISTRY, MODULE_ROLES, EFFECT_LABEL } from '../../types/radio'
import { fs } from '../../lib/fs'
import { CAPABILITY_LABEL } from '../../backends/capabilities'

const mono = { fontFamily: 'var(--font-mono)' } as const
const sectionHead = {
  ...mono, fontSize: fs(9), letterSpacing: 2, color: 'var(--text-dim)',
  textTransform: 'uppercase' as const, padding: '10px 12px 4px',
}

/** Docked layout editor: a palette of modules (tap to add or remove) plus columns and saved layouts.
 *  Moving a module happens on the module itself, by its drag handle. */
export default function LayoutEditor() {
  const owner = useAuth(a => isOwner(a.me))
  const {
    layout, presets, viewport, editBase,
    setColumns, setColumnFit, addModule, removeModule, reset,
    save, cancel, savePreset, applyPreset, deletePreset,
    tabs, activeTab, renameTab, deleteTab,
  } = useLayoutStore()
  const tab = tabs.find(t => t.id === activeTab)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [name, setName] = useState('')
  const [confirming, setConfirming] = useState(false)

  // Derived from `layout` itself: calling the store's isPlaced() here hid the dependency from the
  // React Compiler, which then kept showing the old Add / Remove state.
  const placedIds = new Set(layout.columns.flatMap(c => c.slots.map(sl => sl.moduleId)))

  const dirty = editDirty({ tabs, activeTab, layout, editBase })
  const presetNames = Object.keys(presets).sort()

  return (
    <aside className="layout-editor">
      <div className="layout-editor-head">
        <span style={{ ...mono, fontSize: fs(10), letterSpacing: 2, color: 'var(--accent)' }}>EDIT LAYOUT</span>
        {dirty && <span style={{ ...mono, fontSize: fs(9), color: 'var(--accent-dim)' }}>● unsaved</span>}
      </div>

      <div className="layout-editor-body">
        <div className="le-hint">
          {viewport === 'phone'
            ? 'Modules are folded so they are easy to move. Drag one by its ⠿ handle.'
            : 'Drag a module by its ⠿ handle to move it, or ✕ to remove it. Tap below to add one.'}
          {' '}Switch tabs, add or rename them as you like: Save keeps every change, Cancel drops them all.
        </div>

        {/* This tab */}
        {tab && (
          <div className="le-row">
            <span style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', letterSpacing: 2, textTransform: 'uppercase' }}>Tab</span>
            <input className="le-input" aria-label="Tab name" defaultValue={tab.name} key={tab.id}
                   onBlur={e => { if (e.target.value.trim()) renameTab(tab.id, e.target.value); else e.target.value = tab.name }}
                   onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
            {confirmDelete ? (
              <>
                <button className="rack-tool-btn danger" onClick={() => { setConfirmDelete(false); deleteTab(tab.id) }}>Delete</button>
                <button className="rack-tool-btn" onClick={() => setConfirmDelete(false)}>Keep</button>
              </>
            ) : (
              <button className="rack-tool-btn" disabled={tabs.length <= 1} onClick={() => setConfirmDelete(true)}
                      title={tabs.length <= 1 ? 'The last tab cannot be deleted' : 'Delete this tab'}>Delete tab</button>
            )}
          </div>
        )}

        {/* Columns */}
        <div className="le-row">
          {MAX_COLUMNS[viewport] > 1 ? (
            <>
              <span style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', letterSpacing: 2, textTransform: 'uppercase' }}>Columns</span>
              <button className="rack-tool-btn" disabled={layout.columnCount <= 1} onClick={() => setColumns(layout.columnCount - 1)}>−</button>
              <span style={{ ...mono, fontSize: fs(11), color: 'var(--text-secondary)', minWidth: 14, textAlign: 'center' }}>
                {layout.columnCount}
              </span>
              <button className="rack-tool-btn" disabled={layout.columnCount >= MAX_COLUMNS[viewport]} onClick={() => setColumns(layout.columnCount + 1)}>+</button>
            </>
          ) : (
            <span style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', letterSpacing: 2, textTransform: 'uppercase' }}>One column</span>
          )}
          <button className="rack-tool-btn" style={{ marginLeft: 'auto' }} onClick={reset}
                  title="Replace the draft with the factory layout">Factory</button>
        </div>

        {/* Per-column behavior: scroll (as tall as its modules) or fixed (fits the screen) */}
        <div style={sectionHead}>Column height</div>
        <div className="le-col">
          {Array.from({ length: layout.columnCount }, (_, ci) => {
            const fit = layout.columns[ci]?.fit === 'fixed' ? 'fixed' : 'scroll'
            return (
              <div key={ci} className="le-item">
                <span className="le-name">{layout.columnCount > 1 ? `Column ${ci + 1}` : 'This column'}</span>
                <div className="st-seg">
                  <button className={`rack-tool-btn ${fit === 'scroll' ? 'active' : ''}`} onClick={() => setColumnFit(ci, 'scroll')}
                          title="The column is as tall as its modules and scrolls">Scroll</button>
                  <button className={`rack-tool-btn ${fit === 'fixed' ? 'active' : ''}`} onClick={() => setColumnFit(ci, 'fixed')}
                          title="The column fits the screen; the waterfall and scope share the space left">Fit screen</button>
                </div>
              </div>
            )
          })}
        </div>

        {/* Modules */}
        {MODULE_ROLES.map(role => (
          <div key={role}>
            <div style={sectionHead}>{role}</div>
            <div className="le-col">
              {MODULE_REGISTRY.filter(m => m.role === role && (owner || !m.ownerOnly)).map(m => {
                const placed = placedIds.has(m.id)
                return (
                  <button key={m.id} className={`le-module ${placed ? 'placed' : ''}`}
                          aria-pressed={placed} onClick={() => placed ? removeModule(m.id) : addModule(m.id)}>
                    <span className="le-check">{placed ? '✓' : ''}</span>
                    <span className="le-name">
                      {m.displayName}
                      {m.requires.length > 0 && <span className="le-tag" title="Shown only for radios that offer this">{m.requires.map(c => CAPABILITY_LABEL[c]).join(', ')}</span>}
                      {m.affects.length > 0 && <span className="le-effects">{m.affects.map(e => EFFECT_LABEL[e]).join(' · ')}</span>}
                    </span>
                    <span className="le-action">{placed ? 'Remove' : '+ Add'}</span>
                  </button>
                )
              })}
            </div>
          </div>
        ))}

        {/* Saved layouts */}
        <div style={sectionHead}>Saved layouts</div>
        <div className="le-row">
          <input className="le-input" placeholder="Name this layout" value={name}
                 onChange={e => setName(e.target.value)}
                 onKeyDown={e => { if (e.key === 'Enter' && name.trim()) { savePreset(name); setName('') } }} />
          <button className="rack-tool-btn" disabled={!name.trim()}
                  onClick={() => { savePreset(name); setName('') }}>Save</button>
        </div>
        {presetNames.length === 0 && <div className="le-empty" style={{ padding: '4px 12px' }}>None yet. Stored in this browser.</div>}
        <div className="le-col">
          {presetNames.map(n => (
            <div key={n} className="le-item">
              <span className="le-name">{n}</span>
              <button className="le-btn add" onClick={() => applyPreset(n)}>Load</button>
              <button className="le-btn danger" title="Delete" onClick={() => deletePreset(n)}>✕</button>
            </div>
          ))}
        </div>
      </div>

      {confirming ? (
        <div className="layout-editor-foot le-confirm">
          <span>Discard your changes?</span>
          <button className="rack-tool-btn" style={{ marginLeft: 'auto' }} onClick={() => setConfirming(false)}>Keep editing</button>
          <button className="rack-tool-btn danger" onClick={cancel}>Discard</button>
        </div>
      ) : (
        <div className="layout-editor-foot">
          <button className="rack-tool-btn" onClick={() => dirty ? setConfirming(true) : cancel()}>Cancel</button>
          <button className="rack-tool-btn active" style={{ marginLeft: 'auto' }} onClick={save}>Save</button>
        </div>
      )}
    </aside>
  )
}
