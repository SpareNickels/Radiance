/**
 * Quick-reference specs for supported radios, shown as a cheatsheet in the Radio module.
 * Local figures follow SDRplay's published datasheets (sdrplay.com/<model>); keep them factual and short.
 * Anything a particular unit or firmware may differ on is left out rather than guessed.
 */
export interface RadioSpec {
  make: string
  model: string
  range: string            // tuning range
  bandwidth: string        // widest instantaneous bandwidth the hardware offers
  adc: string
  ports: string
  extras: string[]         // notch filters, bias-T, dual tuner ...
}

const SDRPLAY = 'SDRplay'
const RANGE = '1 kHz – 2 GHz'
const BW = 'up to 10 MHz'
const ADC14 = '14-bit up to ~6 MHz bandwidth; fewer bits at wider settings'

const SPECS: Record<string, RadioSpec> = {
  rsp1:    { make: SDRPLAY, model: 'RSP1',    range: '10 kHz – 2 GHz', bandwidth: BW, adc: '12-bit', ports: '1 × SMA (50 Ω)', extras: [] },
  rsp1a:   { make: SDRPLAY, model: 'RSP1A',   range: RANGE, bandwidth: BW, adc: ADC14, ports: '1 × SMA (50 Ω)', extras: ['FM notch', 'MW notch', 'Bias-T'] },
  rsp1b:   { make: SDRPLAY, model: 'RSP1B',   range: RANGE, bandwidth: BW, adc: ADC14, ports: '1 × SMA (50 Ω)', extras: ['FM notch', 'Bias-T', 'Improved HF handling vs RSP1A'] },
  rsp2:    { make: SDRPLAY, model: 'RSP2',    range: RANGE, bandwidth: BW, adc: '12-bit', ports: '2 × SMA + Hi-Z (1 kHz – 30 MHz)', extras: ['FM notch', 'MW notch', 'Bias-T', 'Reference clock in/out'] },
  rspduo:  { make: SDRPLAY, model: 'RSPduo',  range: RANGE, bandwidth: 'up to 10 MHz single tuner; 2 MHz with both tuners', adc: '14-bit up to ~6 MHz bandwidth, 12-bit at 8 MHz', ports: '2 × SMA + Hi-Z', extras: ['Dual tuner', 'AM/FM notch', 'DAB notch', 'Bias-T'] },
  rspdx:   { make: SDRPLAY, model: 'RSPdx',   range: RANGE, bandwidth: BW, adc: ADC14, ports: '2 × SMA + 1 × BNC (to 200 MHz)', extras: ['HDR mode (below 2 MHz)', 'AM/FM notch', 'DAB notch', 'Bias-T'] },
  rspdxr2: { make: SDRPLAY, model: 'RSPdx-R2', range: RANGE, bandwidth: BW, adc: ADC14, ports: '2 × SMA + 1 × BNC (to 200 MHz)', extras: ['HDR mode (below 2 MHz)', 'AM/FM notch', 'DAB notch', 'Bias-T', 'Better noise below 1 MHz and dynamic range below 2 MHz than the RSPdx', '500 kHz low-pass filter (LF/VLF)', 'Replaces the RSPdx'] },
}

/** Specs for a hardware name as the server reports it ("RSPdxR2", "RSPdx-R2", ...). */
export function localSpec(hwVer: string | undefined): RadioSpec | undefined {
  if (!hwVer) return undefined
  return SPECS[hwVer.toLowerCase().replace(/^sdrplay\s*/, '').replace(/[^a-z0-9]/g, '')]
}

/** What every KiwiSDR offers, regardless of who hosts it. */
export const KIWI_SPEC: RadioSpec = {
  make: 'KiwiSDR', model: 'KiwiSDR (web receiver)',
  range: '10 kHz – 30 MHz', bandwidth: '12 kHz audio; waterfall zoom 0 – 14',
  adc: '14-bit', ports: 'one antenna, chosen by the host',
  extras: ['Several listeners share the receiver', 'Zoom and pan happen on the server'],
}
