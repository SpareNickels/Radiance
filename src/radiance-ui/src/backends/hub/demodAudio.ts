// The sound of each demodulator on a radio on this computer. It lives here, not in the modules that have the Listen
// buttons, so that changing tabs (which removes those modules) does not stop what you are hearing.

import { HubConnectionState } from '@microsoft/signalr'
import { getConnection, Invoke } from '../../lib/signalr'
import { useReceiverStore, selectOnWeb, selectTuned } from '../../store/receiverStore'
import { webAudio } from '../web/webAudio'
import { audioFx } from '../web/audioFx'

const SAMPLE_RATE = 48_000
const INT16_MAX = 32768

interface Player {
  context: AudioContext
  gain: GainNode
  next: number            // running playhead, so chunks join without gaps
  close: () => void
}

const players = new Map<string, Player>()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach(l => l())

export const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const isPlaying = (demodId: string) => players.has(demodId)

/** Silent while muted or while the recorder is replaying; otherwise the volume setting. */
function level() {
  const { volume, muted } = useReceiverStore.getState().state
  return muted || webAudio.isDucked ? 0 : volume
}

function applyLevel() {
  for (const p of players.values()) p.gain.gain.setTargetAtTime(level(), p.context.currentTime, 0.02)   // 20 ms ramp avoids clicks
}

let following = false
function followLevel() {
  if (following) return
  following = true
  useReceiverStore.subscribe((s, before) => {
    if (s.state.volume !== before.state.volume || s.state.muted !== before.state.muted) applyLevel()
    if (selectOnWeb(s) && !selectOnWeb(before)) [...players.keys()].forEach(stop)   // a web receiver takes over
  })
  webAudio.onDuckChange(applyLevel)
}

/** The server sends bytes as base64 text. */
function toBytes(pcm: string | number[]): Uint8Array {
  if (typeof pcm !== 'string') return new Uint8Array(pcm)
  const bin = atob(pcm)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function schedule(player: Player, pcm: Uint8Array, demodId: string) {
  const { context } = player
  const samples = pcm.length / 2
  const buffer = context.createBuffer(1, samples, SAMPLE_RATE)
  const data = buffer.getChannelData(0)
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  for (let i = 0; i < samples; i++) data[i] = view.getInt16(i * 2, true) / INT16_MAX

  // Decoders and the waveform listen to the demodulator you are tuned to, whatever kind of radio it is.
  if (selectTuned(useReceiverStore.getState())?.id === demodId) {
    webAudio.tap(data.slice(), SAMPLE_RATE)
    // The listening clean-up (noise reduction, blanker, notch) applies to what you hear, as on a web receiver.
    if (audioFx.active) audioFx.process(data, SAMPLE_RATE)
  }

  const source = context.createBufferSource()
  source.buffer = buffer
  source.connect(player.gain)
  const at = Math.max(context.currentTime, player.next)   // if we have fallen behind the clock, catch up now
  source.start(at)
  player.next = at + buffer.duration
}

export function stop(demodId: string) {
  const player = players.get(demodId)
  if (!player) return
  players.delete(demodId)
  player.close()
  void player.context.close()
  changed()
}

/** Starts listening. Call it from a click: browsers only let audio start that way. */
export async function start(demodId: string) {
  const hub = getConnection()
  if (players.has(demodId) || hub.state !== HubConnectionState.Connected) return
  followLevel()

  const context = new AudioContext({ sampleRate: SAMPLE_RATE })
  const gain = context.createGain()
  gain.gain.value = level()
  gain.connect(context.destination)
  const player: Player = { context, gain, next: 0, close: () => {} }
  players.set(demodId, player)
  changed()

  const ended = () => { if (players.get(demodId) === player) stop(demodId) }
  try {
    if (context.state === 'suspended') await context.resume()
    if (players.get(demodId) !== player) return                 // stopped while we waited
    player.next = context.currentTime + 0.1                     // a little buffer against underrun at the start
    // The server does the demodulator's processing only while someone is subscribed.
    const stream = hub.stream(Invoke.StreamAudio, { demodId }).subscribe({
      next: (chunk: { pcm: string | number[] }) => { if (players.get(demodId) === player) schedule(player, toBytes(chunk.pcm), demodId) },
      error: e => { console.error(`[audio:${demodId}]`, e); ended() },
      complete: ended,
    })
    player.close = () => stream.dispose()
  } catch (e) {
    console.error(`[audio:${demodId}] stream failed`, e)
    ended()
  }
}
