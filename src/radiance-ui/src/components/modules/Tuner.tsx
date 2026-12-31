import { useEffect, useRef, useState } from 'react'
import { useReceiverStore, selectHardware, selectOnWeb, selectTuned } from '../../store/receiverStore'
import { WEB_DEMOD_ID } from '../../backends/web/webBackend'
import { useWebDetails } from '../../backends/web/webDetails'
import { useDemodAudio } from '../../hooks/useDemodAudio'
import { useModuleShown } from '../../lib/moduleShown'
import {
  DEFAULT_NYQUIST, WIDE_NYQUIST, PASSBANDS, PRESET_GROUPS, widthRange, stepWidth, toPresetMode, bandAt, edgesForWidth, parseFrequency,
  FREQ_UNITS, formatIn, type FreqUnit,
  type Preset, type PresetMode,
} from '../../lib/bands'
import RackModule from '../rack/RackModule'
import { sharedStepHz, setSharedStep, stepOnGrid } from '../../lib/sharedStep'
import type { DemodMode } from '../../types/radio'
import { useModuleSize } from '../../lib/moduleSize'
import { useModuleSetting, useReadoutStyle } from '../../store/settingsStore'
import Readout, { READOUT_OPTION } from '../ui/Readout'
import { tuneTo } from '../../lib/radio'
import { useControls } from '../../lib/controls'
import { useOutOfReach, OUT_OF_REACH } from '../../hooks/useOutOfReach'
import { bandStackFor } from '../../store/tuneHistory'
import { fs } from '../../lib/fs'
import { Slider, Segmented } from '../ui/Controls'
import { profileRanges, type ProfileRange } from '../../lib/bandSwitch'
import { SignalSeek } from '../../lib/signalSeek'
import { DEMO } from '../../lib/demo'
import { buildShareUrl, useCurrentTune } from '../../lib/shareLink'
import { useAuth } from '../../lib/auth'

const MODES: PresetMode[] = ['AM', 'USB', 'LSB', 'CW', 'NFM']
const STEPS = [
  { label: '100',  hz: 100 },
  { label: '1k',   hz: 1_000 },
  { label: '5k',   hz: 5_000 },
  { label: '9k',   hz: 9_000 },
  { label: '10k',  hz: 10_000 },
]

const label8: React.CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: fs(8), letterSpacing: 2,
  textTransform: 'uppercase', color: 'var(--text-dim)', marginBottom: 4,
}
const bigBtn: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px 0',
  background: 'linear-gradient(180deg, #1a2830 0%, #0e1820 100%)',
  borderTop: '1px solid #2a3a47', borderLeft: '1px solid #2a3a47',
  borderRight: '1px solid #0a1418', borderBottom: '1px solid #0a1418', borderRadius: 3,
  boxShadow: '0 2px 4px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.04)',
  cursor: 'pointer', userSelect: 'none',
  fontFamily: 'var(--font-mono)', fontSize: fs(10), letterSpacing: 1.5, color: 'var(--text-secondary)',
}
const presetBtn: React.CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: fs(9), padding: '4px 0', cursor: 'pointer',
  background: '#0a0d0f', border: '1px solid var(--border)', color: 'var(--text-secondary)',
}

/** Tunes and listens on whatever radio is active: a web receiver's one channel, or the selected channel of a radio on this computer. */
export default function Tuner() {
  const isWeb      = useReceiverStore(selectOnWeb)
  const radio      = useReceiverStore(s => s.radio)
  const hardware   = useReceiverStore(selectHardware)
  const demod      = useReceiverStore(selectTuned)
  // A local radio is live as soon as it is connected: with no channel yet, tuning or Listen makes one.
  const live       = isWeb ? !!demod : !!radio
  const setView    = useReceiverStore(s => s.web.setView)
  const volume     = useReceiverStore(s => s.state.volume)
  const muted      = useReceiverStore(s => s.state.muted)
  const setVolume  = useReceiverStore(s => s.setVolume)
  const setMuted   = useReceiverStore(s => s.setMuted)
  const { playing, start: startAudio, stop } = useDemodAudio(demod?.id ?? WEB_DEMOD_ID)
  const shareTune = useCurrentTune()
  const [copied, setCopied] = useState(false)

  // The waterfall snaps clicks and its hover cursor to this same step.
  const [stepHz, setStepHzLocal] = useState(() => STEPS.some(s => s.hz === sharedStepHz) ? sharedStepHz : 100)
  const setStepHz = (hz: number) => { setStepHzLocal(hz); setSharedStep(hz) }
  useEffect(() => { setSharedStep(stepHz) }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (editing) inputRef.current?.select() }, [editing])

  // The radio moved away from what this device was on: say so, and stop until something new is tuned.
  const lost = useControls(s => s.lost)
  const outOfReach = useOutOfReach()
  const gone = !isWeb && !demod ? lost : null
  useEffect(() => { if (lost) stop() }, [lost])   // eslint-disable-line react-hooks/exhaustive-deps
  const hz   = demod?.frequencyHz ?? (!isWeb && radio ? hardware.hwCenterHz : 0)
  // With nothing tuned yet, the owner's startup mode for the radio on this computer, if there is one.
  const startMode = useReceiverStore(s => selectOnWeb(s) ? null : s.radio?.profile?.startup?.mode ?? null)
  const mode = demod ? toPresetMode(demod.mode) : startMode ?? 'AM'
  const width = demod ? Math.round(demod.filterHighHz - demod.filterLowHz) : live ? PASSBANDS[mode][1] - PASSBANDS[mode][0] : 0
  const band  = live ? bandAt(hz / 1000) : undefined
  const audioRate = useWebDetails(s => s.details.audioRateHz)
  // What this receiver can tune to right now: a Kiwi's whole range, or the slice an OpenWebRX is set to.
  const rangeHz = useWebDetails(s => s.details.rangeHz)
  // An OpenWebRX can also reach the other bands it offers (by switching to them), so those count as in range.
  const host = useReceiverStore(s => s.webHost), port = useReceiverStore(s => s.webPort)
  const profiles = useWebDetails(s => s.details.profiles)
  const [others, setOthers] = useState<ProfileRange[]>([])
  useEffect(() => { let live = true; void profileRanges().then(r => { if (live) setOthers(r) }); return () => { live = false } }, [host, port, profiles])
  const here: [number, number] = isWeb ? (rangeHz ?? [1_000, 30_000_000]) : radio ? [radio.capabilities.minHz, radio.capabilities.maxHz] : [1_000, 30_000_000]
  const range: [number, number] = isWeb && others.length
    ? [Math.min(here[0], ...others.map(p => p.lo)), Math.max(here[1], ...others.map(p => p.hi))]
    : here
  const fixedSlice = useWebDetails(s => s.details.zoomMax === 0)
  const owrx = isWeb && fixedSlice
  // A radio on this computer filters before it demodulates, so (like an OpenWebRX) it isn't held to a narrow audio rate.
  const nyq = owrx || !isWeb ? WIDE_NYQUIST : audioRate && audioRate > 4000 ? audioRate / 2 : DEFAULT_NYQUIST
  const [wMin, wMax] = widthRange(mode, nyq)

  function tune(newHz: number, newMode: PresetMode = mode, lo?: number, hi?: number) {
    if (!live) return
    // Between the bands an OpenWebRX offers there is nothing to tune: go to the nearest edge of one.
    const bands: [number, number][] = isWeb && others.length ? [here, ...others.map(o => [o.lo, o.hi] as [number, number])] : [here]
    const clampTo = (r: [number, number]) => Math.max(r[0], Math.min(r[1], newHz))
    const clamped = bands.map(clampTo).sort((x, y) => Math.abs(x - newHz) - Math.abs(y - newHz))[0]
    const [dl, dh] = PASSBANDS[newMode]
    void tuneTo({ hz: clamped, mode: newMode as DemodMode, lowHz: lo ?? dl, highHz: hi ?? dh })
  }

  // Seek: jump to the nearest signal in the spectrum we are receiving.
  const subscribeWaterfall = useReceiverStore(s => s.subscribeWaterfall)
  const seeker = useRef(new SignalSeek())
  const [seekMsg, setSeekMsg] = useState('')
  useEffect(() => subscribeWaterfall(line => {
    // Web receivers say which frequencies a row covers; a local radio's rows cover its whole span.
    const hw = useReceiverStore.getState().state.hardware
    const loHz = line.loHz ?? hw.hwCenterHz - hw.sampleRateHz / 2, hiHz = line.hiHz ?? hw.hwCenterHz + hw.sampleRateHz / 2
    if (!(hiHz > loHz)) return
    seeker.current.push({ bins: line.dbmBins, loHz, hiHz })
  }), [subscribeWaterfall])
  function seek(dir: 1 | -1) {
    const sk = seeker.current
    const found = sk.ready ? sk.next(hz, dir, Math.max(stepHz, 500)) : null
    if (found === null) {
      setSeekMsg(sk.ready ? 'No signal in view' : 'Listening for signals…')
      setTimeout(() => setSeekMsg(''), 2500)
      return
    }
    setSeekMsg('')
    tune(Math.round(found / stepHz) * stepHz)
  }

  // Same grid the waterfall snaps clicks to, so Up/Down and a click agree.
  function step(dir: 1 | -1) { tune(stepOnGrid(hz, dir, stepHz)) }

  function changeMode(m: PresetMode) {
    if (!live) return
    const [lo, hi] = PASSBANDS[m]
    void tuneTo({ hz, mode: m as DemodMode, lowHz: lo, highHz: hi })
  }

  function changeWidth(w: number) {
    if (!live) return
    const [lo, hi] = edgesForWidth(mode, w, nyq)
    void tuneTo({ hz, mode: mode as DemodMode, lowHz: lo, highHz: hi })
  }

  // Only offer presets this receiver can actually reach (an OpenWebRX covers one slice; switch slice with the band strip).
  const inRange = (p: Preset) => { const hz = p.kHz * 1000; return isWeb && others.length ? others.some(o => hz >= o.lo && hz <= o.hi) || (hz >= here[0] && hz <= here[1]) : hz >= range[0] && hz <= range[1] }

  // On a local radio with no channel yet, Listen makes one at the middle of the span, then starts its audio.
  const wantListen = useRef(false)
  function start() {
    if (!isWeb && !demod) { wantListen.current = true; tune(hz); return }
    void startAudio()
  }
  useEffect(() => {
    if (wantListen.current && demod) { wantListen.current = false; void startAudio() }
  }, [demod?.id])   // eslint-disable-line react-hooks/exhaustive-deps

  function applyPreset(p: Preset) {
    if (!live) return
    // Back to where you were in this band, if you have been there; otherwise the band's usual spot.
    const was = bandStackFor(p.label)
    if (was) {
      if (isWeb) setView(p.zoom, was.hz)
      void tuneTo({ hz: was.hz, mode: was.mode, lowHz: was.lo, highHz: was.hi })
      return
    }
    if (isWeb) setView(p.zoom, p.kHz * 1000)
    tune(p.kHz * 1000, p.mode)
  }

  function commitEdit() {
    const parsed = parseFrequency(text, unit)
    setEditing(false)
    if (parsed) tune(parsed)
  }

  const { size } = useModuleSize('Tuner')
  const cond = size === 'condensed'
  const [keyboard] = useModuleSetting('Tuner', 'keyboard', true)
  const look = useReadoutStyle('Tuner')
  const [unit, setUnit] = useModuleSetting<FreqUnit>('Tuner', 'unit', 'MHz')

  const typed = parseFrequency(text, unit)

  function nextUnit() {
    const next = FREQ_UNITS[(FREQ_UNITS.indexOf(unit) + 1) % FREQ_UNITS.length]
    // An untouched box follows the unit; a number someone typed is left alone and now means the new unit.
    if (editing && text === formatIn(hz, unit)) setText(formatIn(hz, next))
    setUnit(next)
  }

  // Keyboard: ←/→ tune by the step, ↑/↓ change bandwidth; Shift = 10× / 5× bigger jumps.
  // Active anywhere on the page except while typing in a text field.
  const shown = useModuleShown()   // not while this Tuner is on another tab
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keyRef.current = e => {
    if (!shown || !live || !keyboard || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
    const t = e.target as HTMLElement | null
    if (t) {
      const tag = t.tagName
      const textual = tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable ||
        (tag === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes((t as HTMLInputElement).type))
      if (textual) return
    }
    const big = e.shiftKey
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      tune(stepOnGrid(hz, e.key === 'ArrowRight' ? 1 : -1, stepHz * (big ? 10 : 1)))
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const dir = e.key === 'ArrowUp' ? 1 : -1
      let next = width || wMin
      for (let i = 0; i < (big ? 3 : 1); i++) next = stepWidth(next, dir, wMin, wMax)
      changeWidth(next)
    } else return
    e.preventDefault()
  }
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  function onWheel(e: React.WheelEvent) {
    if (!live) return
    step(e.deltaY < 0 ? 1 : -1)
  }

  return (
    <RackModule
      moduleId="Tuner"
      title="Tuner"
      condensed
      options={[{ key: 'keyboard', label: 'Keyboard tuning', type: 'toggle', default: true }, READOUT_OPTION]}
      meta={<>
        <div className={`faceplate-led ${live ? '' : 'off'}`} />
        {size === 'minimized' && live && <span>{(hz / 1e6).toFixed(4)} MHz · {mode}</span>}
      </>}
    >
      {/* Frequency */}
      <div style={{ paddingBottom: 10, marginBottom: 10, borderBottom: '1px solid var(--border)' }} onWheel={onWheel}>
        <div className="tn-freq">
          {editing ? (
            <input
              ref={inputRef} value={text} autoFocus inputMode="decimal" aria-label={`Frequency in ${unit}`}
              onChange={e => setText(e.target.value)}
              onBlur={commitEdit}
              onKeyDown={e => { if (e.key === 'Enter') commitEdit(); if (e.key === 'Escape') setEditing(false) }}
              style={{
                flex: 1, minWidth: 0, boxSizing: 'border-box', background: '#06090b', border: '1px solid var(--accent-dim)',
                color: 'var(--accent)', fontFamily: 'var(--font-mono)', fontSize: fs(24), padding: '2px 6px', outline: 'none',
              }}
            />
          ) : (
            <Readout look={look} px={26} title="Click to type a frequency · scroll to step"
                     text={live && !gone ? formatIn(hz, unit) : '—.————'}
                     style={{ flex: 1, minWidth: 0, cursor: live ? 'text' : 'default', opacity: live ? 1 : 0.4 }}
                     onClick={() => { if (live) { setText(formatIn(hz, unit)); setEditing(true) } }} />
          )}
          {/* Keeping the pointer down from moving focus lets the unit change while the box stays open. */}
          <button className="rack-tool-btn tn-unit" onPointerDown={e => e.preventDefault()} onClick={nextUnit}
                  title="Unit shown and typed. Press to change">{unit}</button>
        </div>
        {editing && (
          <div className="freq-sub" role="status">
            {typed === null ? 'Type a number' : `Tunes to ${formatIn(typed, 'MHz')} MHz`}
          </div>
        )}
        <div className="freq-sub" style={{ display: 'flex', justifyContent: 'space-between' }}>
          {gone
            ? <span role="alert" style={{ color: 'var(--warn)' }}>{formatIn(gone.hz, 'MHz')} MHz is no longer covered. Tune again</span>
            : <span>{live ? `${mode} · ${width} Hz` : isWeb ? 'NOT CONNECTED' : 'NO RADIO CONNECTED'}</span>}
          <span style={{ color: band ? 'var(--accent)' : 'var(--text-dim)' }}>
            {band && !gone ? `${band.name} ${band.kind === 'ham' ? 'amateur' : band.kind === 'time' ? 'time signal' : 'broadcast'}` : ''}
          </span>
        </div>
      </div>

      {/* Listen + volume */}
      {!cond && <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 10 }}>
        <button style={{
          ...bigBtn, flex: '0 0 92px',
          color: playing ? 'var(--accent)' : 'var(--text-secondary)',
          borderColor: playing ? 'var(--accent-dim)' : undefined, opacity: live ? 1 : 0.4,
        }} disabled={!live} onClick={playing ? stop : start}>
          {playing ? '■ Stop' : '▶ Listen'}
        </button>
        <Slider ariaLabel="Volume" value={volume} min={0} max={1} step={0.01} defaultValue={0.8} noValue
                style={{ flex: 1, minHeight: 0 }} onChange={setVolume} />
        <button style={{ ...presetBtn, padding: '4px 6px', color: muted ? 'var(--warn)' : 'var(--text-dim)' }}
                onClick={() => setMuted(!muted)} title="Mute">{muted ? '🔇' : '🔊'}</button>
        {shareTune && !DEMO && (
          <button style={{ ...presetBtn, padding: '4px 6px', color: copied ? 'var(--accent)' : 'var(--text-dim)' }}
                  title="Copy a link to this receiver and frequency"
                  onClick={() => { void navigator.clipboard?.writeText(buildShareUrl(shareTune, useAuth.getState().me?.publicAddress)); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
            {copied ? '✓ Copied' : '⤴ Share'}
          </button>
        )}
      </div>}

      {/* Step */}
      <div style={{ marginBottom: 8 }}>
        <div style={{ ...label8, display: 'flex', justifyContent: 'space-between' }}
             title="Keyboard: ←/→ tune, ↑/↓ bandwidth, Shift for bigger jumps">
          <span>Step</span>{!cond && keyboard && <span style={{ letterSpacing: 1 }}>← → tune · ↑ ↓ width</span>}
        </div>
        <Segmented label={undefined} value={stepHz} options={STEPS.map(s => [s.hz, s.label] as [number, string])} onChange={setStepHz} />
        <div style={{ display: 'grid', gridTemplateColumns: cond ? '1fr auto 1fr' : '1fr 1fr', gap: 6, marginTop: 6 }}>
          <button style={{ ...bigBtn, opacity: live ? 1 : 0.4 }} disabled={!live} onClick={() => step(-1)}>◀ Down</button>
          {cond && (
            <button style={{ ...bigBtn, padding: '0 14px', opacity: live ? 1 : 0.4, color: playing ? 'var(--accent)' : 'var(--text-secondary)' }}
                    disabled={!live} onClick={playing ? stop : start} title={playing ? 'Stop listening' : 'Listen'}>
              {playing ? '■' : '▶'}
            </button>
          )}
          <button style={{ ...bigBtn, opacity: live ? 1 : 0.4 }} disabled={!live} onClick={() => step(1)}>Up ▶</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 6 }}>
          <button style={{ ...bigBtn, padding: '6px 0', opacity: live ? 1 : 0.4 }} disabled={!live} onClick={() => seek(-1)} title="Jump to the next signal below this frequency">◀◀ Seek</button>
          <button style={{ ...bigBtn, padding: '6px 0', opacity: live ? 1 : 0.4 }} disabled={!live} onClick={() => seek(1)} title="Jump to the next signal above this frequency">Seek ▶▶</button>
        </div>
        {seekMsg && <div style={{ ...label8, marginTop: 4, marginBottom: 0, textAlign: 'center' }}>{seekMsg}</div>}
      </div>

      {/* Mode + width */}
      {!cond && <div style={{ marginBottom: 8 }}>
        <div style={label8}>Mode</div>
        <Segmented value={live ? mode : null} disabled={!live} options={((owrx || !isWeb) && range[0] < 108e6 && range[1] > 76e6 ? [...MODES, 'WFM' as PresetMode] : MODES).map(m => [m, m] as [PresetMode, string])} onChange={changeMode} />
        <div style={{ height: 6 }} />
        <Slider stacked label="Bandwidth" disabled={!live} min={wMin} max={wMax} step={wMax > 5000 ? 100 : wMin < 100 ? 10 : 50}
                value={Math.max(wMin, Math.min(wMax, width || wMin))} format={v => live ? `${v} Hz` : ''}
                defaultValue={PASSBANDS[mode][1] - PASSBANDS[mode][0]} onChange={changeWidth} />
      </div>}

      {/* Band presets */}
      {!cond && PRESET_GROUPS.map(g => ({ g, ok: g.presets.filter(p => inRange(p)) })).filter(x => x.ok.length > 0).map(({ g }) => (
        <div key={g.title} style={{ marginBottom: 6 }}>
          <div style={label8}>{g.title}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(38px, 1fr))', gap: 3 }}>
            {g.presets.filter(inRange).map(p => (
              <button key={p.label} style={{ ...presetBtn, opacity: live && !outOfReach(p.kHz * 1000) ? 1 : 0.4 }} disabled={!live}
                      onClick={() => applyPreset(p)} title={outOfReach(p.kHz * 1000) ? OUT_OF_REACH : `${p.kHz} kHz ${p.mode}`}>{p.label}</button>
            ))}
          </div>
        </div>
      ))}
    </RackModule>
  )
}
