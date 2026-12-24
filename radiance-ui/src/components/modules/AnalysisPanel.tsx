import { useEffect, useRef } from 'react'
import { useReceiverStore, selectTuned } from '../../store/receiverStore'
import RackModule from '../rack/RackModule'
import { useAnalysis, retainAnalysis, onAudioFrame, openDecoder, levels } from '../../backends/analysis/analysisEngine'
import { useModuleSetting } from '../../store/settingsStore'
import { watchVisible } from '../../lib/visibility'
import { chipBtn, hint } from './modeStyles'
import { fs } from '../../lib/fs'

const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)' }
type Tab = 'id' | 'audio' | 'measure' | 'trend'
const TABS: [Tab, string][] = [['id', 'Identify'], ['audio', 'Audio'], ['measure', 'Measure'], ['trend', 'Trends']]

/** Scrolling spectrogram of the demodulated audio (0 to 3.6 kHz). Draws only while it can be seen. */
function AudioSpectrogram() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!, ctx = c.getContext('2d')!
    let visible = true, skip = 0, floor = 1e-6, top = 1
    c.width = 320; c.height = 120
    ctx.fillStyle = '#050709'; ctx.fillRect(0, 0, c.width, c.height)
    const off = onAudioFrame((p, binHz) => {
      if (!visible || ++skip % 3) return
      const H = c.height, maxBin = Math.min(p.length - 1, Math.floor(3600 / binHz))
      // Color range follows the signal: floor from the quiet bins, top from the loudest.
      let mx = 0, sum = 0
      for (let i = 2; i <= maxBin; i++) { if (p[i] > mx) mx = p[i]; sum += p[i] }
      floor = floor * 0.95 + (sum / maxBin) * 0.05 * 0.3; top = Math.max(top * 0.995, mx)
      const lo = Math.log(floor + 1e-12), span = Math.max(3, Math.log(top + 1e-12) - lo)
      ctx.globalCompositeOperation = 'copy'; ctx.drawImage(c, -1, 0); ctx.globalCompositeOperation = 'source-over'
      for (let y = 0; y < H; y++) {
        const bin = Math.round((1 - y / (H - 1)) * maxBin)
        const v = Math.max(0, Math.min(1, (Math.log(p[bin] + 1e-12) - lo) / span))
        ctx.fillStyle = `rgb(${Math.round(255 * v ** 2.2)},${Math.round(230 * v ** 1.4)},${Math.round(60 + 190 * v ** 0.8)})`
        ctx.fillRect(c.width - 1, y, 1, 1)
      }
    })
    const stop = watchVisible([c], v => { visible = v })
    return () => { off(); stop() }
  }, [])
  return (
    <div style={{ position: 'relative' }}>
      <canvas ref={ref} style={{ width: '100%', height: 120, display: 'block', background: '#050709', border: '1px solid var(--border)' }} />
      {[0, 1000, 2000, 3000].map(hz => (
        <span key={hz} style={{ ...mono, position: 'absolute', right: 3, bottom: `${hz / 3600 * 100}%`, fontSize: fs(7), color: 'var(--text-dim)' }}>{hz ? `${hz / 1000}k` : ''}</span>
      ))}
    </div>
  )
}

function Trend() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!, ctx = c.getContext('2d')!
    c.width = 320; c.height = 110
    let visible = true
    const draw = () => {
      if (!visible) return
      const W = c.width, H = c.height
      ctx.fillStyle = '#050709'; ctx.fillRect(0, 0, W, H)
      const sig = levels.signal, noi = levels.noise
      if (sig.length < 2) return
      const all = [...sig, ...noi], lo = Math.min(...all) - 3, hi = Math.max(...all) + 3
      const line = (a: number[], color: string) => {
        ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.beginPath()
        a.forEach((v, i) => { const x = W - (a.length - 1 - i) * (W / levels.max), y = H - (v - lo) / (hi - lo) * H; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y) })
        ctx.stroke()
      }
      line(noi, 'rgba(160,160,170,0.7)'); line(sig, '#7ff0ff')
      ctx.fillStyle = '#6a7a80'; ctx.font = '8px "Cascadia Mono", Consolas, monospace'
      ctx.fillText(`${Math.round(hi)} dBm`, 3, 9); ctx.fillText(`${Math.round(lo)}`, 3, H - 3); ctx.fillText('10 min', W - 36, H - 3)
    }
    const id = setInterval(draw, 1000); draw()
    const stop = watchVisible([c], v => { visible = v; if (v) draw() })
    return () => { clearInterval(id); stop() }
  }, [])
  return <canvas ref={ref} style={{ width: '100%', height: 110, display: 'block', border: '1px solid var(--border)' }} />
}

const Stat = ({ k, v, note }: { k: string; v: string; note?: string }) => (
  <div style={{ ...mono, display: 'flex', justifyContent: 'space-between', gap: 8, padding: '3px 0', borderBottom: '1px solid #11181c', fontSize: fs(10) }}>
    <span style={{ color: 'var(--text-dim)' }}>{k}</span>
    <span style={{ textAlign: 'right' }}>{v}{note && <span style={{ color: 'var(--text-dim)', fontSize: fs(8) }}> {note}</span>}</span>
  </div>
)

const hz = (x: number) => x >= 1000 ? `${(x / 1000).toFixed(2)} kHz` : `${Math.round(x)} Hz`

/** What kind of signal is this? Looks at the audio and the S-meter, and says what it most likely is and why. */
export default function AnalysisPanel() {
  const live = useReceiverStore(s => s.connectionStatus === 'Receiving')
  const mode = useReceiverStore(s => selectTuned(s)?.mode)
  const r = useAnalysis(s => s.result)
  const [tab, setTab] = useModuleSetting<Tab>('AnalysisPanel', 'tab', 'id')
  useEffect(() => retainAnalysis(), [])

  const top = r?.guesses[0]
  const m = r?.measures
  return (
    <RackModule moduleId="AnalysisPanel" title="Signal analysis" meta={<div className={`faceplate-led ${live && r ? '' : 'off'}`} />}>
      <div style={{ display: 'flex', gap: 3, marginBottom: 8 }}>
        {TABS.map(([id, label]) => <button key={id} style={{ ...chipBtn(tab === id), flex: 1, padding: '5px 0' }} onClick={() => setTab(id)}>{label}</button>)}
      </div>

      {tab === 'id' && (!live ? <div style={hint}>Connect to a radio and tune a signal.</div> : !r ? <div style={hint}>Listening… (a few seconds)</div> : (
        <div>
          {/* Fixed-size slots: the guesses change every second, and the module must not grow or shrink with them. */}
          {[0, 1, 2].map(i => {
            const g = r.guesses[i]
            const first = i === 0
            return (
              <div key={i} style={{ padding: '6px 8px', marginBottom: 4, boxSizing: 'border-box', height: first ? 78 : 50, overflow: 'hidden', background: first ? 'linear-gradient(180deg, #14252d 0%, #0b1a22 100%)' : '#0a0d0f', border: `1px solid ${first ? 'var(--accent-dim)' : 'var(--border)'}`, visibility: g ? 'visible' : 'hidden' }}>
                {g && <>
                  <div style={{ ...mono, display: 'flex', alignItems: 'center', gap: 8, fontSize: fs(first ? 12 : 10), color: first ? 'var(--accent)' : 'var(--text-secondary)' }}>
                    <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.label}</span>
                    <span style={{ width: 54, height: 5, background: '#11181c', display: 'inline-block', flex: 'none' }}><span style={{ display: 'block', height: '100%', width: `${Math.round(g.score * 100)}%`, background: 'var(--accent)' }} /></span>
                  </div>
                  <div title={g.why} style={{ ...hint, margin: '3px 0 0', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{g.why}</div>
                  {g.decoder && first && (
                    <button style={{ ...chipBtn(false), marginTop: 5, padding: '4px 10px' }} onClick={() => openDecoder(g.decoder!)}>Open {g.decoder} decoder</button>
                  )}
                </>}
              </div>
            )
          })}
          <div style={{ ...hint, marginTop: 6, minHeight: 36 }}>
            A guess from what the audio looks like, not a certainty. Some signals need 30 seconds or more of listening{mode === 'AM' && top?.kind === 'carrier' ? '; for AM, a steady tone may just be the carrier' : ''}.
          </div>
        </div>
      ))}

      {tab === 'audio' && <><AudioSpectrogram /><div style={{ ...hint, marginTop: 4 }}>The sound as a picture: pitch up, time to the left.</div></>}

      {tab === 'measure' && (!live || !m ? <div style={hint}>Nothing to measure yet.</div> : (
        <div>
          <Stat k="Signal to noise" v={m.snrDb > 0 ? `${m.snrDb.toFixed(0)} dB` : 'about 0 dB'} note="in the audio" />
          <Stat k="Occupied bandwidth" v={m.bw90 > 0 ? hz(m.bw90) : 'n/a'} note="holding 90%" />
          <Stat k="Receiver filter" v={hz(m.passbandHz)} note="audio it passes" />
          <Stat k="Strongest tone" v={m.toneHz > 0 ? hz(m.toneHz) : 'none'} note={r!.driftHz > 0 ? `moved ${r!.driftHz.toFixed(0)} Hz` : undefined} />
          {mode === 'AM' && m.toneHz > 0 && m.toneHz < 400 && <Stat k="Carrier offset" v={`${Math.round(m.toneHz)} Hz`} note="from the tuned frequency" />}
          <Stat k="Tone shift" v={m.shiftHz ? `${m.shiftHz} Hz` : 'n/a'} note={m.shiftHz ? 'two tones' : undefined} />
          <Stat k="Morse speed" v={m.wpm ? `${m.wpm} wpm` : 'n/a'} />
          <Stat k="Speech-like rhythm" v={`${Math.round(m.syllabic * 100)}%`} />
          <Stat k="Fading" v={r!.qsbDb ? `${r!.qsbDb.toFixed(1)} dB` : 'n/a'} note="signal wander, last 30 s" />
          <Stat k="Repeats every" v={r!.period ? `${r!.period.sec.toFixed(1)} s` : 'n/a'} note={r!.period ? `${Math.round(r!.period.strength * 100)}% sure` : undefined} />
        </div>
      ))}

      {tab === 'trend' && (<>
        <Trend />
        <div style={{ ...hint, marginTop: 4 }}><span style={{ color: '#7ff0ff' }}>Signal</span> and <span style={{ color: '#a0a0aa' }}>noise floor</span>, last 10 minutes.</div>
        {r?.period && <div style={hint}>The level repeats every {r.period.sec.toFixed(1)} s. {r.period.sec > 14 && r.period.sec < 16 ? 'That is the FT8 rhythm.' : r.period.sec > 0.9 && r.period.sec < 1.1 ? 'Like a time signal tick.' : ''}</div>}
      </>)}
    </RackModule>
  )
}
