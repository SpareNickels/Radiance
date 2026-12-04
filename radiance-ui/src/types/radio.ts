// ── Enums ─────────────────────────────────────────────────────────────────────

export type DemodMode =
  | 'AM' | 'FM' | 'NFM' | 'WFM'
  | 'USB' | 'LSB' | 'CW' | 'DSBSC';

export type AntennaPort = 'Antenna_A' | 'Antenna_B' | 'Hi_Z';

export type ConnectionStatus =
  | 'Disconnected'
  | 'Connecting'
  | 'Connected'
  | 'Receiving'
  | 'Reconnecting'
  | 'Error';

export type ModuleCategory =
  | 'Tuning'
  | 'Demodulation'
  | 'Audio'
  | 'Display'
  | 'Meters'
  | 'Decoders'
  | 'System';

// ── Demodulator descriptor ────────────────────────────────────────────────────
// Mirrors Radiance.Shared.DemodDescriptor.
// Included in DeviceState — always reflects current server state.

export interface DemodDescriptor {
  id:             string;
  frequencyHz:    number;
  mode:           DemodMode;
  filterLowHz:    number;   // relative to frequencyHz
  filterHighHz:   number;   // relative to frequencyHz
  squelchDb:      number;
  squelchEnabled: boolean;
}

// ── Hardware / span state ─────────────────────────────────────────────────────
// Represents the physical SDR hardware state.
// The captured span is [hwCenterHz - sampleRateHz/2, hwCenterHz + sampleRateHz/2].
// Changing hwCenterHz or sampleRateHz requires a hardware command and causes
// a stream discontinuity. Everything else (VFO position, demods) is software.

export interface HardwareState {
  hwCenterHz:   number;   // hardware LO frequency
  sampleRateHz: number;   // capture rate = span width
  gainDb:       number;
  agcEnabled:   boolean;
  lnaState:     number;
  antenna:      AntennaPort;

  // Convenience — derived from hwCenterHz and sampleRateHz
  spanLowHz:    number;   // hwCenterHz - sampleRateHz / 2
  spanHighHz:   number;   // hwCenterHz + sampleRateHz / 2
}

// ── Client view state ─────────────────────────────────────────────────────────
// Purely frontend — never sent to the server.
// The server has no concept of view pan/zoom or which demod the user
// is currently "focused on" in the waterfall.

export interface ViewState {
  // Where the user is looking in the waterfall.
  // Always within [hwCenterHz - sampleRateHz/2, hwCenterHz + sampleRateHz/2].
  viewCenterHz: number;

  // Zoom window as fractions of the full span [0..1].
  zoomStart:    number;
  zoomEnd:      number;

  // The demod ID currently selected/focused in the UI, if any.
  // Used to route clicks, filter controls, and squelch to the right demod.
  activeDemodId: string | null;
}

// ── Combined receiver state ───────────────────────────────────────────────────

export interface ReceiverState {
  hardware: HardwareState;
  view:     ViewState;

  // Active demodulators — authoritative copy from server DeviceState.
  // The client should not mutate this directly; it is updated by DeviceState pushes.
  demods: DemodDescriptor[];

  // Audio
  volume:       number;
  muted:        boolean;
  noiseBlanker: boolean;
  notchFilter:  boolean;
}

export const DEFAULT_HARDWARE_STATE: HardwareState = {
  hwCenterHz:   92_300_000,
  sampleRateHz: 2_000_000,
  gainDb:       40,
  agcEnabled:   true,
  lnaState:     3,
  antenna:      'Antenna_A',
  spanLowHz:    92_300_000 - 1_000_000,
  spanHighHz:   92_300_000 + 1_000_000,
};

export const DEFAULT_VIEW_STATE: ViewState = {
  viewCenterHz:  92_300_000,
  zoomStart:     0,
  zoomEnd:       1,
  activeDemodId: null,
};

export const DEFAULT_RECEIVER_STATE: ReceiverState = {
  hardware:     DEFAULT_HARDWARE_STATE,
  view:         DEFAULT_VIEW_STATE,
  demods:       [],
  volume:       0.75,
  muted:        false,
  noiseBlanker: false,
  notchFilter:  false,
};

// ── Server push types ─────────────────────────────────────────────────────────
// These mirror the C# record types in Radiance.Shared.

export interface DeviceInfo {
  serial: string;
  hwVer:  string;
  inUse:  boolean;
}

export interface DeviceState {
  connected:          boolean;
  driverKey:          string;
  hardwareKey:        string;
  serial:             string;
  hwCenterHz:         number;    // was frequencyHz
  sampleRateHz:       number;
  gainDb:             number;
  agcEnabled:         boolean;
  antenna:            string;
  availableAntennas:  string[];
  demods:             DemodDescriptor[];
}

export interface WaterfallLine {
  dbmBins: number[];
  seq:     number;    // for dropped-frame detection
  reset?:  boolean;   // the frequency window changed: rebuild the picture from history
  loHz?:   number;    // frequency window this row covers (remote receivers)
  hiHz?:   number;
}

export interface SignalMetrics {
  demodId:       string;   // which demodulator these metrics belong to
  signalDbm:     number;
  noiseFloorDbm: number;
  snrDb:         number;
  squelched:     boolean;
}

export interface DemodAudio {
  demodId: string;
  pcm:     Uint8Array;  // mono 16-bit LE PCM at 48 kHz
}

// ── Derived helpers ───────────────────────────────────────────────────────────

export const spanLowHz  = (hw: HardwareState) => hw.hwCenterHz - hw.sampleRateHz / 2;
export const spanHighHz = (hw: HardwareState) => hw.hwCenterHz + hw.sampleRateHz / 2;

export const isInSpan   = (hw: HardwareState, hz: number) =>
  hz >= spanLowHz(hw) && hz <= spanHighHz(hw);

export const activeDemod = (s: ReceiverState): DemodDescriptor | undefined =>
  s.demods.find(d => d.id === s.view.activeDemodId);

// ── Layout ────────────────────────────────────────────────────────────────────

export interface SlotEntry {
  moduleId: string;
  colSpan:  number;
  rowSpan:  number;
}

export interface RackColumn {
  slots: SlotEntry[];
}

export interface RackLayout {
  columnCount: number;
  columns:     RackColumn[];
}

export const DEFAULT_LAYOUT: RackLayout = {
  columnCount: 3,
  columns: [
    { slots: [
      { moduleId: 'KiwiReceiver',     colSpan: 1, rowSpan: 1 },
      { moduleId: 'KiwiTuner',        colSpan: 1, rowSpan: 1 },
      { moduleId: 'VfoPanel',         colSpan: 1, rowSpan: 1 },
      { moduleId: 'DemodPanel',       colSpan: 1, rowSpan: 1 },
    ]},
    { slots: [
      { moduleId: 'SpectrumWaterfall',colSpan: 1, rowSpan: 1 },
      { moduleId: 'Waveform',         colSpan: 1, rowSpan: 1 },
      { moduleId: 'DecodersPanel',    colSpan: 1, rowSpan: 1 },
    ]},
    { slots: [
      { moduleId: 'KiwiSignal',       colSpan: 1, rowSpan: 1 },
      { moduleId: 'MemoryPanel',      colSpan: 1, rowSpan: 1 },
      { moduleId: 'RadioControl',     colSpan: 1, rowSpan: 1 },
    ]},
  ],
};

export interface ModuleDefinition {
  id:          string;
  displayName: string;
  category:    ModuleCategory;
  // Which source the module makes sense for. Omitted = always shown.
  // 'hub'  = needs the local SDR server (hardware, antenna, multiple demods)
  // 'kiwi' = built around a remote receiver (one channel, server-side zoom)
  only?:       'hub' | 'kiwi';
}

export const MODULE_REGISTRY: ModuleDefinition[] = [
  { id: 'VfoPanel',           displayName: 'VFO — A',            category: 'Tuning',       only: 'hub'  },
  { id: 'DemodPanel',         displayName: 'Demod',              category: 'Demodulation', only: 'hub'  },
  { id: 'RadioControl',       displayName: 'Radio Control',      category: 'System',       only: 'hub'  },
  { id: 'KiwiTuner',          displayName: 'Tuner',              category: 'Tuning',       only: 'kiwi' },
  { id: 'KiwiSignal',         displayName: 'Signal',             category: 'Meters',       only: 'kiwi' },
  { id: 'DecodersPanel',      displayName: 'Decoders',           category: 'Demodulation', only: 'kiwi' },
  { id: 'SpectrumWaterfall',  displayName: 'Spectrum/Waterfall', category: 'Display'      },
  { id: 'MemoryPanel',        displayName: 'Memory Channels',    category: 'System'       },
  { id: 'KiwiReceiver',       displayName: 'Remote Receiver',    category: 'System'       },
  { id: 'Waveform',           displayName: 'Waveform',           category: 'Display'      },
];

// ── Memory channels ───────────────────────────────────────────────────────────

export interface MemoryChannel {
  index:          number;
  label:          string;
  frequencyHz:    number;
  mode:           DemodMode;
  filterLowHz:    number;
  filterHighHz:   number;
  squelchDb:      number;
  squelchEnabled: boolean;
  antenna:        AntennaPort;
  lnaState:       number;
  agcEnabled:     boolean;
  gainDb:         number;
}

export function channelFromState(
  index: number,
  label: string,
  s:     ReceiverState,
  demod: DemodDescriptor,
): MemoryChannel {
  return {
    index,
    label,
    frequencyHz:    demod.frequencyHz,
    mode:           demod.mode,
    filterLowHz:    demod.filterLowHz,
    filterHighHz:   demod.filterHighHz,
    squelchDb:      demod.squelchDb,
    squelchEnabled: demod.squelchEnabled,
    antenna:        s.hardware.antenna,
    lnaState:       s.hardware.lnaState,
    agcEnabled:     s.hardware.agcEnabled,
    gainDb:         s.hardware.gainDb,
  };
}

export function formatHz(hz: number): string {
  if (hz >= 1e9) return `${(hz / 1e9).toFixed(4)} GHz`;
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(4)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(3)} kHz`;
  return `${hz.toFixed(0)} Hz`;
}