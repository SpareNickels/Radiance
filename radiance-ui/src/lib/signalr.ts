import {
  HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
} from '@microsoft/signalr';

// Single hub connection shared across the whole app.
// Only the store should import this — nothing else should call hub methods directly.

let _connection: HubConnection | null = null;

export function getConnection(): HubConnection {
  if (!_connection) {
    _connection = new HubConnectionBuilder()
      .withUrl('/hubs/radio')
      .withAutomaticReconnect([0, 1000, 3000, 5000, 10_000])
      .build();
  }
  return _connection;
}

export { HubConnectionState };

// ── Push: server → client ─────────────────────────────────────────────────────
// Mirror of RadioHubMethods.Push on the server.

export const Push = {
  WaterfallLine: 'WaterfallLine',
  DeviceState:   'DeviceState',
  DeviceList:    'DeviceList',
  Metrics:       'Metrics',   // SignalMetrics — now carries a demodId
  Audio:         'Audio',     // DemodAudio — per-demod encoded PCM
} as const;

// ── Invoke: client → server ───────────────────────────────────────────────────
// Mirror of RadioHubMethods.Invoke on the server.

export const Invoke = {
  // Device lifecycle
  ListDevices:  'ListDevices',
  Connect:      'Connect',
  Disconnect:   'Disconnect',

  // Hardware (moves the LO — affects the whole span)
  SetHwCenter:  'SetHwCenter',
  SetSampleRate:'SetSampleRate',
  SetGainStage: 'SetGainStage',
  SetAgc:       'SetAgc',
  SetOption:    'SetOption',

  // Demodulator lifecycle
  CreateDemod:     'CreateDemod',
  UpdateDemod:     'UpdateDemod',
  DestroyDemod:    'DestroyDemod',
  DestroyAllDemods:'DestroyAllDemods',
  SetSquelch:      'SetSquelch',     // now requires a demodId

  // Streams
  StreamWaterfall: 'StreamWaterfall',
  StreamAudio:     'StreamAudio',    // per-demod, requires a demodId
} as const;