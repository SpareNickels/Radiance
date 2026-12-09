import { useEffect, useRef, useState } from 'react'
import { useReceiverStore } from '../../store/receiverStore'
import { useSpeechStore, MODELS, TEXT_ENABLED, hasWebGpu, connectionKind, type TextMode } from '../../backends/speech/speechEngine'
import RackModule from '../rack/RackModule'
import { chipBtn, hint, label8 } from './modeStyles'
import { fs } from '../../lib/fs'

const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)' }
const size = (mb: number) => `${mb} MB`

/** The size of the download, and whether it will land on mobile data when the browser will say so. */
function DownloadNote({ mb }: { mb: number }) {
  const kind = connectionKind()
  const warn = kind === 'cellular' || kind === 'saver'
  const text =
    kind === 'cellular' ? `You appear to be on mobile data. This downloads about ${size(mb)} once.` :
    kind === 'saver' ? `Data saver is on. This downloads about ${size(mb)} once.` :
    kind === 'unknown' ? `This downloads about ${size(mb)} once. Your browser can't tell us whether you're on mobile data.` :
    `This downloads about ${size(mb)} once and is kept for next time.`
  return <div style={{ ...hint, color: warn ? 'var(--warn)' : undefined }}>{text}</div>
}

/** Is anyone talking, in what language, and what are they saying? Everything runs in this browser. */
export default function SpeechPanel() {
  const live = useReceiverStore(s => s.backend === 'kiwi' && s.state.demods.length > 0)
  const { enabled, model, progress, voice, level, speechSec, guesses, error, modelId, cached, mode, lines, working,
          setEnabled, setModelId, setMode, clearLines, reset } = useSpeechStore()
  const on = enabled && live
  const top = guesses[0]
  const info = MODELS.find(m => m.id === modelId) ?? MODELS[0]
  const gpu = hasWebGpu()
  const [ask, setAsk] = useState<string | null>(null)       // a bigger download waiting for a yes while the module is on
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [lines.length])

  const pick = (id: string) => {
    if (id === modelId) { setAsk(null); return }
    if (enabled && !cached[id]) { setAsk(id); return }     // downloading starts at once when on, so ask first
    setAsk(null); setModelId(id)
  }
  const asking = MODELS.find(m => m.id === ask)

  const modes: { id: TextMode; label: string; tip: string }[] = [
    { id: 'off', label: 'Off', tip: 'Only guess the language' },
    { id: 'transcribe', label: 'Transcribe', tip: 'Write down what is said, in its own language' },
    { id: 'translate', label: 'Translate', tip: 'Write down what is said, translated into English' },
  ]

  return (
    <RackModule moduleId="SpeechPanel" title="Speech" meta={<div className={`faceplate-led ${on && voice ? '' : 'off'}`} />}>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8, alignItems: 'center' }}>
        <button style={{ ...chipBtn(enabled), flex: '0 0 auto', padding: '5px 12px' }} onClick={() => setEnabled(!enabled)}
                title={enabled ? 'Stop listening for speech' : 'Listen for speech and guess its language'}>
          {enabled ? '■ On' : cached[modelId] ? '▶ Turn on' : `▶ Download ${size(info.mb)} & turn on`}
        </button>
        {enabled && <button style={{ ...chipBtn(false), padding: '5px 10px' }} onClick={reset} title="Forget what it has heard so far">Reset</button>}
      </div>

      {/* model picker */}
      <div style={label8}>Model</div>
      <div style={{ display: 'flex', gap: 4, marginBottom: 6, flexWrap: 'wrap' }}>
        {MODELS.map(m => {
          const blocked = m.needsGpu && !gpu
          return (
            <button key={m.id} style={{ ...chipBtn((ask ?? modelId) === m.id), padding: '4px 8px', opacity: blocked ? 0.4 : 1 }} disabled={blocked}
                    onClick={() => pick(m.id)} title={blocked ? 'This browser has no WebGPU' : m.note}>
              {m.label} · {size(m.mb)}{cached[m.id] ? ' ✓' : ''}
            </button>
          )
        })}
      </div>
      {asking ? (
        <div style={{ marginBottom: 8 }}>
          <DownloadNote mb={asking.mb} />
          <div style={{ display: 'flex', gap: 6 }}>
            <button style={{ ...chipBtn(true), padding: '4px 10px' }} onClick={() => { setModelId(asking.id); setAsk(null) }}>Download {size(asking.mb)}</button>
            <button style={{ ...chipBtn(false), padding: '4px 10px' }} onClick={() => setAsk(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div style={hint}>{info.note}{cached[modelId] ? ' Downloaded.' : ''}</div>
      )}

      {!enabled && (
        <>
          {!cached[modelId] && <DownloadNote mb={info.mb} />}
          <div style={hint}>
            Guesses the language being spoken on the frequency you're tuned to. It all runs in your
            browser; nothing you hear is sent anywhere. The model comes from Hugging Face the first time.
          </div>
        </>
      )}

      {enabled && (
        <>
          {/* voice meter */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span style={{ ...mono, fontSize: fs(10), color: on && voice ? 'var(--accent)' : 'var(--text-dim)', minWidth: 78 }}>
              {!live ? 'No receiver' : voice ? '● Voice' : '○ No speech'}
            </span>
            <div style={{ flex: 1, height: 6, background: '#0a0d0f', border: '1px solid var(--border)' }}>
              <div style={{ width: `${on ? level * 100 : 0}%`, height: '100%', background: voice ? 'var(--accent)' : 'var(--text-dim)', transition: 'width 0.15s' }} />
            </div>
          </div>

          {model === 'loading' && (
            <div style={{ marginBottom: 8 }}>
              <div style={label8}>Getting the speech model{progress > 0 ? ` · ${Math.round(progress * 100)}%` : '…'}</div>
              <div style={{ height: 5, background: '#0a0d0f', border: '1px solid var(--border)' }}>
                <div style={{ width: `${progress * 100}%`, height: '100%', background: 'var(--accent-dim)', transition: 'width 0.3s' }} />
              </div>
            </div>
          )}
          {model === 'error' && <div style={{ ...hint, color: 'var(--warn)' }}>Couldn't load the speech model{error ? `: ${error}` : ''}. Check your connection and turn it on again.</div>}

          {model === 'ready' && (
            <>
              <div style={label8}>Probable language</div>
              {top ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {guesses.slice(0, 3).map((g, i) => (
                    <div key={g.code} style={{ display: 'flex', alignItems: 'center', gap: 8, ...mono, fontSize: fs(i === 0 ? 13 : 10), color: i === 0 ? 'var(--accent)' : 'var(--text-secondary)' }}>
                      <span style={{ flex: '0 0 96px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</span>
                      <div style={{ flex: 1, height: 6, background: '#0a0d0f', border: '1px solid var(--border)' }}>
                        <div style={{ width: `${g.p * 100}%`, height: '100%', background: i === 0 ? 'var(--accent)' : 'var(--text-dim)', transition: 'width 0.3s' }} />
                      </div>
                      <span style={{ flex: '0 0 34px', textAlign: 'right' }}>{Math.round(g.p * 100)}%</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={hint}>{on ? 'Waiting for speech…' : 'Tune to a receiver to start.'}</div>
              )}
              <div style={{ ...hint, marginTop: 8, marginBottom: 8 }}>
                {top ? `${Math.round(speechSec)} s of speech heard` : ''}
                {top && top.p < 0.5 ? ' · not sure yet; weak or noisy audio is hard to tell' : ''}
              </div>

              {TEXT_ENABLED && (<>
              {/* transcript */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 6 }}>
                <span style={{ ...label8, marginBottom: 0, marginRight: 4 }}>Text · beta</span>
                {modes.map(m => (
                  <button key={m.id} style={{ ...chipBtn(mode === m.id), padding: '3px 8px' }} onClick={() => setMode(m.id)} title={m.tip}>{m.label}</button>
                ))}
                {lines.length > 0 && <button style={{ ...chipBtn(false), padding: '3px 8px', marginLeft: 'auto' }} onClick={clearLines}>Clear</button>}
              </div>
              {mode !== 'off' && <div style={{ ...hint, color: 'var(--warn)' }}>Experimental: expect mistakes, especially on noisy or weak signals.{mode === 'translate' ? ' Translates into English.' : ''}</div>}
              {mode !== 'off' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {lines.length === 0 && <div style={hint}>{on ? 'Text appears after each pause in the speech.' : 'Tune to a receiver to start.'}</div>}
                  {lines.map(l => (
                    <div key={l.id} style={{ fontSize: fs(12), lineHeight: 1.35, color: 'var(--text-primary)' }}>
                      <span style={{ ...mono, fontSize: fs(9), color: 'var(--text-dim)', marginRight: 6 }}>
                        {new Date(l.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}{l.mhz ? ` · ${l.mhz.toFixed(3)}` : ''}
                      </span>
                      {l.text}
                    </div>
                  ))}
                  {working > 0 && <div style={{ ...hint, marginBottom: 0 }}>Working on the last bit…</div>}
                  <div ref={end} />
                </div>
              )}
              </>)}
            </>
          )}
        </>
      )}
    </RackModule>
  )
}
