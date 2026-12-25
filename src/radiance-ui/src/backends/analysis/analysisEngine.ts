// Runs the signal analysis for the Signal Analysis module: listens to the audio and the S-meter, and every second
// publishes what the signal looks like. Runs only while a panel asks for it (retainAnalysis).

import { create } from 'zustand'
import { webAudio } from '../web/webAudio'
import { useReceiverStore, selectOnWeb, selectTuned } from '../../store/receiverStore'
import { FeatureExtractor } from './features'
import { classify, findPeriod, type Guess, type Measures } from './classify'
import { GuessSmoother } from './smooth'
import { useFt8Store } from '../ft8/ft8Engine'
import { useTextStore, useImageStore, modesEngine } from '../modes/modesEngine'

export interface Analysis {
  guesses: Guess[]
  measures: Measures
  period: { sec: number; strength: number } | null
  qsbDb: number            // how much the signal strength wanders (standard deviation over the last half minute)
  driftHz: number          // how far the strongest tone moved over the last few seconds
  at: number
}

interface AnalysisState { result: Analysis | null; warming: number }
export const useAnalysis = create<AnalysisState>(() => ({ result: null, warming: 0 }))

const fx = new FeatureExtractor()
const smoother = new GuessSmoother()
/** Level history, one point per second, newest last. */
export const levels = { signal: [] as number[], noise: [] as number[], max: 600 }
const frameListeners = new Set<(p: Float32Array, binHz: number) => void>()
fx.onFrame = (p, binHz) => { for (const l of frameListeners) l(p, binHz) }
export function onAudioFrame(fn: (p: Float32Array, binHz: number) => void) { frameListeners.add(fn); return () => { frameListeners.delete(fn) } }

let users = 0
let stop: (() => void) | null = null
let tones: number[] = []

function std(a: number[]) { if (a.length < 3) return 0; const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) }

function begin() {
  let lastMetric: { signalDbm: number; noiseFloorDbm: number } | null = null
  const un1 = webAudio.subscribe((samples, rate) => fx.push(samples, rate, Date.now()))
  const un2 = webAudio.onReset(() => { fx.reset(); smoother.reset() })
  const un3 = useReceiverStore.getState().subscribeMetrics(m => { const st = useReceiverStore.getState(); if (selectOnWeb(st) || m.demodId === selectTuned(st)?.id) lastMetric = m })
  const timer = setInterval(() => {
    if (lastMetric) {
      levels.signal.push(lastMetric.signalDbm); levels.noise.push(lastMetric.noiseFloorDbm)
      if (levels.signal.length > levels.max) { levels.signal.shift(); levels.noise.shift() }
    }
    const f = fx.snapshot()
    if (!f) { useAnalysis.setState({ result: null }); return }
    const r = classify(f)
    r.guesses = smoother.update(r.guesses)       // what the last few seconds add up to, not this one second
    tones.push(r.measures.toneHz); if (tones.length > 8) tones.shift()
    const recent = levels.signal.slice(-30)
    useAnalysis.setState({
      result: {
        ...r, period: findPeriod(f.slow), qsbDb: std(recent), at: Date.now(),
        driftHz: tones.length >= 4 && tones.every(t => t > 0) ? Math.max(...tones) - Math.min(...tones) : 0,
      },
    })
  }, 1000)
  return () => { un1(); un2(); un3(); clearInterval(timer); fx.reset(); smoother.reset(); tones = []; levels.signal.length = 0; levels.noise.length = 0; useAnalysis.setState({ result: null }) }
}

export function retainAnalysis(): () => void {
  if (users++ === 0) stop = begin()
  let released = false
  return () => { if (released) return; released = true; if (--users === 0) { stop?.(); stop = null } }
}

/** Switch on the decoder for a guess. The Decoders module follows (it listens for this event). */
export function openDecoder(d: NonNullable<Guess['decoder']>) {
  const ft8 = useFt8Store.getState(), tx = useTextStore.getState(), im = useImageStore.getState()
  if (ft8.enabled) ft8.setEnabled(false)
  if (tx.enabled) tx.setEnabled(false)
  if (im.enabled) im.setEnabled(false)
  if (d === 'FT8' || d === 'FT4') { ft8.setMode(d === 'FT4' ? 'ft4' : 'ft8'); ft8.setEnabled(true) }
  else if (d === 'SSTV' || d === 'WEFAX') { im.setMode(d); im.setEnabled(true) }
  else { tx.setMode(d); tx.setEnabled(true) }
  modesEngine.noteRetune()
  try { localStorage.setItem('radiance.decoderTab.v1', d) } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('radiance:decoder', { detail: d }))
}
