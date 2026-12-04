// Shortwave / HF band plan (kHz) and tuning presets.
// Approximate: allocations differ by ITU region, so treat as a guide, not a license.

export type BandKind = 'ham' | 'bcast' | 'time'

export interface Band { name: string; lo: number; hi: number; kind: BandKind }

export const BANDS: Band[] = [
  { name: 'MW',    lo: 530,    hi: 1700,   kind: 'bcast' },
  { name: '160m',  lo: 1800,   hi: 2000,   kind: 'ham'   },
  { name: '120m',  lo: 2300,   hi: 2495,   kind: 'bcast' },
  { name: '90m',   lo: 3200,   hi: 3400,   kind: 'bcast' },
  { name: '80m',   lo: 3500,   hi: 3900,   kind: 'ham'   },
  { name: '75m',   lo: 3900,   hi: 4000,   kind: 'bcast' },
  { name: 'WWV 5', lo: 4995,   hi: 5005,   kind: 'time'  },
  { name: '60m',   lo: 5351,   hi: 5367,   kind: 'ham'   },
  { name: '49m',   lo: 5900,   hi: 6200,   kind: 'bcast' },
  { name: '40m',   lo: 7000,   hi: 7300,   kind: 'ham'   },
  { name: '41m',   lo: 7300,   hi: 7450,   kind: 'bcast' },
  { name: '31m',   lo: 9400,   hi: 9900,   kind: 'bcast' },
  { name: 'WWV 10',lo: 9995,   hi: 10005,  kind: 'time'  },
  { name: '30m',   lo: 10100,  hi: 10150,  kind: 'ham'   },
  { name: '25m',   lo: 11600,  hi: 12100,  kind: 'bcast' },
  { name: '22m',   lo: 13570,  hi: 13870,  kind: 'bcast' },
  { name: '20m',   lo: 14000,  hi: 14350,  kind: 'ham'   },
  { name: 'WWV 15',lo: 14995,  hi: 15005,  kind: 'time'  },
  { name: '19m',   lo: 15100,  hi: 15800,  kind: 'bcast' },
  { name: '16m',   lo: 17480,  hi: 17900,  kind: 'bcast' },
  { name: '17m',   lo: 18068,  hi: 18168,  kind: 'ham'   },
  { name: '15m',   lo: 21000,  hi: 21450,  kind: 'ham'   },
  { name: '13m',   lo: 21450,  hi: 21850,  kind: 'bcast' },
  { name: '12m',   lo: 24890,  hi: 24990,  kind: 'ham'   },
  { name: '11m',   lo: 25670,  hi: 26100,  kind: 'bcast' },
  { name: '10m',   lo: 28000,  hi: 29700,  kind: 'ham'   },
]

export function bandAt(kHz: number): Band | undefined {
  return BANDS.find(b => kHz >= b.lo && kHz <= b.hi)
}

export type PresetMode = 'AM' | 'USB' | 'LSB' | 'CW' | 'NFM'

export interface Preset {
  label: string
  kHz:   number
  mode:  PresetMode
  zoom:  number      // Kiwi zoom level that frames the band (span = 30 MHz / 2^zoom)
}

export const PRESET_GROUPS: { title: string; presets: Preset[] }[] = [
  { title: 'Broadcast', presets: [
    { label: 'MW',  kHz: 1000,  mode: 'AM', zoom: 4 },
    { label: '49m', kHz: 6050,  mode: 'AM', zoom: 6 },
    { label: '41m', kHz: 7375,  mode: 'AM', zoom: 7 },
    { label: '31m', kHz: 9650,  mode: 'AM', zoom: 5 },
    { label: '25m', kHz: 11850, mode: 'AM', zoom: 5 },
    { label: '19m', kHz: 15450, mode: 'AM', zoom: 5 },
  ]},
  { title: 'Amateur', presets: [
    { label: '160', kHz: 1850,  mode: 'LSB', zoom: 6 },
    { label: '80',  kHz: 3750,  mode: 'LSB', zoom: 6 },
    { label: '40',  kHz: 7150,  mode: 'LSB', zoom: 6 },
    { label: '30',  kHz: 10125, mode: 'USB', zoom: 9 },
    { label: '20',  kHz: 14200, mode: 'USB', zoom: 6 },
    { label: '17',  kHz: 18120, mode: 'USB', zoom: 8 },
    { label: '15',  kHz: 21300, mode: 'USB', zoom: 6 },
    { label: '12',  kHz: 24940, mode: 'USB', zoom: 8 },
    { label: '10',  kHz: 28400, mode: 'USB', zoom: 4 },
  ]},
  { title: 'Time', presets: [
    { label: 'WWV 5',  kHz: 5000,  mode: 'AM', zoom: 8 },
    { label: 'WWV 10', kHz: 10000, mode: 'AM', zoom: 8 },
    { label: 'WWV 15', kHz: 15000, mode: 'AM', zoom: 8 },
  ]},
]

// ── Default passbands (Hz relative to the dial frequency) ────────────────────

export const PASSBANDS: Record<PresetMode, [number, number]> = {
  AM:  [-4900, 4900],
  USB: [300, 2700],
  LSB: [-2700, -300],
  CW:  [300, 700],
  NFM: [-6000, 6000],
}

/** Passband edges for a given total width, per mode. */
export function edgesForWidth(mode: PresetMode, width: number): [number, number] {
  switch (mode) {
    case 'USB': return [300, 300 + width]
    case 'LSB': return [-(300 + width), -300]
    case 'CW':  return [500 - width / 2, 500 + width / 2]
    default:    return [-width / 2, width / 2]
  }
}

export const WIDTH_RANGE: Record<PresetMode, [number, number]> = {
  AM:  [2000, 12000],
  USB: [1000, 4000],
  LSB: [1000, 4000],
  CW:  [50, 1000],
  NFM: [3000, 12000],   // Kiwi audio is 12 kHz wide, so ±6 kHz is the most it can pass
}

/** Parse "7.2", "7200", "7200k", "7.2m" → Hz. Plain numbers ≤ 30 are MHz, otherwise kHz. */
export function parseFrequency(text: string): number | null {
  const m = /^\s*([0-9]*\.?[0-9]+)\s*([kKmM]?)/.exec(text)
  if (!m) return null
  const v = parseFloat(m[1])
  const u = m[2].toLowerCase()
  if (u === 'm') return v * 1e6
  if (u === 'k') return v * 1e3
  return v <= 30 ? v * 1e6 : v * 1e3
}
