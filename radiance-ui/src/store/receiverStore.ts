import { create } from 'zustand';
import { getConnection, HubConnectionState, Push, Invoke } from '../lib/signalr';
import { useSettings } from './settingsStore';
import { canRetune } from '../lib/auth';
import {
  type ReceiverState,
  type HardwareState,
  type DeviceInfo,
  type DeviceState,
  type SignalMetrics,
  type WaterfallLine,
  type ConnectionStatus,
  type DemodMode,
  type RadioCapabilities,
  DEFAULT_RECEIVER_STATE,
  isInSpan,
} from '../types/radio';
import { createKiwiController, KIWI_DEMOD_ID } from '../backends/kiwi/kiwiController';
import { kiwiAudio } from '../backends/kiwi/KiwiAudio';
import type { KiwiConnectOptions } from '../backends/kiwi/KiwiSession';

export type BackendKind = 'hub' | 'kiwi';

/** The connected local radio: what it is, its current gain and option values, and what it can do (the controls are drawn from that). */
export interface RadioInfo {
  backend: string; model: string; serial: string;
  agc: boolean;
  gains: Record<string, number>;
  options: Record<string, string>;
  capabilities: RadioCapabilities;
}

const OUT_OF_SPAN = 'That frequency is outside what the radio is covering now, and your account cannot retune it.';

// ── Store shape ───────────────────────────────────────────────────────────────

interface ReceiverStore {
  state:             ReceiverState;
  connectionStatus:  ConnectionStatus;
  /** Whether the link to the Radiance server is up. Separate from connectionStatus, which follows whichever radio is active (a web receiver too). */
  hubUp:             boolean;
  availableDevices:  DeviceInfo[];
  /** The connected local radio, or null when none is. */
  radio:             RadioInfo | null;

  // Which source feeds the rack: the local SignalR hub, or a remote KiwiSDR
  // reached directly from the browser.
  backend:       BackendKind;
  kiwiError:     string | null;
  kiwiHost:      string | null;
  kiwiPort:      number | null;
  kiwiZoom:      number;
  kiwiConnect:   (opts: KiwiConnectOptions, startHz?: number, mode?: DemodMode) => void;
  kiwiDisconnect:() => void;
  kiwiZoomBy:    (delta: number) => void;
  kiwiZoomAt:    (zoomIn: boolean, pivotHz: number, pivotFrac: number) => void;
  kiwiPanBy:     (deltaHz: number) => number;
  kiwiSetView:   (zoom: number, centerHz: number) => void;
  kiwiSelectProfile: (id: string) => void;
  kiwiSetAgc:    (p: Partial<import('../backends/kiwi/KiwiSession').KiwiAgc>) => void;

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

  // ── Kiwi backend bridge ────────────────────────────────────────────────────
  const kiwi = createKiwiController({
    getState:   () => get().state,
    patchState: fn => set(s => ({ state: fn(s.state) })),
    setStatus:  (st, msg) => set(s => ({
      connectionStatus: st,
      kiwiError: st === 'Error' ? (msg ?? 'Connection failed') : (st === 'Receiving' ? null : s.kiwiError),
      backend: st === 'Disconnected' ? 'hub' : s.backend,
    })),
    emitWaterfall: l => get()._waterfallSubs.forEach(fn => fn(l)),
    onZoom: z => { if (get().kiwiZoom !== z) set({ kiwiZoom: z }); },
    emitMetrics:   m => {
      set(s => ({ metricsById: { ...s.metricsById, [m.demodId]: m } }));
      get()._metricsSubs.forEach(fn => fn(m));
    },
  });
  const isKiwi = () => get().backend === 'kiwi';

  // ── Server → client handlers ───────────────────────────────────────────────

  hub.on(Push.WaterfallLine, (line: WaterfallLine) => {
    if (isKiwi()) return;
    get()._waterfallSubs.forEach(fn => fn(line));
  });

  // The server sends the demodulator's id and its metrics as two arguments.
  hub.on(Push.Metrics, (demodId: string, metrics: SignalMetrics) => {
    if (isKiwi() || !metrics) return;
    const m = { ...metrics, demodId };
    set(s => ({ metricsById: { ...s.metricsById, [m.demodId]: m } }));
    get()._metricsSubs.forEach(fn => fn(m));
  });

  hub.on(Push.DeviceState, (ds: DeviceState) => {
    if (isKiwi()) return;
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
          ? { backend: ds.backend, model: ds.model, serial: ds.serial, agc: ds.agc, gains: ds.gains, options: ds.options, capabilities: ds.capabilities }
          : null,
        connectionStatus: ds.connected ? 'Receiving' : 'Connected',
      };
    });
    if (starting) startWaterfallStream();
  });

  hub.on(Push.DeviceList, (devices: DeviceInfo[]) => {
    set({ availableDevices: devices });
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
            if (signal.aborted || isKiwi()) return;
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
    radio:             null,
    backend:           'hub',
    kiwiError:         null,
    kiwiHost:          null,
    kiwiPort:          null,
    kiwiZoom:          4,
    metricsById:       {},
    _waterfallSubs:    new Set(),
    _metricsSubs:      new Set(),

    // ── Connection ───────────────────────────────────────────────────────────

    async start() {
      if (hub.state !== HubConnectionState.Disconnected) return;
      if (!isKiwi()) set({ connectionStatus: 'Connecting' });
      try {
        await hub.start();
        set({ hubUp: true });
        if (!isKiwi()) set({ connectionStatus: 'Connected' });
        startWaterfallStream();
        void invoke(Invoke.ListDevices);   // so the Radio module knows right away whether a local radio exists
      } catch {
        // No local hub (e.g. static hosting) — that's fine, Kiwi mode still works.
        if (!isKiwi()) set({ connectionStatus: 'Disconnected' });
      }
    },

    kiwiConnect(opts, startHz, mode) {
      set({ backend: 'kiwi', kiwiError: null, kiwiHost: opts.host, kiwiPort: opts.port, kiwiZoom: 4 });
      kiwi.connect(opts, startHz, mode);
      // Connecting is the user's own action, so the browser lets the audio start with it.
      if (useSettings.getState().global.listenOnConnect) void kiwiAudio.setEnabled(true);
    },

    kiwiDisconnect() {
      kiwi.disconnect();
      // Back to the local side: the server link may well still be up, so say so rather than 'Disconnected'.
      set({ backend: 'hub', kiwiHost: null, kiwiPort: null, connectionStatus: hub.state === HubConnectionState.Connected ? 'Connected' : 'Disconnected' });
    },

    kiwiZoomBy(delta) { kiwi.zoomBy(delta); },
    kiwiZoomAt(zoomIn, pivotHz, pivotFrac) { kiwi.zoomAt(zoomIn, pivotHz, pivotFrac); },
    kiwiPanBy(deltaHz) { return kiwi.panBy(deltaHz); },
    kiwiSetView(zoom, centerHz) { kiwi.setView(zoom, centerHz); },
    kiwiSelectProfile(id) { kiwi.selectProfile(id); },
    kiwiSetAgc(p) { kiwi.setAgc(p); },

    async refreshDevices() {
      await invoke(Invoke.ListDevices);
    },

    async connectDevice(deviceId = '') {
      const { hardware } = get().state;
      // Frequency and rate of 0 keep what the server used last; the radio picks the nearest rate it offers.
      await invoke(Invoke.Connect, { deviceId, frequencyHz: hardware.hwCenterHz, sampleRateHz: hardware.sampleRateHz });
    },

    async disconnectDevice() {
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

    async setHwCenter(hz) {
      if (isKiwi()) { kiwi.recenter(hz); return; }
      // Optimistic update — server will confirm via DeviceState push
      set(s => {
        const sr = s.state.hardware.sampleRateHz;
        return { state: { ...s.state, hardware: {
          ...s.state.hardware,
          hwCenterHz: hz,
          spanLowHz:  hz - sr / 2,
          spanHighHz: hz + sr / 2,
        }}};
      });
      await invoke(Invoke.SetHwCenter, { hz });
    },

    async setSampleRate(hz) {
      set(s => {
        const center = s.state.hardware.hwCenterHz;
        return { state: { ...s.state, hardware: {
          ...s.state.hardware,
          sampleRateHz: hz,
          spanLowHz:    center - hz / 2,
          spanHighHz:   center + hz / 2,
        }}};
      });
      await invoke(Invoke.SetSampleRate, { sps: hz });
    },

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

    async createDemod(hz, mode, loHz, hiHz) {
      if (isKiwi()) {
        // A Kiwi channel has exactly one demodulator — "create" just retunes it.
        if (!isInSpan(get().state.hardware, hz)) kiwi.recenter(hz);
        kiwi.tune(hz, mode, loHz, hiHz);
        return KIWI_DEMOD_ID;
      }
      const { hardware } = get().state;

      // If outside the current span, retune hardware first.
      // The server would also do this, but retuning here first keeps the
      // optimistic hardware state consistent before the DeviceState push arrives.
      if (!isInSpan(hardware, hz)) {
        if (!canRetune()) throw new Error(OUT_OF_SPAN);
        await get().setHwCenter(hz);
      }

      const id = await invoke<string>(Invoke.CreateDemod, {
        id:           '',    // let server assign
        frequencyHz:  hz,
        mode,
        filterLowHz:  loHz,
        filterHighHz: hiHz,
      });

      // Server push will update demods[] — but set activeDemodId immediately
      // so the UI responds without waiting for the round-trip
      if (id) {
        set(s => ({ state: { ...s.state, view: { ...s.state.view, activeDemodId: id } } }));
      }
      return id;
    },

    async updateDemod(id, hz, mode, loHz, hiHz) {
      if (isKiwi()) {
        if (!isInSpan(get().state.hardware, hz)) kiwi.recenter(hz);
        kiwi.tune(hz, mode, loHz, hiHz);
        return;
      }
      const { hardware } = get().state;
      if (!isInSpan(hardware, hz)) {
        if (!canRetune()) throw new Error(OUT_OF_SPAN);
        await get().setHwCenter(hz);
      }
      await invoke(Invoke.UpdateDemod, { id, frequencyHz: hz, mode, filterLowHz: loHz, filterHighHz: hiHz });
    },

    async destroyDemod(id) {
      if (isKiwi()) return;   // the Kiwi channel can't be removed, only disconnected
      await invoke(Invoke.DestroyDemod, { id });
      // If this was the active demod, clear the selection
      set(s => ({
        state: {
          ...s.state,
          view: {
            ...s.state.view,
            activeDemodId: s.state.view.activeDemodId === id ? null : s.state.view.activeDemodId,
          },
        },
      }));
    },

    async destroyAllDemods() {
      if (isKiwi()) return;
      await invoke(Invoke.DestroyAllDemods);
      set(s => ({ state: { ...s.state, view: { ...s.state.view, activeDemodId: null } } }));
    },

    async setSquelch(demodId, db, enabled) {
      if (isKiwi()) return;   // TODO: client-side squelch gate for Kiwi audio
      await invoke(Invoke.SetSquelch, { demodId, db, enabled });
    },

    // ── Audio ─────────────────────────────────────────────────────────────────

    setVolume: vol => {
      const v = Math.max(0, Math.min(1, vol));
      kiwiAudio.setVolume(v, get().state.muted);
      set(s => ({ state: { ...s.state, volume: v } }));
    },
    setMuted: muted => {
      kiwiAudio.setVolume(get().state.volume, muted);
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

/** The demodulator you are tuned to, whatever kind of radio: a web receiver's one channel, or the selected channel of a radio on this computer. */
export const selectTuned = (s: ReceiverStore) => s.backend === 'kiwi'
  ? s.state.demods.find(d => d.id === KIWI_DEMOD_ID)
  : (s.state.demods.find(d => d.id === s.state.view.activeDemodId) ?? s.state.demods[0]);

export const selectHardware    = (s: ReceiverStore) => s.state.hardware;
export const selectRadio       = (s: ReceiverStore) => s.radio;
export const selectView        = (s: ReceiverStore) => s.state.view;
export const selectDemods      = (s: ReceiverStore) => s.state.demods;
export const selectStatus      = (s: ReceiverStore) => s.connectionStatus;
export const selectDevices     = (s: ReceiverStore) => s.availableDevices;
export const selectMetrics     = (id: string) => (s: ReceiverStore) => s.metricsById[id] ?? null;
export const selectActiveDemod = (s: ReceiverStore) =>
  s.state.demods.find(d => d.id === s.state.view.activeDemodId) ?? null;