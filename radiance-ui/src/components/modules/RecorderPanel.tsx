import { useReceiverStore } from '../../store/receiverStore'
import { useModuleSetting } from '../../store/settingsStore'
import RackModule, { type ModuleOption } from '../rack/RackModule'
import { useRecorder, engine, BUFFER_CHOICES, TEMP_CLIP_ID, type ClipMeta } from '../../backends/recorder/recorder'
import { chipBtn, hint, label8 } from './modeStyles'
import { fs } from '../../lib/fs'
import { tuneTo } from '../../lib/radio'
import type { DemodMode } from '../../types/radio'

const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)' }
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const kb = (b: number) => b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} kB`

const OPTIONS: ModuleOption[] = [
  { key: 'buffer', label: 'Instant replay buffer', type: 'choice', default: '60',
    choices: BUFFER_CHOICES.map(n => [String(n), n < 120 ? `${n} seconds` : `${n / 60} minutes`] as [string, string]) },
  { key: 'armed', label: 'Keep the buffer running', type: 'toggle', default: true },
]

function Row({ c, live, playing }: { c: ClipMeta; live: boolean; playing: ReturnType<typeof useRecorder.getState>['playing'] }) {
    const mine = playing?.id === c.id
    return (
      <div style={{ padding: '4px 6px', marginTop: 4, background: '#0a0d0f', border: `1px solid ${mine ? 'var(--accent-dim)' : 'var(--border)'}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button style={{ ...chipBtn(mine && !playing.paused), padding: '3px 8px' }}
                  title={mine && !playing.paused ? 'Pause' : 'Play this clip. Live audio is muted while it plays'}
                  onClick={() => mine && !playing.paused ? engine.pause() : void engine.play(c.id)}>
            {mine && !playing.paused ? '❚❚' : '▶'}
          </button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ ...mono, fontSize: fs(10), color: mine ? 'var(--accent)' : 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</div>
            <div style={{ ...mono, fontSize: fs(8), color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {mmss(c.seconds)} · {kb(c.bytes)}{c.radio ? ` · ${c.radio}` : ''} · {new Date(c.createdAt).toLocaleDateString()}
            </div>
          </div>
          {c.freqHz > 0 && (
            <button style={{ ...chipBtn(false), padding: '3px 6px' }} disabled={!live} title="Tune to where this was recorded"
                    onClick={() => void tuneTo({ hz: c.freqHz, mode: c.mode as DemodMode })}>Tune</button>
          )}
          <button style={{ ...chipBtn(false), padding: '3px 6px' }} title="Download as a WAV file" onClick={() => void engine.exportWav(c.id)}>WAV</button>
          <button style={{ ...chipBtn(false), padding: '3px 6px', color: 'var(--text-dim)' }} title="Delete this clip" onClick={() => void engine.remove(c.id)}>✕</button>
        </div>
        {mine && <Scrub />}
      </div>
    )
}

/** The last minute of what you heard, clips you saved, and a replay that mutes the live audio until you go back. */
export default function RecorderPanel() {
  const live = useReceiverStore(s => s.backend === 'kiwi' && s.state.demods.length > 0)
  const { bufferSec, bufferedSec, level, recording, recSec, clips, playing, error } = useRecorder()
  const [armed] = useModuleSetting('RecorderPanel', 'armed', true)
  const replaying = playing !== null

  return (
    <RackModule moduleId="RecorderPanel" title="Recorder" options={OPTIONS}
                meta={<div className={`faceplate-led ${recording ? 'danger' : replaying ? '' : 'off'}`} />}>
      {replaying && (
        <div style={{ ...mono, fontSize: fs(10), color: 'var(--warn)', marginBottom: 8, padding: '6px 8px', border: '1px solid var(--warn)', background: '#14100a' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span>● REPLAY · live audio is muted</span>
            <button style={{ ...chipBtn(true), padding: '3px 10px' }} onClick={() => engine.stopPlayback()}>Back to live</button>
          </div>
          {playing.id === TEMP_CLIP_ID && <Scrub />}
        </div>
      )}

      {/* the buffer */}
      <div style={label8}>Last {bufferSec < 120 ? `${bufferSec} s` : `${bufferSec / 60} min`}{armed ? '' : ' · buffer off'}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <div style={{ flex: 1, height: 6, background: '#0a0d0f', border: '1px solid var(--border)', position: 'relative' }}
             title={`${Math.round(bufferedSec)} s of audio held in memory`}>
          <div style={{ width: `${Math.min(100, bufferedSec / bufferSec * 100)}%`, height: '100%', background: 'var(--accent-dim)' }} />
          <div style={{ position: 'absolute', right: 0, top: -1, bottom: -1, width: `${Math.round(level * 24)}%`, background: 'var(--accent)', opacity: 0.35 }} />
        </div>
        <span style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', minWidth: 44, textAlign: 'right' }}>{mmss(bufferedSec)}</span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <button style={{ ...chipBtn(false), padding: '7px 0' }} disabled={!live || !armed} title="Hear the last 15 seconds again. Live audio is muted until you go back"
                onClick={() => void engine.instantReplay(15)}>⟲ Replay 15 s</button>
        <button style={{ ...chipBtn(false), padding: '7px 0' }} disabled={!live || !armed} title="Keep the last 30 seconds as a clip"
                onClick={() => void engine.saveLast(30)}>⤓ Save 30 s</button>
        <button style={{ ...chipBtn(recording), padding: '7px 0', color: recording ? 'var(--danger, #ff5a4d)' : undefined, gridColumn: '1 / 3' }} disabled={!live || !armed}
                title={recording ? 'Stop and keep the recording' : 'Record from now on until you stop'}
                onClick={() => recording ? engine.stopRecording() : engine.startRecording()}>
          {recording ? `■ Stop · ${mmss(recSec)}` : '● Record'}
        </button>
      </div>

      {error && <div style={{ ...hint, color: 'var(--warn)', marginTop: 6 }}>{error}</div>}
      {!live && !clips.length && <div style={{ ...hint, marginTop: 8 }}>Connect to a receiver and press Listen. The recorder keeps the last minute of what you hear so you can go back to it.</div>}
      {live && armed && bufferedSec < 1 && <div style={{ ...hint, marginTop: 8 }}>Press Listen in the Tuner: the recorder holds what you hear.</div>}

      <div style={{ ...label8, marginTop: 12 }}>Clips{clips.length ? ` · ${clips.length}` : ''}</div>
      {clips.length === 0 && <div style={hint}>Saved clips are kept in this browser. Nothing is uploaded.</div>}
      {clips.map(c => <Row key={c.id} c={c} live={live} playing={playing} />)}
    </RackModule>
  )
}

/** A seek bar for what is playing. */
function Scrub() {
  const p = useRecorder(s => s.playing)
  if (!p) return null
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
      <span style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', minWidth: 30 }}>{mmss(p.pos)}</span>
      <div style={{ flex: 1, height: 10, background: '#0a0d0f', border: '1px solid var(--border)', cursor: 'pointer', position: 'relative' }}
           onClick={e => { const r = e.currentTarget.getBoundingClientRect(); engine.seek((e.clientX - r.left) / r.width) }}>
        <div style={{ width: `${p.dur ? p.pos / p.dur * 100 : 0}%`, height: '100%', background: 'var(--accent-dim)' }} />
      </div>
      <span style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', minWidth: 30, textAlign: 'right' }}>{mmss(p.dur)}</span>
      {p.paused && <button style={{ ...chipBtn(false), padding: '2px 8px' }} onClick={() => engine.resume()}>▶</button>}
    </div>
  )
}
