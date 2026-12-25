import { DEMO } from '../lib/demo'
import type { Capability } from '../backends/capabilities';

// ── Enums ─────────────────────────────────────────────────────────────────────

export type DemodMode =
  | 'AM' | 'FM' | 'NFM' | 'WFM'
  | 'USB' | 'LSB' | 'CW' | 'DSBSC';


export type ConnectionStatus =
  | 'Disconnected'
  | 'Connecting'
  | 'Connected'
  | 'Receiving'
  | 'Reconnecting'
  | 'Error';

/**
 * What a module is for, ordered upstream to downstream:
 *   Source   – picks and connects the radio itself
 *   Controls – change what is tuned or how it is demodulated
 *   Displays – show the spectrum or audio; may also tune/zoom by clicking
 *   Meters   – read-only readouts (may carry a gain control)
 *   Decoders – turn audio into data; they ask the radio to move to a known frequency
 *   Reference – information from outside the radio (propagation, callsigns); never changes it
 */
export type ModuleRole = 'Source' | 'Controls' | 'Displays' | 'Meters' | 'Decoders' | 'Reference';
export const MODULE_ROLES: ModuleRole[] = ['Source', 'Controls', 'Displays', 'Meters', 'Decoders', 'Reference'];

/** What a module can change on the radio besides its own state. Empty = purely read-only. */
export type ModuleEffect = 'source' | 'tuning' | 'audio' | 'gain' | 'view';
export const EFFECT_LABEL: Record<ModuleEffect, string> = {
  source: 'connects', tuning: 'tunes', audio: 'audio', gain: 'gain', view: 'zoom/view',
};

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
  madeById?:      string;   // who made it; only they and owners may change it
  madeBy?:        string;
}

// ── Hardware / span state ─────────────────────────────────────────────────────
// Represents the physical SDR hardware state.
// The captured span is [hwCenterHz - sampleRateHz/2, hwCenterHz + sampleRateHz/2].
// Changing hwCenterHz or sampleRateHz requires a hardware command and causes
// a stream discontinuity. Everything else (VFO position, demods) is software.

export interface HardwareState {
  hwCenterHz:   number;   // hardware LO frequency
  sampleRateHz: number;   // capture rate = span width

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

/** The software one kind of radio needs: how it is doing and how to set it up. */
export interface DriverStatus {
  backend: string;
  name:    string;
  state:   'Ready' | 'Missing' | 'Problem';
  message: string | null;
  setup:   string[];
  link:    string;
}

/** One choice of one of a radio's options (an antenna connector, say), as the owner has set it up. */
export interface ChoiceProfile {
  option:  string;
  choice:  string;
  label:   string | null;
  hidden:  boolean;
  /** Nothing that could harm what is plugged in (bias-T) may be on while this is chosen. */
  noPower: boolean;
}

/** What the owner has said about one radio. */
export interface RadioProfile {
  name:    string | null;
  place:   string | null;
  /** A 4 or 6 character grid square. */
  grid:    string | null;
  choices: ChoiceProfile[];
  startup?: RadioStartup | null;
}

/** How the owner wants the radio each time it is started. */
export interface RadioStartup {
  frequencyHz:  number | null;
  mode:         'AM' | 'USB' | 'LSB' | 'CW' | 'NFM' | 'WFM' | null;
  sampleRateHz: number | null;
  agc:          boolean | null;
  gains:        Record<string, number> | null;
  options:      Record<string, string> | null;
}

/** A radio the server can open. `id` is what Connect takes. */
export interface DeviceInfo {
  id:      string;
  backend: string;
  name:    string;
  serial:  string;
  inUse:   boolean;
  /** The owner's name for it, if any. */
  label?:  string | null;
}

/** One adjustable gain stage of the connected radio, in the radio's own units. */
export interface GainStage {
  id: string; label: string; min: number; max: number; step: number;
  unit: 'dB' | 'state';
  /** A higher value means less gain. */
  attenuation: boolean;
  default: number;
  help?: string | null;
}

/** A switch or choice on the radio: an antenna port, bias-T, a notch filter. */
export interface RadioOption {
  id: string; label: string; kind: 'Toggle' | 'Choice';
  default: string;
  choices?: string[] | null;
  help?: string | null;
  /** A choice between physical sockets, which an owner can label and switch off. */
  connector?: boolean;
  /** Turning it on could harm something plugged in. */
  caution: boolean;
}

/** What the connected radio can do. The controls are drawn from this; nothing else needs to know the radio's name. */
export interface RadioCapabilities {
  backend: string; model: string; serial: string;
  minHz: number; maxHz: number;
  sampleRates: number[];
  hasAgc: boolean;
  gains: GainStage[];
  options: RadioOption[];
  note?: string | null;
}

export interface DeviceState {
  connected:          boolean;
  backend:            string;
  model:              string;
  serial:             string;
  hwCenterHz:         number;
  sampleRateHz:       number;
  agc:                boolean;
  gains:              Record<string, number>;
  options:            Record<string, string>;
  capabilities:       RadioCapabilities | null;
  profile?:           RadioProfile | null;
  /** Something wrong with the signal right now, such as overload. */
  warning?:           string | null;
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

/** Scroll: the column is as tall as its modules and scrolls. Fixed: the column fits the screen and its
 *  display modules (waterfall, scope) share whatever height is left. */
export type ColumnFit = 'scroll' | 'fixed';

export interface RackColumn {
  slots: SlotEntry[];
  fit?:  ColumnFit;
}

/** How much of a module is shown. Minimized keeps only the title bar; condensed keeps the essentials. */
export type ModuleSize = 'full' | 'condensed' | 'minimized';

export interface RackLayout {
  columnCount: number;
  columns:     RackColumn[];
  /** Per-module size on this tab. Modules not listed fall back to the older app-wide setting, then the default. */
  sizes?:      Record<string, ModuleSize>;
  /** The size a minimized module returns to. */
  sizesPrev?:  Record<string, ModuleSize>;
}

export const DEFAULT_LAYOUT: RackLayout = {
  columnCount: 3,
  columns: [
    { slots: [
      { moduleId: 'RadioPicker',     colSpan: 1, rowSpan: 1 },
      { moduleId: 'Tuner',           colSpan: 1, rowSpan: 1 },
      { moduleId: 'MemoryPanel',      colSpan: 1, rowSpan: 1 },
      { moduleId: 'DemodPanel',       colSpan: 1, rowSpan: 1 },
    ]},
    { slots: [
      { moduleId: 'SpectrumWaterfall',colSpan: 1, rowSpan: 1 },
      { moduleId: 'Waveform',         colSpan: 1, rowSpan: 1 },
      { moduleId: 'DecodersPanel',    colSpan: 1, rowSpan: 1 },
    ]},
    { slots: [
      { moduleId: 'SignalMeter',      colSpan: 1, rowSpan: 1 },
      { moduleId: 'PropagationPanel',  colSpan: 1, rowSpan: 1 },
      { moduleId: 'CallsignPanel',     colSpan: 1, rowSpan: 1 },
      { moduleId: 'RadioControl',     colSpan: 1, rowSpan: 1 },
      { moduleId: 'PresencePanel',    colSpan: 1, rowSpan: 1 },
    ]},
  ],
};

/** Phone layout: one column, in the order the old mobile stylesheet used. */
export const DEFAULT_MOBILE_LAYOUT: RackLayout = {
  columnCount: 1,
  columns: [{
    slots: ['RadioPicker', 'SpectrumWaterfall', 'Tuner', 'SignalMeter', 'DecodersPanel', 'Waveform',
            'DemodPanel', 'MemoryPanel', 'PropagationPanel', 'CallsignPanel', 'RadioControl', 'PresencePanel']
      .map(moduleId => ({ moduleId, colSpan: 1, rowSpan: 1 })),
  }],
};

/** Tablet layout: two columns. */
export const DEFAULT_TABLET_LAYOUT: RackLayout = {
  columnCount: 2,
  columns: [
    { slots: ['RadioPicker', 'Tuner', 'SignalMeter', 'DemodPanel', 'MemoryPanel', 'RadioControl', 'PresencePanel']
        .map(moduleId => ({ moduleId, colSpan: 1, rowSpan: 1 })) },
    { slots: ['SpectrumWaterfall', 'Waveform', 'DecodersPanel', 'PropagationPanel', 'CallsignPanel']
        .map(moduleId => ({ moduleId, colSpan: 1, rowSpan: 1 })) },
  ],
};

export interface ModuleDefinition {
  id:          string;
  displayName: string;
  /** One line for the getting-started guide: what this module is for. */
  blurb:       string;
  role:        ModuleRole;
  /** Everything this module is allowed to change on the radio. Tuning always goes through lib/radio `tuneTo`. */
  affects:     ModuleEffect[];
  /** Capabilities the active source must offer for this module to be shown (see backends/capabilities). */
  requires:    Capability[];
  /** Shown only to owners. */
  ownerOnly?:  boolean;
}

export const MODULE_REGISTRY: ModuleDefinition[] = [
  { id: 'RadioPicker',       displayName: 'Radio', blurb: 'Choose and connect to a radio: public receivers from the catalog, favorites, or an address you type.',    role: 'Source',    affects: ['source', 'view'],   requires: [] },
  { id: 'RadioControl',       displayName: 'Local Radio Controls', blurb: 'Settings for the radio on this computer: span, gain and the options its hardware has.',      role: 'Source',    affects: ['source', 'gain'],   requires: ['hardwareControl'] },
  { id: 'Tuner',          displayName: 'Tuner', blurb: 'Frequency, mode and bandwidth. Step up or down, or Seek to jump to the next signal.',              role: 'Controls',  affects: ['tuning', 'audio'],  requires: ['tune'] },
  { id: 'TuneHistory',        displayName: 'History', blurb: 'Where you have tuned, with undo and redo.',            role: 'Controls',  affects: ['tuning'],           requires: [] },
  { id: 'DemodPanel',         displayName: 'Multi-Demodulator', blurb: 'Several listening channels at once on the radio on this computer. The selected channel is the one the Tuner and decoders change.',              role: 'Controls',  affects: ['tuning', 'audio'],  requires: ['multiDemod'] },
  { id: 'MemoryPanel',        displayName: 'Memory', blurb: 'Save frequencies and settings, and go back to them with one click.',             role: 'Controls',  affects: ['tuning', 'view'],   requires: ['tune'] },
  { id: 'SpectrumWaterfall',  displayName: 'Waterfall', blurb: 'The radio spectrum as a picture over time. Click a signal to tune to it.', role: 'Displays',  affects: ['tuning', 'view'],   requires: [] },
  { id: 'AnalysisPanel',      displayName: 'Signal analysis', blurb: 'Says what kind of signal you are hearing, and why.',    role: 'Displays',  affects: [],                   requires: ['audioTap'] },
  { id: 'OnAirPanel',         displayName: 'On air', blurb: 'What is on the air now and later, with a mark for stations you can really hear. Click to tune.',             role: 'Reference', affects: ['tuning'],           requires: [] },
  { id: 'PeaksPanel',         displayName: 'Peaks', blurb: 'The strongest signals in view. Click one to tune.',              role: 'Displays',  affects: ['tuning'],           requires: [] },
  { id: 'MiniWaterfall',      displayName: 'Mini waterfall', blurb: 'A small waterfall around the frequency you are tuned to.',     role: 'Displays',  affects: ['tuning'],           requires: [] },
  { id: 'Waveform',           displayName: 'Waveform', blurb: 'The sound you are hearing, drawn as it plays.',           role: 'Displays',  affects: [],                   requires: [] },
  { id: 'SignalMeter',         displayName: 'Signal', blurb: 'How strong the signal is, with an S-meter.',             role: 'Meters',    affects: ['gain'],             requires: [] },
  { id: 'RecorderPanel',      displayName: 'Recorder', blurb: 'Record what you hear and play it back.',           role: 'Controls',  affects: ['audio'],            requires: ['audioTap'] },
  { id: 'DecodersPanel',      displayName: 'Decoders', blurb: 'Turn signals into text or pictures: FT8, Morse, weather faxes and more.',           role: 'Decoders',  affects: ['tuning'],           requires: ['audioTap'] },
  { id: 'PresencePanel',      displayName: "Who's here", blurb: 'Owners only: the devices connected to this Radiance, what each is listening to, and a disconnect button.', role: 'Controls', affects: [], requires: [], ownerOnly: true },
  { id: 'SpeechPanel',        displayName: 'Speech', blurb: 'Notices speech, guesses the language and writes out what is said, in your browser.',             role: 'Decoders',  affects: [],                   requires: ['audioTap'] },
  { id: 'PropagationPanel',   displayName: 'Propagation', blurb: 'Space weather and how far the bands should carry.',        role: 'Reference', affects: [],                   requires: [] },
  { id: 'CallsignPanel',      displayName: 'Callsign', blurb: 'Look up a callsign: where it is from and who holds it.',           role: 'Reference', affects: [],                   requires: [] },
  { id: 'ClockPanel',         displayName: 'Clock', blurb: 'UTC and local time, and where the sun is.',              role: 'Reference', affects: [],                   requires: [] },
  { id: 'MapPanel',           displayName: 'Map', blurb: 'A map of where stations and receivers are.',                role: 'Reference', affects: [],                   requires: [] },
  { id: 'RadioReference',     displayName: 'Radio Reference', blurb: 'Plain-language terms for listening, searchable.',    role: 'Reference', affects: [],                   requires: [] },
];

/** The modules offered in lists. The demo has one pretend radio, so it leaves out those that are about real ones, and
 *  Speech, which has to download a model and is too large for some static hosts. */
export const LISTED_MODULES: ModuleDefinition[] = !DEMO ? MODULE_REGISTRY : MODULE_REGISTRY
  .filter(m => !['RadioControl', 'DemodPanel', 'PresencePanel', 'SpeechPanel'].includes(m.id))
  .map(m => m.id === 'RadioPicker' ? { ...m, blurb: 'The stations on the demo radio.' } : m)

export function formatHz(hz: number): string {
  if (hz >= 1e9) return `${(hz / 1e9).toFixed(4)} GHz`;
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(4)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(3)} kHz`;
  return `${hz.toFixed(0)} Hz`;
}