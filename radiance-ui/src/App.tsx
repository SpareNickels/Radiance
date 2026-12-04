import { useEffect, useState } from 'react'
import { useLayoutStore } from './store/layoutStore'
import { useReceiverStore, selectStatus } from './store/receiverStore'
import { MODULE_REGISTRY, type ModuleCategory } from './types/radio'
import RackFrame from './components/rack/RackFrame'

export default function App() {
  const [libraryOpen, setLibraryOpen] = useState(false)
  const { isLocked, toggleLock, setColumns, layout, reset, addModule, isPlaced } = useLayoutStore()
  const status = useReceiverStore(selectStatus)

  // Auto-connect on mount
  const start = useReceiverStore(s => s.start)
  useEffect(() => { start() }, [start])

  const categories = [...new Set(MODULE_REGISTRY.map(m => m.category))] as ModuleCategory[]

  return (
    <div className="flex flex-col overflow-hidden app-root" style={{ background: 'var(--bg-base)' }}>

      {/* Top bar */}
      <header className="flex items-center gap-3 px-4 flex-shrink-0"
              style={{ height: 42, background: '#0b1215', borderBottom: '1px solid var(--border)', zIndex: 20 }}>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, letterSpacing: 4, color: 'var(--text-primary)' }}>
          RADIANCE
        </span>
        <span className="hide-mobile" style={{
          fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: 2,
          color: 'var(--accent-dim)', border: '1px solid var(--border)',
          padding: '2px 6px', borderRadius: 2
        }}>
          RSPdx-R2
        </span>

        {/* Connection indicator */}
        <div className="flex items-center gap-2" style={{ marginLeft: 8 }}>
          <div className={`faceplate-led ${
            status === 'Receiving'    ? '' :
            status === 'Connected'    ? 'warn' :
            status === 'Reconnecting' ? 'warn' : 'off'
          }`} />
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--text-dim)', letterSpacing: 1 }}>
            {status.toUpperCase()}
          </span>
        </div>

        <div className="flex items-center gap-2 ml-auto hide-mobile">
          {!isLocked && (
            <div className="flex items-center gap-2">
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--text-dim)', letterSpacing: 1 }}>
                COLS
              </span>
              <button className="rack-tool-btn" onClick={() => setColumns(layout.columnCount - 1)}>−</button>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-secondary)', minWidth: 12, textAlign: 'center' }}>
                {layout.columnCount}
              </span>
              <button className="rack-tool-btn" onClick={() => setColumns(layout.columnCount + 1)}>+</button>
              <button className="rack-tool-btn" onClick={reset}>Reset</button>
            </div>
          )}

          <button className={`rack-tool-btn ${libraryOpen ? 'active' : ''}`}
                  onClick={() => setLibraryOpen(o => !o)}>
            ⊞ Library
          </button>

          <button className={`rack-tool-btn ${!isLocked ? 'active' : ''}`}
                  onClick={toggleLock}>
            {isLocked ? '🔒 Locked' : '🔓 Editing'}
          </button>
        </div>
      </header>

      {/* Body */}
      <div className="flex-1 min-h-0 relative flex flex-col">
        <RackFrame />

        {/* Library overlay */}
        {libraryOpen && (
          <>
            <div className="absolute inset-0 z-30"
                 style={{ background: 'rgba(0,0,0,0.4)' }}
                 onClick={() => setLibraryOpen(false)} />

            <aside className="absolute top-0 right-0 bottom-0 flex flex-col z-40"
                   style={{ width: 240, background: '#0d1318', borderLeft: '1px solid var(--border-bright)', boxShadow: '-4px 0 20px rgba(0,0,0,0.5)' }}>
              <div className="flex items-center justify-between flex-shrink-0 px-3"
                   style={{ height: 42, borderBottom: '1px solid var(--border)' }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: 2, color: 'var(--text-dim)' }}>
                  MODULE LIBRARY
                </span>
                <button className="rack-tool-btn" onClick={() => setLibraryOpen(false)}>✕</button>
              </div>

              <div className="flex-1 overflow-y-auto pb-3">
                {categories.map(cat => {
                  const mods = MODULE_REGISTRY.filter(m => m.category === cat && !isPlaced(m.id))
                  if (mods.length === 0) return null
                  return (
                    <div key={cat}>
                      <div style={{
                        fontFamily: 'var(--font-mono)', fontSize: 8, letterSpacing: 2,
                        color: 'var(--text-dim)', padding: '8px 12px 4px',
                        textTransform: 'uppercase', borderBottom: '1px solid var(--border)'
                      }}>
                        {cat}
                      </div>
                      {mods.map(m => (
                        <div key={m.id}
                             className="flex items-center justify-between px-3 py-2 cursor-pointer"
                             style={{ borderBottom: '1px solid var(--border)' }}
                             onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.03)')}
                             onMouseLeave={e => (e.currentTarget.style.background = '')}
                             onClick={() => { addModule(m.id, 0); setLibraryOpen(false) }}>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-primary)' }}>
                            {m.displayName}
                          </span>
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--accent-dim)' }}>
                            + Add
                          </span>
                        </div>
                      ))}
                    </div>
                  )
                })}
                {MODULE_REGISTRY.every(m => isPlaced(m.id)) && (
                  <div style={{ padding: 16, textAlign: 'center', fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--text-dim)' }}>
                    All modules placed
                  </div>
                )}
              </div>
            </aside>
          </>
        )}
      </div>
    </div>
  )
}