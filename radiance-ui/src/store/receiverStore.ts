import { create } from 'zustand';
import { getConnection, HubConnectionState, Push, Invoke } from '../lib/signalr';
import { useSettings } from './settingsStore';
import {
  type ReceiverState,
  type HardwareState,
  type DeviceInfo,
  type DeviceState,
  type SignalMetrics,
  type WaterfallLine,
  type ConnectionStatus,
  type DemodMode,
  type AntennaPort,
  DEFAULT_RECEIVER_STATE,
  isInSpan,
} from '../types/radio';
import { createKiwiController, KIWI_DEMOD_ID } from '../backends/kiwi/kiwiController';
import { kiwiAudio } from '../backends/kiwi/KiwiAudio';
import type { KiwiConnectOptions } from '../backends/kiwi/KiwiSession';

export type BackendKind = 'hub' | 'kiwi';

// ── Store shape ───────────────────────────────────────────────────────────────

interface ReceiverStore {
  state:             ReceiverState;
  connectionStatus:  ConnectionStatus;
  availableDevices:  DeviceInfo[];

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
  connectDevice:    (serial?: string) => Promise<void>;
  disconnectDevice: () => Promise<void>;
  disconnectHub:    () => Promise<void>;

  // ── Hardware ───────────────────────────────────────────────────────────────
  // These touch the hardware LO — only needed when moving outside the current span.
  setHwCenter:  (hz: number) => Promise<void>;
  setSampleRate:(hz: number) => Promise<void>;
  setGain:      (db: number, agc: boolean) => Promise<void>;
  setAntenna:   (port: AntennaPort) => Promise<void>;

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

  hub.on(Push.Metrics, (m: SignalMetrics) => {
    if (isKiwi()) return;
    set(s => ({ metricsById: { ...s.metricsById, [m.demodId]: m } }));
    get()._metricsSubs.forEach(fn => fn(m));
  });

  hub.on(Push.DeviceState, (ds: DeviceState) => {
    if (isKiwi()) return;
    set(s => {
      const hw = s.state.hardware;
      const newHw: HardwareState = {
        hwCenterHz:   ds.hwCenterHz   > 0 ? ds.hwCenterHz   : hw.hwCenterHz,
        sampleRateHz: ds.sampleRateHz > 0 ? ds.sampleRateHz : hw.sampleRateHz,
        gainDb:       ds.gainDb,
        agcEnabled:   ds.agcEnabled,
        lnaState:     hw.lnaState,   // server doesn't push this explicitly
        antenna:      (ds.antenna as AntennaPort) ?? hw.antenna,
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
        connectionStatus: ds.connected ? 'Receiving' : 'Connected',
      };
    });
  });

  hub.on(Push.DeviceList, (devices: DeviceInfo[]) => {
    set({ availableDevices: devices });
  });

  hub.onreconnecting(() => set({ connectionStatus: 'Reconnecting' }));
  hub.onreconnected(()   => { set({ connectionStatus: 'Connected' }); startWaterfallStream(); });
  hub.onclose(()         => set({ connectionStatus: 'Disconnected' }));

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
            get()._waterfallSubs.forEach(fn => fn(line));
          },
          error:    e  => { if (!signal.aborted) console.error('[waterfall]', e); },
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
    availableDevices:  [],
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
      set({ backend: 'hub', kiwiHost: null, kiwiPort: null, connectionStatus: 'Disconnected' });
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

    async connectDevice(serial = '') {
      const { hardware } = get().state;
      await invoke(Invoke.Connect, {
        serial,
        frequencyHz:  hardware.hwCenterHz,
        sampleRateHz: hardware.sampleRateHz,
        lnaState:     hardware.lnaState,
        agc:          hardware.agcEnabled,
        antenna:      0,
      });
    },

    async disconnectDevice() {
      _streamAbort?.abort();
      await invoke(Invoke.Disconnect);
    },

    async disconnectHub() {
      _streamAbort?.abort();
      if (hub.state !== HubConnectionState.Disconnected) {
        set({ connectionStatus: 'Disconnected' });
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

    async setGain(db, agc) {
      set(s => ({ state: { ...s.state, hardware: { ...s.state.hardware, gainDb: db, agcEnabled: agc } } }));
      await invoke(Invoke.SetGain, { db, agc });
    },

    async setAntenna(port) {
      set(s => ({ state: { ...s.state, hardware: { ...s.state.hardware, antenna: port } } }));
      await invoke(Invoke.SetAntenna, { port });
    },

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

export const selectHardware    = (s: ReceiverStore) => s.state.hardware;
export const selectView        = (s: ReceiverStore) => s.state.view;
export const selectDemods      = (s: ReceiverStore) => s.state.demods;
export const selectStatus      = (s: ReceiverStore) => s.connectionStatus;
export const selectDevices     = (s: ReceiverStore) => s.availableDevices;
export const selectMetrics     = (id: string) => (s: ReceiverStore) => s.metricsById[id] ?? null;
export const selectActiveDemod = (s: ReceiverStore) =>
  s.state.demods.find(d => d.id === s.state.view.activeDemodId) ?? null;