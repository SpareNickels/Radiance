import { create } from 'zustand';
import { getConnection, HubConnectionState, Push, Invoke } from '../lib/signalr';
import { useSettings } from './settingsStore';
import {
  type ReceiverState,
  type HardwareState,
  type DeviceInfo,
  type DriverStatus,
  type DeviceState,
  type RadioProfile,
  type SignalMetrics,
  type WaterfallLine,
  type ConnectionStatus,
  type DemodMode,
  type RadioCapabilities,
  DEFAULT_RECEIVER_STATE,
} from '../types/radio';
import { createWebBackend, type WebBackend } from '../backends/web/webBackend';
import { listenForPresence } from '../lib/presence';
import { listenForControls, useControls, say, someoneElseHolds } from '../lib/controls';
import { createHubBackend, type HubBackend } from '../backends/hub/hubBackend';
import type { BackendKind, RadioBackend } from '../backends/radioBackend';
import { webAudio } from '../backends/web/webAudio';
import type { WebConnectOptions } from '../backends/web/webTypes';
import { DEMO, DEMO_RECEIVER } from '../lib/demo';

export type { BackendKind };

/** The connected local radio: what it is, its current gain and option values, and what it can do (the controls are drawn from that). */
export interface RadioInfo {
  backend: string; model: string; serial: string;
  agc: boolean;
  gains: Record<string, number>;
  options: Record<string, string>;
  capabilities: RadioCapabilities;
  profile: RadioProfile | null;
  warning: string | null;
}

// ── Store shape ───────────────────────────────────────────────────────────────

interface ReceiverStore {
  state:             ReceiverState;
  connectionStatus:  ConnectionStatus;
  /** Whether the link to the Radiance server is up. Separate from connectionStatus, which follows whichever radio is active (a web receiver too). */
  hubUp:             boolean;
  availableDevices:  DeviceInfo[];
  drivers:           DriverStatus[];
  /** The connected local radio, or null when none is. */
  radio:             RadioInfo | null;

  // Which source feeds the rack: the radio on this computer (through the server's SignalR hub), or a public web receiver reached
  // directly from the browser. Both implement RadioBackend; `backend` says which one is in use, and everything that
  // differs between them lives behind that interface (see selectBackend).
  backend:       BackendKind;
  /** The two backends. `hub` also owns hardware-only controls and `web` the receiver-only ones (zoom steps, band setups, AGC). */
  hub:           HubBackend;
  web:           WebBackend;
  webError:      string | null;
  /** The connected (or refused) web receiver's own page. */
  webPage:       string | null;
  webHost:       string | null;
  webPort:       number | null;
  /** The web receiver's own zoom level. */
  webZoom:       number;
  connectWeb:    (opts: WebConnectOptions, startHz?: number, mode?: DemodMode) => void;
  disconnectWeb: () => void;

  // Per-demod metrics keyed by demodId.
  // Updated at ~4 Hz — read via subscribeMetrics or selectMetrics(id).
  metricsById: Record<string, SignalMetrics>;

  // High-frequency data bypasses React state entirely.
  // Subscribe via subscribeWaterfall / subscribeMetrics.
  _waterfallSubs: Set<(line: WaterfallLine) => void>;
  _metricsSubs:   Set<(m: SignalMetrics) => void>;

  // ── Connection ─────────────────────────────────────────────────────────────
  start:            () => Promise<void>;
  refreshDevices:   () => Promise<void>;
  connectDevice:    (deviceId?: string) => Promise<void>;
  disconnectDevice: () => Promise<void>;
  disconnectHub:    () => Promise<void>;

  // ── Hardware ───────────────────────────────────────────────────────────────
  // These touch the hardware LO — only needed when moving outside the current span.
  setHwCenter:  (hz: number) => Promise<void>;
  setSampleRate:(hz: number) => Promise<void>;
  setGainStage: (stage: string, value: number) => Promise<void>;
  setAgc:       (enabled: boolean) => Promise<void>;
  setOption:    (id: string, value: string) => Promise<void>;

  // ── View (client-side only, never sent to server) ──────────────────────────
  setViewCenter:(hz: number) => void;
  setZoom:      (start: number, end: number) => void;
  setActiveDemod:(id: string | null) => void;

  // ── Demodulator lifecycle ──────────────────────────────────────────────────
  // The server owns demod state — these commands mutate it and wait for
  // the resulting DeviceState push to update the local demods array.
  createDemod:     (hz: number, mode: DemodMode, loHz: number, hiHz: number) => Promise<string | null>;
  updateDemod:     (id: string, hz: number, mode: DemodMode, loHz: number, hiHz: number) => Promise<void>;
  destroyDemod:    (id: string) => Promise<void>;
  destroyAllDemods:() => Promise<void>;
  setSquelch:      (demodId: string, db: number, enabled: boolean) => Promise<void>;

  // ── Audio ──────────────────────────────────────────────────────────────────
  setVolume:       (vol: number) => void;
  setMuted:        (muted: boolean) => void;
  setNoiseBlanker: (enabled: boolean) => void;
  setNotchFilter:  (enabled: boolean) => void;

  // ── Bypass subscriptions ───────────────────────────────────────────────────
  subscribeWaterfall: (fn: (line: WaterfallLine) => void) => () => void;
  subscribeMetrics:   (fn: (m: SignalMetrics) => void) => () => void;
}

// ── Store ─────────────────────────────────────────────────────────────────────

export const useReceiverStore = create<ReceiverStore>((set, get) => {
  const hub = getConnection();

  // ── The backends ───────────────────────────────────────────────────────────
  const patchState = (fn: (s: ReceiverState) => ReceiverState) => set(s => ({ state: fn(s.state) }));

  const webBackend = createWebBackend({
    getState:   () => get().state,
    patchState,
    setStatus:  (st, msg) => set(s => ({
      connectionStatus: st,
      webError: st === 'Error' ? (msg ?? 'Connection failed') : (st === 'Receiving' ? null : s.webError),
      backend: st === 'Disconnected' ? 'hub' : s.backend,
    })),
    emitWaterfall: l => get()._waterfallSubs.forEach(fn => fn(l)),
    onZoom: z => { if (get().webZoom !== z) set({ webZoom: z }); },
    emitMetrics:   m => {
      set(s => ({ metricsById: { ...s.metricsById, [m.demodId]: m } }));
      get()._metricsSubs.forEach(fn => fn(m));
    },
  });

  const hubBackend = createHubBackend({
    getState: () => get().state,
    patchState,
    invoke: (method, ...args) => invoke(method, ...args),
    radio: () => get().radio,
  });

  /** Pushes from the server only matter while the radio on this computer is the one in use. */
  const hubActive = () => get().backend === 'hub';

  // ── Server → client handlers ───────────────────────────────────────────────

  listenForPresence();
  listenForControls();

  // Sent before the new state, so the demodulator is still in the list here.
  hub.on(Push.DemodDropped, (id: string, hz: number) => {
    if (!hubActive() || selectTuned(get())?.id !== id) return;
    useControls.setState({ lost: { hz } });
    say(`${(hz / 1e6).toFixed(4)} MHz is no longer covered`);
  });

  hub.on(Push.WaterfallLine, (line: WaterfallLine) => {
    if (!hubActive()) return;
    get()._waterfallSubs.forEach(fn => fn(line));
  });

  // The server sends the demodulator's id and its metrics as two arguments.
  hub.on(Push.Metrics, (demodId: string, metrics: SignalMetrics) => {
    if (!hubActive() || !metrics) return;
    const m = { ...metrics, demodId };
    set(s => ({ metricsById: { ...s.metricsById, [m.demodId]: m } }));
    get()._metricsSubs.forEach(fn => fn(m));
  });

  hub.on(Push.DeviceState, (ds: DeviceState) => {
    if (!hubActive()) return;
    // A radio that has just (re)started gets a fresh picture feed, so the waterfall cannot be left holding a stream from before.
    const starting = ds.connected && !get().radio;
    set(s => {
      const hw = s.state.hardware;
      const newHw: HardwareState = {
        hwCenterHz:   ds.hwCenterHz   > 0 ? ds.hwCenterHz   : hw.hwCenterHz,
        sampleRateHz: ds.sampleRateHz > 0 ? ds.sampleRateHz : hw.sampleRateHz,
        spanLowHz:    (ds.hwCenterHz   > 0 ? ds.hwCenterHz   : hw.hwCenterHz)
                        - (ds.sampleRateHz > 0 ? ds.sampleRateHz : hw.sampleRateHz) / 2,
        spanHighHz:   (ds.hwCenterHz   > 0 ? ds.hwCenterHz   : hw.hwCenterHz)
                        + (ds.sampleRateHz > 0 ? ds.sampleRateHz : hw.sampleRateHz) / 2,
      };

      // Keep viewCenterHz clamped within the new span
      const view      = s.state.view;
      const newView   = {
        ...view,
        viewCenterHz: Math.max(newHw.spanLowHz, Math.min(newHw.spanHighHz, view.viewCenterHz)),
        // If the active demod no longer exists, clear the selection
        activeDemodId: ds.demods.some(d => d.id === view.activeDemodId)
          ? view.activeDemodId
          : null,
      };

      return {
        state: {
          ...s.state,
          hardware: newHw,
          view:     newView,
          demods:   ds.demods,
        },
        radio: ds.connected && ds.capabilities
          ? { backend: ds.backend, model: ds.model, serial: ds.serial, agc: ds.agc, gains: ds.gains, options: ds.options, capabilities: ds.capabilities, profile: ds.profile ?? null, warning: ds.warning ?? null }
          : null,
        connectionStatus: ds.connected ? 'Receiving' : 'Connected',
      };
    });
    if (starting) startWaterfallStream();
  });

  hub.on(Push.DeviceList, (devices: DeviceInfo[]) => {
    set({ availableDevices: devices });
  });

  hub.on(Push.RadioDrivers, (drivers: DriverStatus[]) => {
    set({ drivers });
  });

  hub.onreconnecting(() => set({ connectionStatus: 'Reconnecting', hubUp: false }));
  hub.onreconnected(()   => { set({ connectionStatus: 'Connected', hubUp: true }); startWaterfallStream(); });
  hub.onclose(()         => set({ connectionStatus: 'Disconnected', hubUp: false }));

  // ── Waterfall stream ───────────────────────────────────────────────────────

  let _streamAbort: AbortController | null = null;

  function startWaterfallStream() {
    _streamAbort?.abort();
    _streamAbort = new AbortController();
    const signal = _streamAbort.signal;

    (async () => {
      try {
        const stream = hub.stream(Invoke.StreamWaterfall);
        const sub = stream.subscribe({
          next:     (line: WaterfallLine) => {
            if (signal.aborted || !hubActive()) return;
            // Say which frequencies this row covers, so rows drawn before the radio's center moved stay where they were
            // and the new area fills in from the live rows (as on a web receiver) instead of the old picture sliding along.
            if (line.loHz === undefined) {
              const hw = get().state.hardware;
              if (hw.sampleRateHz > 0) { line.loHz = hw.hwCenterHz - hw.sampleRateHz / 2; line.hiHz = hw.hwCenterHz + hw.sampleRateHz / 2; }
            }
            get()._waterfallSubs.forEach(fn => fn(line));
          },
          error:    e  => {
            if (signal.aborted) return;
            console.error('[waterfall]', e);
            setTimeout(() => { if (!signal.aborted && get().hubUp) startWaterfallStream(); }, 1000);
          },
          complete: () => {},
        });
        signal.addEventListener('abort', () => sub.dispose());
      } catch (e) {
        if (!signal.aborted) console.error('[waterfall stream]', e);
      }
    })();
  }

  // ── Invoke helper ──────────────────────────────────────────────────────────

  async function invoke<T = void>(method: string, ...args: unknown[]): Promise<T | null> {
    if (hub.state !== HubConnectionState.Connected) {
      console.warn(`[invoke] hub not ready (${hub.state}), dropping: ${method}`);
      return null;
    }
    return await hub.invoke<T>(method, ...args);
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  return {
    state:             DEFAULT_RECEIVER_STATE,
    connectionStatus:  'Disconnected',
    hubUp:             false,
    availableDevices:  [],
    drivers:           [],
    radio:             null,
    backend:           'hub',
    hub:               hubBackend,
    web:               webBackend,
    webError:          null,
    webPage:           null,
    webHost:           null,
    webPort:           null,
    webZoom:           4,
    metricsById:       {},
    _waterfallSubs:    new Set(),
    _metricsSubs:      new Set(),

    // ── Connection ───────────────────────────────────────────────────────────

    async start() {
      if (DEMO) {
        if (webBackend.active) return;   // already on (start can run twice in development)
        set({ backend: 'web', webError: null, webPage: null, webHost: DEMO_RECEIVER.host, webPort: DEMO_RECEIVER.port, webZoom: 8 });
        webBackend.connect(DEMO_RECEIVER, 14_074_000, 'USB', 8);
        return;
      }
      if (hub.state !== HubConnectionState.Disconnected) return;
      if (hubActive()) set({ connectionStatus: 'Connecting' });
      try {
        await hub.start();
        set({ hubUp: true });
        if (hubActive()) set({ connectionStatus: 'Connected' });
        startWaterfallStream();
        void invoke(Invoke.ListDevices);   // so the Radio module knows right away whether a local radio exists
      } catch {
        // No local hub (e.g. static hosting) — that's fine, web receivers still work.
        if (hubActive()) set({ connectionStatus: 'Disconnected' });
      }
    },

    connectWeb(opts, startHz, mode) {
      if (DEMO) return;   // no receiver but the pretend one
      set({ backend: 'web', webError: null, webPage: `${opts.secure ? 'https' : 'http'}://${opts.host}:${opts.port}/`, webHost: opts.host, webPort: opts.port, webZoom: 4 });
      webBackend.connect(opts, startHz, mode);
      // Connecting is the user's own action, so the browser lets the audio start with it.
      if (useSettings.getState().global.listenOnConnect) void webAudio.setEnabled(true);
    },

    disconnectWeb() {
      if (DEMO) return;
      webBackend.disconnect();
      // Back to the local side: the server link may well still be up, so say so rather than 'Disconnected'.
      set({ backend: 'hub', webHost: null, webPort: null, connectionStatus: hub.state === HubConnectionState.Connected ? 'Connected' : 'Disconnected' });
    },

    async refreshDevices() {
      await invoke(Invoke.ListDevices);
    },

    async connectDevice(deviceId = '') {
      if (DEMO) return;
      if (someoneElseHolds('Changing radios needs the controls.')) return;
      const { hardware } = get().state;
      // Frequency and rate of 0 keep what the server used last; the radio picks the nearest rate it offers.
      await invoke(Invoke.Connect, { deviceId, frequencyHz: hardware.hwCenterHz, sampleRateHz: hardware.sampleRateHz });
    },

    async disconnectDevice() {
      if (someoneElseHolds('Stopping the radio needs the controls.')) return;
      _streamAbort?.abort();
      await invoke(Invoke.Disconnect);
    },

    async disconnectHub() {
      _streamAbort?.abort();
      if (hub.state !== HubConnectionState.Disconnected) {
        set({ connectionStatus: 'Disconnected', hubUp: false });
        await hub.stop();
      }
    },

    // ── Hardware ─────────────────────────────────────────────────────────────

    async setHwCenter(hz) { await selectBackend(get()).recenter(hz); },
    async setSampleRate(hz) { await hubBackend.setSampleRate(hz); },

    // The server answers each of these with a DeviceState, which is what updates the screen.
    async setGainStage(stage, value) { await invoke(Invoke.SetGainStage, { stage, value }); },
    async setAgc(enabled)            { await invoke(Invoke.SetAgc, { enabled }); },
    async setOption(id, value)       { await invoke(Invoke.SetOption, { id, value }); },

    // ── View (client-side only) ───────────────────────────────────────────────

    setViewCenter(hz) {
      set(s => ({ state: { ...s.state, view: { ...s.state.view, viewCenterHz: hz } } }));
    },

    setZoom(start, end) {
      set(s => ({ state: { ...s.state, view: { ...s.state.view, zoomStart: start, zoomEnd: end } } }));
    },

    setActiveDemod(id) {
      set(s => ({ state: { ...s.state, view: { ...s.state.view, activeDemodId: id } } }));
    },

    // ── Demodulator lifecycle ─────────────────────────────────────────────────

    createDemod: (hz, mode, loHz, hiHz) => selectBackend(get()).tune(null, hz, mode, loHz, hiHz),
    updateDemod: async (id, hz, mode, loHz, hiHz) => { await selectBackend(get()).tune(id, hz, mode, loHz, hiHz); },
    destroyDemod: id => selectBackend(get()).removeDemod(id),
    destroyAllDemods: () => selectBackend(get()).removeAllDemods(),
    setSquelch: (demodId, db, enabled) => selectBackend(get()).setSquelch(demodId, db, enabled),

    // ── Audio ─────────────────────────────────────────────────────────────────

    setVolume: vol => {
      const v = Math.max(0, Math.min(1, vol));
      webAudio.setVolume(v, get().state.muted);
      set(s => ({ state: { ...s.state, volume: v } }));
    },
    setMuted: muted => {
      webAudio.setVolume(get().state.volume, muted);
      set(s => ({ state: { ...s.state, muted } }));
    },
    setNoiseBlanker: enabled => set(s => ({ state: { ...s.state, noiseBlanker: enabled } })),
    setNotchFilter:  enabled => set(s => ({ state: { ...s.state, notchFilter: enabled } })),

    // ── Bypass subscriptions ───────────────────────────────────────────────────

    subscribeWaterfall(fn) {
      get()._waterfallSubs.add(fn);
      return () => { get()._waterfallSubs.delete(fn); };
    },

    subscribeMetrics(fn) {
      get()._metricsSubs.add(fn);
      return () => { get()._metricsSubs.delete(fn); };
    },
  };
});

// ── Selectors ─────────────────────────────────────────────────────────────────

/** The backend in use. Ask this, not which kind it is. */
export const selectBackend = (s: ReceiverStore): RadioBackend => s[s.backend];

/** The demodulator you are tuned to, whatever kind of radio: a web receiver's one channel, or the selected channel of a radio on this computer. */
export const selectTuned = (s: ReceiverStore) => selectBackend(s).tuned(s.state);

/** True while a web receiver (not the radio on this computer) is in use. */
export const selectOnWeb = (s: ReceiverStore) => s.backend === 'web';

export const selectHardware    = (s: ReceiverStore) => s.state.hardware;
export const selectRadio       = (s: ReceiverStore) => s.radio;
export const selectView        = (s: ReceiverStore) => s.state.view;
export const selectDemods      = (s: ReceiverStore) => s.state.demods;
export const selectStatus      = (s: ReceiverStore) => s.connectionStatus;
export const selectDevices     = (s: ReceiverStore) => s.availableDevices;
export const selectMetrics     = (id: string) => (s: ReceiverStore) => s.metricsById[id] ?? null;
export const selectActiveDemod = (s: ReceiverStore) =>
  s.state.demods.find(d => d.id === s.state.view.activeDemodId) ?? null;