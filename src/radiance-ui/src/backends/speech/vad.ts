// A small voice detector for radio audio: no model to download, runs on every frame.
//
// Speech is a burst of energy in the voice band that comes and goes several times a second and keeps changing
// its pitch/texture. A steady carrier is loud but never changes; CW is on/off but with one steady pitch; noise
// is always on. So a frame counts as voiced when it stands well above the noise floor, and a second of audio
// counts as "voice-like" when enough of its frames are voiced, they switch on and off, and their texture varies.

const FRAME = 320            // 20 ms at 16 kHz
const ABOVE_DB = 9           // how far over the noise floor a frame must be

export interface VadState {
  voice: boolean             // the last second looks like speech
  level: number              // 0..1 for a meter
  floorDb: number
}

export class VoiceDetector {
  private buf = new Float32Array(FRAME)
  private raw = new Float32Array(FRAME)
  private n = 0
  private x1 = 0; private y1 = 0          // DC / rumble blocker
  private floorDb = -60
  private flags: boolean[] = []        // voiced / not, newest last (about 1 s)
  private zcrs: number[] = []
  private hang = 0
  state: VadState = { voice: false, level: 0, floorDb: -60 }

  /** Feed 16 kHz mono samples. `onVoiced` gets each 20 ms frame (original samples) that belongs to speech. */
  push(x: Float32Array, onVoiced: (frame: Float32Array) => void) {
    for (let i = 0; i < x.length; i++) {
      const y = x[i] - this.x1 + 0.97 * this.y1
      this.x1 = x[i]; this.y1 = y
      this.raw[this.n] = x[i]
      this.buf[this.n++] = y
      if (this.n === FRAME) {
        this.n = 0
        if (this.frame()) onVoiced(this.raw.slice())
      }
    }
  }

  private frame(): boolean {
    const b = this.buf
    let e = 0, zc = 0
    for (let i = 0; i < FRAME; i++) { e += b[i] * b[i]; if (i && (b[i] >= 0) !== (b[i - 1] >= 0)) zc++ }
    const db = 10 * Math.log10(e / FRAME + 1e-10)
    // Noise floor: follows quiet moments down quickly, creeps up slowly so speech does not raise it.
    this.floorDb = db < this.floorDb ? this.floorDb + (db - this.floorDb) * 0.2 : this.floorDb + 0.02
    const over = db - this.floorDb
    const loud = over > ABOVE_DB && db > -55
    this.hang = loud ? 5 : Math.max(0, this.hang - 1)                            // 100 ms hang-over so word gaps stay inside
    const voiced = loud || this.hang > 0

    this.flags.push(loud); this.zcrs.push(zc / FRAME)
    if (this.flags.length > 50) { this.flags.shift(); this.zcrs.shift() }
    this.update(over)
    return voiced
  }

  private update(over: number) {
    const f = this.flags
    if (f.length < 25) { this.state = { voice: false, level: 0, floorDb: this.floorDb }; return }
    const on = f.filter(Boolean).length / f.length
    let flips = 0
    for (let i = 1; i < f.length; i++) if (f[i] !== f[i - 1]) flips++
    // How much the zero-crossing rate wanders among the loud frames: speech changes sound constantly.
    const z: number[] = []
    for (let i = 0; i < f.length; i++) if (f[i]) z.push(this.zcrs[i])
    let sd = 0
    if (z.length > 4) { const m = z.reduce((a, c) => a + c, 0) / z.length; sd = Math.sqrt(z.reduce((a, c) => a + (c - m) ** 2, 0) / z.length) }
    const voice = on > 0.25 && on < 0.95 && flips >= 3 && sd > 0.03
    this.state = { voice, level: Math.max(0, Math.min(1, over / 30)), floorDb: this.floorDb }
  }

  reset() { this.n = 0; this.flags = []; this.zcrs = []; this.hang = 0; this.floorDb = -60; this.state = { voice: false, level: 0, floorDb: -60 } }
}
