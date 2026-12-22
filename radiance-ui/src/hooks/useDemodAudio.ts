import { useEffect, useRef, useCallback, useState } from 'react'
import { getConnection } from '../lib/signalr'
import { Invoke } from '../lib/signalr'
import { HubConnectionState } from '@microsoft/signalr'
import { useReceiverStore, selectOnWeb, selectTuned } from '../store/receiverStore'
import { webAudio } from '../backends/web/webAudio'
import { audioFx } from '../backends/web/audioFx'

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Decode a base64 string (as produced by System.Text.Json for byte[]) to Uint8Array. */
function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

// ── Constants ─────────────────────────────────────────────────────────────────

const SAMPLE_RATE    = 48_000
const INT16_MAX      = 32768

// ── Hook ──────────────────────────────────────────────────────────────────────

/**
 * Manages a Web Audio decoding pipeline for one demodulator.
 *
 * Subscribes to the SignalR StreamAudio server stream for the given demodId,
 * decodes each int16 LE PCM chunk into a Web Audio AudioBuffer, and schedules
 * it for gapless playback via a running clock.
 *
 * Returns controls for volume, mute, and the current playing state.
 *
 * The AudioContext is created lazily on first play (browser autoplay policy
 * requires a user gesture before audio can start).
 */
export function useDemodAudio(demodId: string, globalVolume: number, globalMuted: boolean) {
  const ctxRef         = useRef<AudioContext | null>(null)
  const gainRef        = useRef<GainNode | null>(null)
  const nextTimeRef    = useRef(0)           // running playhead for gapless scheduling
  const abortRef       = useRef<AbortController | null>(null)
  const [playing, setPlaying] = useState(false)
  const webMode = useReceiverStore(selectOnWeb)

  // A web receiver's audio is owned by a singleton; mirror its playing flag.
  useEffect(() => {
    if (!webMode) return
    setPlaying(webAudio.playing)
    return webAudio.onPlayingChange(setPlaying)
  }, [webMode])

  // ── Output level ──────────────────────────────────────────────────────────

  // Kept here so a player made later starts at the right level, not at full volume until something changes.
  const levelRef = useRef({ volume: globalVolume, muted: globalMuted })

  /** Silent while muted or while the recorder is replaying; otherwise the volume setting. */
  const applyGain = useCallback(() => {
    const gain = gainRef.current
    if (!gain) return
    const { volume, muted } = levelRef.current
    gain.gain.setTargetAtTime(muted || webAudio.isDucked ? 0 : volume, gain.context.currentTime, 0.02)   // 20 ms ramp avoids clicks
  }, [])

  useEffect(() => webAudio.onDuckChange(applyGain), [applyGain])

  // ── Audio context init ────────────────────────────────────────────────────

  function ensureContext(): AudioContext {
    if (!ctxRef.current || ctxRef.current.state === 'closed') {
      const ctx  = new AudioContext({ sampleRate: SAMPLE_RATE })
      const gain = ctx.createGain()
      gain.gain.value = levelRef.current.muted || webAudio.isDucked ? 0 : levelRef.current.volume
      gain.connect(ctx.destination)
      ctxRef.current  = ctx
      gainRef.current = gain
      nextTimeRef.current = 0
    }
    return ctxRef.current
  }

  // ── Decode + schedule one PCM chunk ──────────────────────────────────────

  function scheduleChunk(ctx: AudioContext, pcm: Uint8Array, id: string) {
    // Decode int16 little-endian → float32 [-1, 1]
    const samples = pcm.length / 2
    const buf     = ctx.createBuffer(1, samples, SAMPLE_RATE)
    const data    = buf.getChannelData(0)
    const view    = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
    for (let i = 0; i < samples; i++) {
      data[i] = view.getInt16(i * 2, true) / INT16_MAX
    }
    // Decoders and the waveform listen to the demodulator you are tuned to, whatever kind of radio it is.
    if (selectTuned(useReceiverStore.getState())?.id === id) {
      webAudio.tap(data.slice(), SAMPLE_RATE)
      // The listening clean-up (noise reduction, blanker, notch) applies to what you hear, as on a web receiver.
      if (audioFx.active) audioFx.process(data, SAMPLE_RATE)
    }

    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(gainRef.current!)

    // Schedule gaplessly — if we've fallen behind the clock, catch up immediately
    const now      = ctx.currentTime
    const startAt  = Math.max(now, nextTimeRef.current)
    src.start(startAt)
    nextTimeRef.current = startAt + buf.duration
  }

  // ── Start streaming ───────────────────────────────────────────────────────

  const start = useCallback(async () => {
    if (playing) return
    if (webMode) { await webAudio.setEnabled(true); return }

    const hub = getConnection()
    if (hub.state !== HubConnectionState.Connected) return

    const ctx = ensureContext()
    if (ctx.state === 'suspended') await ctx.resume()

    nextTimeRef.current = ctx.currentTime + 0.1  // small buffer to avoid underrun on start

    abortRef.current?.abort()
    const abort = new AbortController()
    abortRef.current = abort

    setPlaying(true)

    // SignalR server stream — server enables DSP for this demod while subscribed
    try {
      const stream = hub.stream(Invoke.StreamAudio, { demodId })
      const sub = stream.subscribe({
        next: (chunk: { demodId: string; pcm: string | number[] }) => {
          if (abort.signal.aborted) return
          // System.Text.Json encodes byte[] as base64 over SignalR JSON protocol.
          // Decode it back to a Uint8Array before scheduling.
          const bytes = typeof chunk.pcm === 'string'
            ? base64ToBytes(chunk.pcm)
            : new Uint8Array(chunk.pcm)
          scheduleChunk(ctx, bytes, demodId)
        },
        error: (e) => {
          if (!abort.signal.aborted) console.error(`[audio:${demodId}]`, e)
          setPlaying(false)
        },
        complete: () => setPlaying(false),
      })
      abort.signal.addEventListener('abort', () => sub.dispose())
    } catch (e) {
      console.error(`[audio:${demodId}] stream failed`, e)
      setPlaying(false)
    }
  }, [demodId, playing, webMode])

  // ── Stop streaming ────────────────────────────────────────────────────────

  const stop = useCallback(() => {
    if (webMode) { void webAudio.setEnabled(false); return }
    abortRef.current?.abort()
    abortRef.current = null
    setPlaying(false)
  }, [webMode])

  // ── Sync global volume / mute to gain node ────────────────────────────────

  useEffect(() => {
    levelRef.current = { volume: globalVolume, muted: globalMuted }
    applyGain()
  }, [globalVolume, globalMuted, applyGain])

  // ── Cleanup on unmount ────────────────────────────────────────────────────

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      ctxRef.current?.close()
    }
  }, [])

  return { playing, start, stop }
}