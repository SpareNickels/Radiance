// ft8js ships its typings at a path its package.json doesn't point to.
declare module 'ft8js' {
  export interface FTReceivedMessage {
    db: number     // ft8_lib sync score / 2 — not a real SNR
    dt: number     // seconds; ft8_lib's own offset (0.64 ≈ WSJT-X DT 0.0)
    df: number     // audio frequency of the lowest tone, Hz
    text: string
  }
  /** Decode one 15 s FT8 slot: exactly 180 000 float samples at 12 kHz. */
  export function decode(input: Float32Array): Promise<FTReceivedMessage[]>
  export function encode(text: string, frequencyHz: number): Promise<Float32Array | null>
}
