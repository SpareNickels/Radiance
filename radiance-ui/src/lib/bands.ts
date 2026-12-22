// Shortwave / HF band plan (kHz) and tuning presets.
// Approximate: allocations differ by ITU region, so treat as a guide, not a license.

import type { DemodMode } from '../types/radio'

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

export type PresetMode = 'AM' | 'USB' | 'LSB' | 'CW' | 'NFM' | 'WFM'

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
  { title: 'VHF / UHF', presets: [
    { label: 'Air',  kHz: 121500, mode: 'AM',  zoom: 0 },
    { label: '2m',   kHz: 146520, mode: 'NFM', zoom: 0 },
    { label: 'Marine', kHz: 156800, mode: 'NFM', zoom: 0 },
    { label: '70cm', kHz: 446000, mode: 'NFM', zoom: 0 },
  ]},
  { title: 'CB', presets: [
    { label: 'CB 19', kHz: 27185, mode: 'AM', zoom: 0 },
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
  WFM: [-75000, 75000],
}

/** Passband edges for a given total width, per mode. */
// The receiver sends audio at a fixed rate (12 kHz on most Kiwis, 20.25 kHz on some in 3-channel
// mode), so nothing wider than ±rate/2 can be passed. `nyq` is that half-rate, in Hz.
export const DEFAULT_NYQUIST = 6000

export function edgesForWidth(mode: PresetMode, width: number, nyq = DEFAULT_NYQUIST): [number, number] {
  const w = Math.min(width, 2 * nyq)
  switch (mode) {
    // Keep the usual 300 Hz low cut, but let a wide filter slide down to 0 to reach the audio limit.
    case 'USB': { const lo = Math.max(0, Math.min(300, nyq - w)); return [lo, lo + w] }
    case 'LSB': { const lo = Math.max(0, Math.min(300, nyq - w)); return [-(lo + w), -lo] }
    case 'CW':  return [500 - w / 2, Math.min(nyq, 500 + w / 2)]
    default:    return [-w / 2, w / 2]
  }
}

/** Selectable total filter width (Hz) per mode, up to what the audio stream can carry. */
// Receivers that filter before demodulating (OpenWebRX) are not limited by the audio rate, so they use these
// ranges and pass WIDE_NYQUIST as the half-rate to the edge calculation.
export const WIDE_NYQUIST = 1_000_000

export function widthRange(mode: PresetMode, nyq = DEFAULT_NYQUIST): [number, number] {
  if (nyq >= WIDE_NYQUIST) {
    switch (mode) {
      case 'AM':  return [1000, 20_000]
      case 'NFM': return [2000, 50_000]
      case 'WFM': return [100_000, 300_000]
      case 'USB':
      case 'LSB': return [300, 6000]
      case 'CW':  return [20, 3000]
    }
  }
  switch (mode) {
    case 'WFM': return [100_000, 300_000]
    case 'AM':  return [1000, 2 * nyq]
    case 'NFM': return [2000, 2 * nyq]
    case 'USB':
    case 'LSB': return [300, nyq]
    case 'CW':  return [20, Math.min(3000, nyq)]
  }
}

const WIDTH_STEPS = [20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1200,
  1500, 1800, 2000, 2400, 2700, 3000, 4000, 5000, 6000, 8000, 10000, 12000, 15000, 20000, 25000, 30000, 50000,
  100000, 150000, 200000, 250000, 300000]

/** Next narrower/wider width on a 1-2-5-ish ladder: fine at CW widths, coarse at AM widths. */
export function stepWidth(current: number, dir: 1 | -1, min: number, max: number): number {
  const next = dir > 0
    ? WIDTH_STEPS.find(w => w > current + 0.5)
    : [...WIDTH_STEPS].reverse().find(w => w < current - 0.5)
  return Math.max(min, Math.min(max, next ?? (dir > 0 ? max : min)))
}

/** The units a frequency can be shown and typed in. */
export const FREQ_UNITS = ['MHz', 'kHz', 'Hz'] as const
export type FreqUnit = typeof FREQ_UNITS[number]

const PER_UNIT: Record<FreqUnit, number> = { MHz: 1e6, kHz: 1e3, Hz: 1 }

/** A frequency in a unit, as the Tuner shows it: enough places to step by, no more. */
export const formatIn = (hz: number, unit: FreqUnit): string => (hz / PER_UNIT[unit]).toFixed(unit === 'MHz' ? 4 : unit === 'kHz' ? 1 : 0)

/**
 * What someone typed, in Hz. A plain number is in the unit on screen; a suffix ("7200k", "7.2 MHz", "99500000 Hz") says
 * otherwise. Commas and spaces between digit groups are ignored. Null for anything else.
 */
export function parseFrequency(text: string, unit: FreqUnit): number | null {
  const tidy = text.trim().replace(/(?<=\d)[ ,](?=\d{3}(?!\d))/g, '')
  const m = /^(\d+\.?\d*|\.\d+)\s*(k|khz|m|mhz|hz)?$/i.exec(tidy)
  if (!m) return null
  const suffix = m[2]?.[0].toLowerCase()
  const per = suffix === 'k' ? 1e3 : suffix === 'm' ? 1e6 : suffix === 'h' ? 1 : PER_UNIT[unit]
  const hz = Math.round(parseFloat(m[1]) * per)
  return hz > 0 ? hz : null
}

/** Fold the radio's mode list onto the five modes the filter presets know about. */
export function toPresetMode(m: DemodMode): PresetMode {
  return (m === 'AM' || m === 'USB' || m === 'LSB' || m === 'CW' || m === 'NFM' || m === 'WFM') ? m : m === 'FM' ? 'NFM' : 'AM'
}
