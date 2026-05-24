import { useState, useEffect } from 'react'
import {
  useReceiverStore,
  selectHardware,
  selectActiveDemod,
} from '../../store/receiverStore'
import { type MemoryChannel, channelFromState, formatHz } from '../../types/radio'
import RackModule from '../rack/RackModule'
import VfdScreen from '../rack/VfdScreen'

const STORAGE_KEY   = 'radiance.memories'
const CHANNEL_COUNT = 20

function loadChannels(): (MemoryChannel | null)[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return JSON.parse(raw)
  } catch { /* ignore */ }
  return Array(CHANNEL_COUNT).fill(null)
}

function saveChannels(channels: (MemoryChannel | null)[]) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(channels)) } catch { /* ignore */ }
}

const btnStyle: React.CSSProperties = {
  background: 'linear-gradient(180deg, #1a2830 0%, #0e1820 100%)',
  borderTop: '1px solid #2a3a47', borderLeft: '1px solid #2a3a47',
  borderRight: '1px solid #0a1418', borderBottom: '1px solid #0a1418',
  borderRadius: 3, cursor: 'pointer',
  fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: 1,
  padding: '3px 10px', color: 'var(--text-secondary)',
}

export default function MemoryPanel() {
  const hardware       = useReceiverStore(selectHardware)
  const activeDemod    = useReceiverStore(selectActiveDemod)
  const state          = useReceiverStore(s => s.state)
  const createDemod    = useReceiverStore(s => s.createDemod)
  const updateDemod    = useReceiverStore(s => s.updateDemod)
  const setHwCenter    = useReceiverStore(s => s.setHwCenter)
  const setGain        = useReceiverStore(s => s.setGain)
  const setAntenna     = useReceiverStore(s => s.setAntenna)
  const setSquelch     = useReceiverStore(s => s.setSquelch)

  const [channels,     setChannels]     = useState<(MemoryChannel | null)[]>(loadChannels)
  const [activeIndex,  setActiveIndex]  = useState<number | null>(null)
  const [selectedSlot, setSelectedSlot] = useState(0)
  const [writeLabel,   setWriteLabel]   = useState('')

  useEffect(() => { saveChannels(channels) }, [channels])

  async function recall(idx: number) {
    const ch = channels[idx]
    if (!ch) { setSelectedSlot(idx); return }

    setActiveIndex(idx)

    // Restore hardware settings
    await setGain(ch.gainDb, ch.agcEnabled)
    await setAntenna(ch.antenna)

    // If the channel frequency is outside the current span, retune hardware first
    if (ch.frequencyHz < hardware.spanLowHz || ch.frequencyHz > hardware.spanHighHz)
      await setHwCenter(ch.frequencyHz)

    // Create or update a demod at the recalled frequency
    if (activeDemod) {
      await updateDemod(activeDemod.id, ch.frequencyHz, ch.mode, ch.filterLowHz, ch.filterHighHz)
      await setSquelch(activeDemod.id, ch.squelchDb, ch.squelchEnabled)
    } else {
      const id = await createDemod(ch.frequencyHz, ch.mode, ch.filterLowHz, ch.filterHighHz)
      if (id) await setSquelch(id, ch.squelchDb, ch.squelchEnabled)
    }
  }

  function write() {
    if (!activeDemod) return   // nothing to snapshot without an active demod
    const label = writeLabel.trim().toUpperCase() || `CH${selectedSlot.toString().padStart(2, '0')}`
    const ch    = channelFromState(selectedSlot, label, state, activeDemod)
    const next  = [...channels]
    next[selectedSlot] = ch
    setChannels(next)
    setWriteLabel('')
  }

  function clear() {
    const next = [...channels]
    next[selectedSlot] = null
    setChannels(next)
    if (activeIndex === selectedSlot) setActiveIndex(null)
  }

  const activeChannel = activeIndex !== null ? channels[activeIndex] : null

  return (
    <RackModule
      moduleId="MemoryPanel"
      title="Memory Channels"
      titleStyle="brushedaluminum"
      meta={
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--text-secondary)' }}>
          {activeChannel?.label ?? '——'}
        </span>
      }
    >
      <VfdScreen
        palette="green"
        maxHeight={260}
        header={
          <>
            <span style={{ minWidth: 18 }}>CH</span>
            <span style={{ flex: 1, paddingLeft: 6 }}>LABEL</span>
            <span style={{ width: 110, textAlign: 'right' }}>FREQ</span>
            <span style={{ width: 36, textAlign: 'right' }}>MODE</span>
          </>
        }
      >
        {channels.map((ch, i) => {
          const isActive   = activeIndex === i
          const isSelected = selectedSlot === i

          return (
            <div
              key={i}
              className={`vfd-row-hover vfd-divider ${isActive ? 'vfd-row-active' : ''}`}
              style={{
                display: 'flex', alignItems: 'center', gap: 6,
                padding: '3px 6px', minHeight: 22, cursor: 'pointer',
                outline: isSelected && !isActive ? '1px solid var(--vfd-dim)' : 'none',
                outlineOffset: -1,
              }}
              onClick={() => recall(i)}
            >
              <span className="vfd-text-dim" style={{ minWidth: 18, fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: 1 }}>
                {i.toString().padStart(2, '0')}
              </span>

              {ch ? (
                <>
                  <span className="vfd-text-primary" style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 11, letterSpacing: 1, display: 'flex', alignItems: 'center', gap: 4 }}>
                    {isActive && <span className="vfd-cursor">▶</span>}
                    {ch.label}
                  </span>
                  <span className="vfd-text-secondary" style={{ width: 110, textAlign: 'right', fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: 0.5 }}>
                    {formatHz(ch.frequencyHz)}
                  </span>
                  <span className="vfd-text-dim" style={{ width: 36, textAlign: 'right', fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: 1 }}>
                    {ch.mode}
                  </span>
                </>
              ) : (
                <span className="vfd-text-ghost" style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: 3 }}>
                  - - - - - - - - -
                </span>
              )}
            </div>
          )
        })}
      </VfdScreen>

      {/* Controls */}
      <div style={{ marginTop: 8 }}>
        <div className="ctrl-row" style={{ marginBottom: 6 }}>
          <span className="ctrl-label">Label</span>
          <input
            type="text"
            value={writeLabel}
            maxLength={8}
            placeholder="e.g. ATIS"
            onChange={e => setWriteLabel(e.target.value)}
            style={{
              flex: 1, background: '#0a0d0f', border: '1px solid var(--border)',
              borderRadius: 2, color: 'var(--text-primary)',
              fontFamily: 'var(--font-mono)', fontSize: 10, padding: '2px 6px', outline: 'none',
            }}
          />
        </div>

        {/* Write button dims when no demod is active — nothing to snapshot */}
        {!activeDemod && (
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--text-dim)', marginBottom: 6 }}>
            Select a demodulator to write a channel
          </div>
        )}

        {/* Slot selector */}
        <div className="ctrl-row" style={{ alignItems: 'flex-start' }}>
          <span className="ctrl-label" style={{ paddingTop: 4 }}>Channel</span>
          <div style={{ flex: 1, display: 'flex', flexWrap: 'wrap', gap: 2 }}>
            {channels.map((ch, i) => (
              <button
                key={i}
                onClick={() => setSelectedSlot(i)}
                style={{
                  ...btnStyle,
                  padding: '2px 5px', fontSize: 9,
                  color: selectedSlot === i ? 'var(--accent)' :
                         ch !== null       ? 'var(--text-secondary)' : 'var(--text-dim)',
                  borderColor: selectedSlot === i ? 'var(--accent-dim)' : undefined,
                }}
              >
                {i.toString().padStart(2, '0')}
              </button>
            ))}
          </div>
        </div>

        <div className="ctrl-row" style={{ marginTop: 6, gap: 4 }}>
          <button
            style={{ ...btnStyle, flex: 1, opacity: activeDemod ? 1 : 0.4, cursor: activeDemod ? 'pointer' : 'default' }}
            onClick={write}
            disabled={!activeDemod}
          >
            ✦ Write
          </button>
          <button style={btnStyle} onClick={clear}>
            ✕ Clear
          </button>
        </div>
      </div>
    </RackModule>
  )
}