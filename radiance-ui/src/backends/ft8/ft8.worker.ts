// FT8 / FT4 decoding runs here so a decode (tens of ms to ~1 s) never blocks the UI thread.
// The decoder is ft8_lib (MIT) compiled to WebAssembly; tools/ft8wasm builds it. It takes exactly one
// slot of 12 kHz float audio: 15 s for FT8, 7.5 s for FT4.

import createFt8x from './wasm/ft8x.js'
import { PROTOCOLS, estimateSnr, type Ft8Mode } from './snr'

export interface WorkerRequest { id: number; mode: Ft8Mode; samples: Float32Array }
export interface RawDecode { text: string; dt: number; df: number; snr: number | null }
export interface WorkerResult { id: number; decodes: RawDecode[]; ms: number; error?: string }

type Module = Awaited<ReturnType<typeof createFt8x>>
let mod: Promise<Module> | null = null
const monitors: Partial<Record<Ft8Mode, number>> = {}

function load(): Promise<Module> {
  // Loaded on first use, so someone who never decodes never downloads it. The decoder prints
  // some setup details to the console by default; they are of no use here.
  mod ??= createFt8x({ print: () => {}, printErr: () => {} })
  return mod
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const { id, mode, samples } = e.data
  const t0 = performance.now()
  try {
    const M = await load()
    const p = PROTOCOLS[mode]
    const ft4 = mode === 'ft4' ? 1 : 0
    monitors[mode] ??= M._init_decode(ft4)

    // The decoder reads exactly one slot; pad or trim defensively.
    const slot = new Float32Array(M._slot_samples(ft4))
    slot.set(samples.subarray(0, slot.length))
    const inPtr = M._malloc(slot.length * 4), outPtr = M._malloc(M._result_size())
    let rows: { dt: number; df: number; text: string }[]
    try {
      M.HEAPF32.set(slot, inPtr / 4)
      M._exec_decode(monitors[mode]!, inPtr, outPtr)
      const text = new TextDecoder().decode(M.HEAPU8.subarray(outPtr, outPtr + M._result_size())).replaceAll('\0', '')
      rows = text.split('\n').filter(r => r.length > 0).map(r => {
        const [, dt, df, ...rest] = r.split(',')      // score, dt, df, message (a message never has a comma, but be safe)
        return { dt: Number(dt), df: Number(df), text: rest.join(',') }
      })
    } finally {
      M._free(inPtr); M._free(outPtr)
    }

    const decodes: RawDecode[] = rows
      .filter(r => r.text && !r.text.startsWith('Error ['))
      .map(r => ({
        text: r.text,
        dt: Math.round((r.dt - p.dtNominal) * 10) / 10,
        df: Math.round(r.df),
        snr: estimateSnr(p, slot, r.dt, r.df),
      }))
    ;(self as unknown as Worker).postMessage({ id, decodes, ms: performance.now() - t0 } satisfies WorkerResult)
  } catch (err) {
    ;(self as unknown as Worker).postMessage({
      id, decodes: [], ms: performance.now() - t0, error: err instanceof Error ? err.message : String(err),
    } satisfies WorkerResult)
  }
}
