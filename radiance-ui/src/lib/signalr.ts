import {
  HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
} from '@microsoft/signalr';
import { deviceId } from './device';

// Single hub connection shared across the whole app.
// Only the store should import this — nothing else should call hub methods directly.

let _connection: HubConnection | null = null;

export function getConnection(): HubConnection {
  if (!_connection) {
    _connection = new HubConnectionBuilder()
      .withUrl(`/hubs/radio?device=${deviceId()}`)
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
  RadioDrivers:  'RadioDrivers', // the state of each kind of radio's software
  Metrics:       'Metrics',   // SignalMetrics — now carries a demodId
  Presence:      'Presence',  // who is connected (owners only)
  Removed:       'Removed',   // an owner is disconnecting this device
  Audio:         'Audio',     // DemodAudio — per-demod encoded PCM
  Controls:      'Controls',     // who is at the controls, as this connection sees it
  DemodDropped:  'DemodDropped', // the radio moved away from a demodulator, so it is gone
} as const;

// ── Invoke: client → server ───────────────────────────────────────────────────
// Mirror of RadioHubMethods.Invoke on the server.

export const Invoke = {
  // Device lifecycle
  ListDevices:  'ListDevices',
  SaveRadioProfile: 'SaveRadioProfile',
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

  // Who is at the controls
  TakeControls:    'TakeControls',
  ReleaseControls: 'ReleaseControls',
  RequestControls: 'RequestControls',
  CancelRequest:   'CancelRequest',
  AnswerRequest:   'AnswerRequest',
  GiveControls:    'GiveControls',     // owners only
  ControlActivity: 'ControlActivity',

  // Who is connected (owners only)
  GetPresence:      'GetPresence',
  RemoveConnection: 'RemoveConnection',

  // Streams
  StreamWaterfall: 'StreamWaterfall',
  StreamAudio:     'StreamAudio',    // per-demod, requires a demodId
} as const;