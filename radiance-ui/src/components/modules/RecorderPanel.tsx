import { useReceiverStore } from '../../store/receiverStore'
import { useModuleSetting } from '../../store/settingsStore'
import { useState } from 'react'
import RackModule, { type ModuleOption } from '../rack/RackModule'
import { useRecorder, engine, clipDescription, clipStem, BUFFER_CHOICES, TEMP_CLIP_ID, type ClipMeta } from '../../backends/recorder/recorder'
import { chipBtn, hint, label8 } from './modeStyles'
import { fs } from '../../lib/fs'
import { tuneTo } from '../../lib/radio'
import type { DemodMode } from '../../types/radio'

const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)' }
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const kb = (b: number) => b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} kB`

const OPTIONS: ModuleOption[] = [
  { key: 'buffer', label: 'Instant replay buffer', type: 'choice', default: '300',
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
            <div style={{ ...mono, fontSize: fs(10), color: mine ? 'var(--accent)' : 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={clipStem(c)}>{clipStem(c)}</div>
            <div title={clipDescription(c)} style={{ ...mono, fontSize: fs(8), color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {mmss(c.seconds)} · {kb(c.bytes)}{c.radio ? ` · ${c.radio}` : ''} · {new Date(c.startedAt ?? c.createdAt).toISOString().slice(5, 16).replace('T', ' ')}Z{c.retunes?.length ? ' · retuned' : ''}
            </div>
          </div>
          {c.freqHz > 0 && (
            <button style={{ ...chipBtn(false), padding: '3px 6px' }} disabled={!live} title="Tune to where this was recorded"
                    onClick={() => void tuneTo({ hz: c.freqHz, mode: c.mode as DemodMode })}>Tune</button>
          )}
          <button style={{ ...chipBtn(false), padding: '3px 6px' }} title="Download as a WAV file" onClick={() => void engine.exportWav(c.id)}>WAV</button>
          <button style={{ ...chipBtn(false), padding: '3px 6px', color: 'var(--text-dim)' }} title="Delete this clip" onClick={() => void engine.remove(c.id)}>✕</button>
        </div>
      </div>
    )
}

/** The last minute of what you heard, clips you saved, and a replay that mutes the live audio until you go back. */
export default function RecorderPanel() {
  const live = useReceiverStore(s => s.backend === 'kiwi' && s.state.demods.length > 0)
  const { bufferSec, bufferedSec, recording, recSec, clips, playing, error } = useRecorder()
  const [armed] = useModuleSetting('RecorderPanel', 'armed', true)
  const replaying = playing !== null

  return (
    <RackModule moduleId="RecorderPanel" title="Recorder" options={OPTIONS}
                meta={<div className={`faceplate-led ${recording ? 'danger' : replaying ? '' : 'off'}`} />}>
      {replaying && (
        <div style={{ ...mono, fontSize: fs(10), color: 'var(--warn)', marginBottom: 8, padding: '6px 8px', border: '1px solid var(--warn)', background: '#14100a' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span>● {playing.id === TEMP_CLIP_ID ? 'REPLAY' : 'CLIP'} · live audio is muted</span>
            <button style={{ ...chipBtn(true), padding: '3px 10px' }} onClick={() => engine.stopPlayback()}>Back to live</button>
          </div>
          <Scrub />
          <Transport />
        </div>
      )}

      {/* the buffer: where "now" is, how far back the replay started, and where the playhead is in it */}
      <div style={label8}>Last {bufferSec < 120 ? `${bufferSec} s` : `${bufferSec / 60} min`}{armed ? '' : ' · buffer off'}</div>
      <Timeline enabled={live && armed} />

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
    </div>
  )
}

const fmtAgo = (s: number) => s < 100 ? `${Math.round(s)} s` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const SPEEDS = [0.5, 0.75, 1, 1.5, 2]

/** Play/pause, skip, speed, and keeping what you are replaying. */
function Transport() {
  const p = useRecorder(s => s.playing)
  const speed = useRecorder(s => s.speed)
  const clock = useRecorder(s => s.clock)
  if (!p) return null
  const temp = p.id === TEMP_CLIP_ID
  const btn: React.CSSProperties = { ...chipBtn(false), padding: '4px 8px' }
  const behind = temp && p.from !== undefined ? clock - (p.from + p.pos) : null
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
        <button style={btn} title="Back to the start" onClick={() => engine.seekTo(0)}>⏮</button>
        <button style={btn} title="Back 5 seconds" onClick={() => engine.skip(-5)}>−5</button>
        <button style={{ ...chipBtn(!p.paused), padding: '4px 12px' }} title={p.paused ? 'Play' : 'Pause'}
                onClick={() => p.paused ? engine.resume() : engine.pause()}>{p.paused ? '▶' : '❚❚'}</button>
        <button style={btn} title="Forward 5 seconds" onClick={() => engine.skip(5)}>+5</button>
        <button style={btn} title="Playback speed (the pitch follows the speed)"
                onClick={() => engine.setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}>{speed}×</button>
        {temp && <button style={{ ...btn, marginLeft: 'auto' }} title="Keep this replay as a clip" onClick={() => void engine.saveSnippet()}>⤓ Keep</button>}
      </div>
      {behind !== null && <div style={{ fontSize: fs(9), color: 'var(--text-dim)', marginTop: 4 }}>
        {behind < 1 ? 'Caught up with live' : `${fmtAgo(behind)} behind live`}
      </div>}
    </div>
  )
}

/** The rolling buffer as a strip: now on the right, older audio to the left, loudness drawn in it. A replay shows as a
 *  highlighted span with a playhead; both slide left as time passes. Click to replay from that point. */
function Timeline({ enabled }: { enabled: boolean }) {
  const { bufferSec, bufferedSec, clock, env, playing } = useRecorder()
  const [hover, setHover] = useState<number | null>(null)
  const W = 600, H = 34
  const x = (t: number) => (1 - (clock - t) / bufferSec) * W
  const clampX = (v: number) => Math.max(0, Math.min(W, v))

  // loudness, grouped so a long buffer is still a few hundred bars
  const g = Math.max(1, Math.ceil(env.length / 160)), bars: string[] = []
  for (let i = 0; i < env.length; i += g) {
    let m = 0; for (let j = i; j < Math.min(env.length, i + g); j++) if (env[j] > m) m = env[j]
    const t1 = clock - (env.length - 1 - i) * 0.25, t0 = t1 - 0.25 * g
    const h = Math.max(1, Math.sqrt(Math.min(1, m * 1.6)) * (H - 6))
    const x0 = clampX(x(t0)), x1 = clampX(x(t1))
    if (x1 > x0) bars.push(`M${x0.toFixed(1)} ${H - 2}h${(x1 - x0).toFixed(1)}v${-h.toFixed(1)}h${-(x1 - x0).toFixed(1)}z`)
  }
  const sn = playing?.from !== undefined ? { a: x(playing.from), b: x(playing.from + playing.dur), head: x(playing.from + playing.pos) } : null

  const secAt = (e: React.MouseEvent<HTMLDivElement>) => { const r = e.currentTarget.getBoundingClientRect(); return (1 - (e.clientX - r.left) / r.width) * bufferSec }
  const click = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!enabled) return
    const ago = secAt(e)
    if (ago > bufferedSec) return
    const t = clock - ago
    if (playing?.from !== undefined && t >= playing.from && t <= playing.from + playing.dur) engine.seekTo(t - playing.from)   // inside the replay: seek in it
    else void engine.instantReplay(Math.max(1, ago))                                                                          // anywhere else: replay from there to now
  }
  const tick = (f: number): React.CSSProperties => ({ position: 'absolute', left: `${f * 100}%`, top: 0, bottom: 0, width: 1, background: '#1d2a30' })
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ position: 'relative', height: H, background: '#0a0d0f', border: '1px solid var(--border)', cursor: enabled && bufferedSec > 1 ? 'pointer' : 'default', overflow: 'hidden' }}
           title={enabled ? 'Click anywhere to replay from that point up to now' : undefined}
           onClick={click} onMouseMove={e => setHover(secAt(e))} onMouseLeave={() => setHover(null)}>
        {[0.25, 0.5, 0.75].map(f => <div key={f} style={tick(f)} />)}
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height="100%" style={{ position: 'absolute', inset: 0, display: 'block' }}>
          <path d={bars.join('')} fill="var(--accent-dim)" />
          {sn && <>
            <rect x={clampX(sn.a)} y={0} width={Math.max(0, clampX(sn.b) - clampX(sn.a))} height={H} fill="var(--warn)" opacity={0.2} />
            {sn.a >= 0 && <rect x={sn.a - 1} y={0} width={2} height={H} fill="var(--warn)" />}
            {sn.b <= W && <rect x={sn.b - 1} y={0} width={2} height={H} fill="var(--warn)" opacity={0.6} />}
            {sn.head >= 0 && sn.head <= W && <rect x={sn.head - 1.5} y={0} width={3} height={H} fill="#fff" />}
          </>}
        </svg>
        {hover !== null && enabled && hover <= bufferedSec && (
          <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${(1 - hover / bufferSec) * 100}%`, width: 1, background: 'var(--accent)', pointerEvents: 'none' }} />
        )}
        <div style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 2, background: 'var(--accent)' }} />
      </div>
      <div style={{ ...mono, display: 'flex', justifyContent: 'space-between', fontSize: fs(8), color: 'var(--text-dim)', marginTop: 2 }}>
        <span>−{fmtAgo(bufferSec)}</span>
        <span style={{ color: hover !== null && enabled && hover <= bufferedSec ? 'var(--accent)' : undefined }}>
          {hover !== null && enabled && hover <= bufferedSec ? `replay from ${fmtAgo(hover)} ago` : bufferedSec > 1 ? `${fmtAgo(bufferedSec)} held` : ''}
        </span>
        <span>now</span>
      </div>
    </div>
  )
}
