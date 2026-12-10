// Types for the WebAssembly decoder built by tools/ft8wasm (hand-written: the build only emits ft8x.js / ft8x.wasm).
export interface Ft8xModule {
  HEAPF32: Float32Array
  HEAPU8: Uint8Array
  _malloc(bytes: number): number
  _free(ptr: number): void
  /** Decoder for a protocol (0 = FT8, 1 = FT4); created once and reused. */
  _init_decode(ft4: number): number
  _exec_decode(decoder: number, signal: number, results: number): void
  _result_size(): number
  _slot_samples(ft4: number): number
  _encode_samples(ft4: number): number
  _exec_encode(message: number, frequencyHz: number, ft4: number, signal: number): number
}
export interface Ft8xOptions { print?: (s: string) => void; printErr?: (s: string) => void; wasmBinary?: ArrayBuffer | Uint8Array }
export default function createFt8x(options?: Ft8xOptions): Promise<Ft8xModule>
