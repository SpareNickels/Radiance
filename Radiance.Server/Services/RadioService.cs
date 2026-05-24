using Microsoft.AspNetCore.SignalR;
using Radiance.Server.Dsp;
using Radiance.Server.Hubs;
using Radiance.Server.Native;
using Radiance.Shared;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Radiance.Server.Services;

/// <summary>
/// Owns the SDRplay hardware session and the DSP pipeline.
/// All public methods are safe to call from SignalR hub handlers (thread-pool threads).
/// SDRplay callbacks fire on a native thread — they write only into pipeline-owned
/// state and never touch the fields guarded by _lock here.
///
/// Lifetime: singleton, disposed on application shutdown.
/// </summary>
public sealed class RadioService : IDisposable
{
    private readonly IHubContext<RadioHub, IRadioClient> _hub;
    private readonly ILogger<RadioService> _log;

    // ── Lock ──────────────────────────────────────────────────────────────────
    // Protects all mutable state below against concurrent hub handler calls.
    // Never held across a blocking SDRplay API call — those are synchronous
    // and complete quickly, but we want to keep the lock scope minimal.
    private readonly object _lock = new();

    // ── SDRplay session state ─────────────────────────────────────────────────
    private SdrPlayDevice _device;
    private IntPtr _deviceParams;  // sdrplay_api_DeviceParamsT**
    private IntPtr _devParams;     // sdrplay_api_DevParamsT*       (offset 0)
    private IntPtr _rxChannelA;    // sdrplay_api_RxChannelParamsT* (offset 8)
    private bool _deviceSelected;
    private bool _sessionOpen;
    private bool _streaming;

    // ── Hardware configuration ────────────────────────────────────────────────
    // These are the values written to the hardware. Only _hwCenterHz and
    // _sampleRateHz matter for the DSP pipeline — the rest are hardware-only.
    private double _hwCenterHz = 120_500_000;
    private double _sampleRateHz = 2_000_000;
    private int _lnaState = 3;
    private bool _agc = true;
    private int _antenna = 0;

    // ── Pipeline ──────────────────────────────────────────────────────────────
    private PipelineManager? _pipeline;

    // ── Waterfall FPS diagnostics ─────────────────────────────────────────────
    private readonly Stopwatch _wfFpsTimer = Stopwatch.StartNew();
    private long _wfFrames;

    // ── Events ────────────────────────────────────────────────────────────────

    /// <summary>
    /// Fires for each waterfall line (full hardware span, FFT-shifted, dBm).
    /// Raised on a thread-pool thread — subscribers must be thread-safe.
    /// float[] bins are a fresh copy per raise; safe to hold references.
    /// int seq is the pipeline sequence number for frame-drop detection.
    /// </summary>
    public event Action<float[], int>? WaterfallLineReady;

    /// <summary>
    /// Fires for each encoded audio chunk from any active demodulator.
    /// string demodId identifies the source; byte[] pcm is the encoded audio.
    /// Raised on a thread-pool thread — subscribers must be thread-safe.
    /// </summary>
    public event Action<string, byte[]>? AudioReady;

    // ── Construction ──────────────────────────────────────────────────────────

    public RadioService(IHubContext<RadioHub, IRadioClient> hub, ILogger<RadioService> log)
    {
        _hub = hub;
        _log = log;
        // API session opened on demand. Holding it open at idle pins a Windows
        // service connection and prevents other processes from enumerating devices.
    }

    public void Dispose()
    {
        lock (_lock)
        {
            StopStreaming();
            ReleaseDevice();
            CloseApi();
        }
    }

    // ── Device enumeration ────────────────────────────────────────────────────

    /// <summary>
    /// Returns all connected SDRplay devices.
    /// If already streaming, returns the active device without touching the API.
    /// Otherwise opens and closes a temporary API session to enumerate.
    /// </summary>
    public DeviceInfo[] ListDevices()
    {
        lock (_lock)
        {
            if (_streaming)
                return [new DeviceInfo(_device.SerNo, _device.HwVer.ToString(), true)];

            OpenApi();
            try
            {
                SdrPlay.Check(SdrPlay.sdrplay_api_LockDeviceApi(), "LockDeviceApi");
                try
                {
                    var buf = new SdrPlayDevice[8];
                    SdrPlay.Check(SdrPlay.sdrplay_api_GetDevices(buf, out uint count, 8), "GetDevices");
                    _log.LogInformation("ListDevices: found {Count} device(s).", count);
                    return buf
                        .Take((int)count)
                        .Select(d => new DeviceInfo(d.SerNo, d.HwVer.ToString(), false))
                        .ToArray();
                }
                finally
                {
                    SdrPlay.sdrplay_api_UnlockDeviceApi();
                }
            }
            finally
            {
                // Always close — Connect opens its own fresh session
                CloseApi();
            }
        }
    }

    // ── Connect / Disconnect ──────────────────────────────────────────────────

    /// <summary>
    /// Applies the connect command's configuration then selects the device and
    /// starts streaming. Parameters present in the command override retained state;
    /// omitted parameters (zero/default) keep the last-used values.
    /// </summary>
    public void Connect(ConnectCmd cmd)
    {
        lock (_lock)
        {
            if (cmd.FrequencyHz > 0) _hwCenterHz = cmd.FrequencyHz;
            if (cmd.SampleRateHz > 0) _sampleRateHz = cmd.SampleRateHz;
            _lnaState = cmd.LnaState;
            _agc = cmd.Agc;
            _antenna = cmd.Antenna;
            ConnectCore(cmd.Serial);
        }
    }

    /// <summary>
    /// Stops streaming, releases the device, and closes the API session.
    /// Safe to call when not connected.
    /// </summary>
    public void Disconnect()
    {
        lock (_lock)
        {
            StopStreaming();
            ReleaseDevice();
            CloseApi();
            _log.LogInformation("Disconnected.");
        }
    }

    // ── Hardware tuning ───────────────────────────────────────────────────────

    /// <summary>
    /// Retunes the hardware LO to a new center frequency, shifting the entire
    /// captured span. All active demodulators that fall outside the new span
    /// are automatically removed by the pipeline.
    ///
    /// For repositioning a demodulator within the current span, use UpdateDemod —
    /// that requires no hardware change and causes no stream discontinuity.
    /// </summary>
    public void SetHwCenter(double hz)
    {
        lock (_lock)
        {
            _hwCenterHz = hz;
            _pipeline?.SetHwCenter(hz);
            WriteRfHz(hz);
            if (_streaming) Update(ReasonForUpdate.Tuner_Frf, ReasonForUpdateExt.None);
        }
    }

    /// <summary>
    /// Changes the hardware sample rate, which also changes the span width.
    /// The hardware IF bandwidth filter is updated to match.
    /// Active demodulators outside the new span are removed by the pipeline.
    /// </summary>
    public void SetSampleRate(double hz)
    {
        lock (_lock)
        {
            _sampleRateHz = hz;
            _pipeline?.SetSampleRate(hz);
            WriteFsHz(hz);

            // Hardware IF bandwidth should bracket the sample rate.
            // This is a hardware-level setting — independent of any demod filter.
            var hwBw = BwForSampleRate(hz);
            SdrPlayParamOffsets.WriteInt(_rxChannelA, SdrPlayParamOffsets.RxChan_BwType, (int)hwBw);

            if (_streaming) Update(
                ReasonForUpdate.Dev_Fs | ReasonForUpdate.Tuner_BwType,
                ReasonForUpdateExt.None);
        }
    }

    /// <summary>
    /// Adjusts gain. When AGC is disabled, the service converts the requested
    /// dB value to the appropriate LNA state index for the connected hardware.
    /// </summary>
    public void SetGain(SetGainCmd cmd)
    {
        lock (_lock)
        {
            SetAgcCore(cmd.Agc);
            if (!cmd.Agc)
                SetLnaStateCore((int)Math.Round(cmd.Db / -3.0));
        }
    }

    /// <summary>Selects the physical antenna port on the hardware.</summary>
    public void SetAntenna(int antenna)
    {
        lock (_lock)
        {
            _antenna = antenna;
            if (_streaming)
            {
                SdrPlayParamOffsets.WriteInt(_devParams, SdrPlayParamOffsets.DevParams_RspDxAntenna, antenna);
                Update(ReasonForUpdate.None, ReasonForUpdateExt.RspDx_AntennaControl);
            }
        }
    }

    // ── Demodulator lifecycle ─────────────────────────────────────────────────

    /// <summary>
    /// Creates a new demodulator at the requested frequency.
    /// If the frequency is outside the current hardware span, the hardware LO
    /// is retuned first (which may remove other out-of-span demodulators).
    /// Returns the stable ID assigned to the new demodulator.
    /// </summary>
    public string CreateDemod(CreateDemodCmd cmd)
    {
        lock (_lock)
        {
            EnsureInSpan(cmd.FrequencyHz);
            return _pipeline?.CreateDemod(cmd)
                ?? throw new InvalidOperationException("No active streaming session.");
        }
    }

    /// <summary>
    /// Updates an existing demodulator's frequency, mode, or filter passband.
    /// If the new frequency is outside the current span, the hardware is retuned.
    /// </summary>
    public void UpdateDemod(UpdateDemodCmd cmd)
    {
        lock (_lock)
        {
            EnsureInSpan(cmd.FrequencyHz);
            _pipeline?.UpdateDemod(cmd);
        }
    }

    /// <summary>
    /// Destroys a single demodulator and frees its DSP resources.
    /// Any clients streaming audio from this demod will stop receiving frames.
    /// </summary>
    public void DestroyDemod(string id)
    {
        lock (_lock) { _pipeline?.DestroyDemod(id); }
    }

    /// <summary>
    /// Destroys all active demodulators in one call.
    /// Use for administrative cleanup when demods have been left lingering
    /// by disconnected clients, or to reset to a clean state.
    /// </summary>
    public void DestroyAllDemods()
    {
        lock (_lock) { _pipeline?.DestroyAllDemods(); }
    }

    /// <summary>
    /// Sets squelch threshold for a specific demodulator.
    /// </summary>
    public void SetSquelch(string demodId, double thresholdDb, bool enabled)
    {
        lock (_lock) { _pipeline?.SetSquelch(demodId, thresholdDb, enabled); }
    }

    /// <summary>
    /// Gates DSP decoding for a demodulator. Pass true when a client subscribes
    /// to its audio stream, false when the last subscriber disconnects.
    /// This avoids burning CPU on demodulation when nobody is listening.
    /// </summary>
    public void SetAudioEnabled(string demodId, bool enabled)
    {
        lock (_lock) { _pipeline?.SetAudioEnabled(demodId, enabled); }
    }

    // ── State snapshot ────────────────────────────────────────────────────────

    /// <summary>
    /// Returns a consistent snapshot of the current device and pipeline state.
    /// Safe to call at any time, including before connecting.
    /// </summary>
    public DeviceState GetState()
    {
        lock (_lock)
        {
            return new DeviceState(
                Connected: _streaming,
                DriverKey: "sdrplay",
                HardwareKey: _streaming ? _device.HwVer.ToString() : "",
                Serial: _streaming ? _device.SerNo : "",
                HwCenterHz: _hwCenterHz,
                SampleRateHz: _sampleRateHz,
                GainDb: _agc ? 0 : _lnaState * -3.0,
                AgcEnabled: _agc,
                Antenna: ((RspDxAntenna)_antenna).ToString(),
                AvailableAntennas: ["Antenna A", "Antenna B", "Hi-Z"],
                Demods: _pipeline?.GetDemodDescriptors() ?? []);
        }
    }

    // ── Private — connect / session management ────────────────────────────────

    private void ConnectCore(string serial)
    {
        // Ensure clean slate — SDRplay API requires a full Close+Open cycle
        // after any previous Uninit+ReleaseDevice before SelectDevice will succeed.
        if (_streaming) { StopStreaming(); ReleaseDevice(); }
        CloseApi();
        OpenApi();

        // ── 1. Select device ──────────────────────────────────────────────────
        SdrPlay.Check(SdrPlay.sdrplay_api_LockDeviceApi(), "LockDeviceApi");
        try
        {
            var buf = new SdrPlayDevice[8];
            SdrPlay.Check(SdrPlay.sdrplay_api_GetDevices(buf, out uint count, 8), "GetDevices");
            if (count == 0) throw new InvalidOperationException("No SDRplay devices found.");

            _device = string.IsNullOrEmpty(serial)
                ? buf[0]
                : buf.Take((int)count).FirstOrDefault(d => d.SerNo == serial);

            SdrPlay.Check(SdrPlay.sdrplay_api_SelectDevice(ref _device), "SelectDevice");
            _deviceSelected = true;
        }
        finally
        {
            SdrPlay.sdrplay_api_UnlockDeviceApi();
        }

        _log.LogInformation("Connect: selected {Hw} serial {Serial}.", _device.HwVer, _device.SerNo);

        // ── 2. Get parameter pointers ─────────────────────────────────────────
        SdrPlay.Check(SdrPlay.sdrplay_api_GetDeviceParams(_device.Dev, out _deviceParams), "GetDeviceParams");
        _devParams = Marshal.ReadIntPtr(_deviceParams, 0);
        _rxChannelA = Marshal.ReadIntPtr(_deviceParams, 8);

        // ── 3. Write hardware configuration ───────────────────────────────────
        ApplyHardwareConfig();

        // ── 4. Build DSP pipeline ─────────────────────────────────────────────
        _pipeline = new PipelineManager(_hwCenterHz, _sampleRateHz);
        _pipeline.WaterfallLineReady += OnWaterfallLine;
        _pipeline.AudioReady += OnAudioReady;
        _pipeline.MetricsReady += OnMetrics;

        // ── 5. Start stream ───────────────────────────────────────────────────
        var cbs = new CallbackFns
        {
            StreamACbFn = _pipeline.StreamCallback,
            StreamBCbFn = _pipeline.StreamCallback,
            EventCbFn = _pipeline.EventCallback,
        };
        SdrPlay.Check(SdrPlay.sdrplay_api_Init(_device.Dev, ref cbs, IntPtr.Zero), "Init");
        _streaming = true;

        _log.LogInformation("Connect: streaming started at {Hz:F0} Hz, {Sps:F0} sps.",
            _hwCenterHz, _sampleRateHz);
    }

    private void StopStreaming()
    {
        if (!_streaming) return;
        SdrPlay.sdrplay_api_Uninit(_device.Dev);
        _streaming = false;

        if (_pipeline is not null)
        {
            _pipeline.WaterfallLineReady -= OnWaterfallLine;
            _pipeline.AudioReady -= OnAudioReady;
            _pipeline.MetricsReady -= OnMetrics;
            _pipeline.Dispose();
            _pipeline = null;
        }
    }

    private void ReleaseDevice()
    {
        if (!_deviceSelected) return;
        SdrPlay.sdrplay_api_ReleaseDevice(ref _device);
        _deviceSelected = false;
    }

    private void OpenApi()
    {
        SdrPlay.Check(SdrPlay.sdrplay_api_Open(), "Open");
        _sessionOpen = true;
        _log.LogInformation("SDRplay API session opened.");
    }

    private void CloseApi()
    {
        if (!_sessionOpen) return;
        SdrPlay.sdrplay_api_Close();
        _sessionOpen = false;
        _log.LogInformation("SDRplay API session closed.");
    }

    // ── Private — hardware parameter writes ───────────────────────────────────

    /// <summary>
    /// Writes the full hardware configuration before calling Init().
    /// Only called once per connect — mid-stream changes go through the
    /// individual Set* methods which call Update() after each write.
    /// </summary>
    private void ApplyHardwareConfig()
    {
        WriteFsHz(_sampleRateHz);
        WriteRfHz(_hwCenterHz);

        // Hardware IF bandwidth should bracket the sample rate — set once here.
        // It is NOT adjusted per-demodulator; demod filtering is done in software.
        SdrPlayParamOffsets.WriteInt(_rxChannelA, SdrPlayParamOffsets.RxChan_BwType, (int)BwForSampleRate(_sampleRateHz));
        SdrPlayParamOffsets.WriteInt(_rxChannelA, SdrPlayParamOffsets.RxChan_IfType, (int)IfkHz.Zero);
        SdrPlayParamOffsets.WriteInt(_rxChannelA, SdrPlayParamOffsets.RxChan_AgcEnable, (int)(_agc ? AgcControl.AGC_50HZ : AgcControl.Disable));
        SdrPlayParamOffsets.WriteInt(_rxChannelA, SdrPlayParamOffsets.RxChan_AgcSetPoint, -30);
        SdrPlayParamOffsets.WriteByte(_rxChannelA, SdrPlayParamOffsets.RxChan_LnaState, (byte)_lnaState);
        SdrPlayParamOffsets.WriteInt(_devParams, SdrPlayParamOffsets.DevParams_RspDxAntenna, _antenna);
    }

    private void SetAgcCore(bool enabled, int setPoint = -30)
    {
        _agc = enabled;
        if (!_streaming) return;
        SdrPlayParamOffsets.WriteInt(_rxChannelA, SdrPlayParamOffsets.RxChan_AgcEnable,
            enabled ? (int)AgcControl.AGC_50HZ : (int)AgcControl.Disable);
        SdrPlayParamOffsets.WriteInt(_rxChannelA, SdrPlayParamOffsets.RxChan_AgcSetPoint, setPoint);
        Update(ReasonForUpdate.Ctrl_Agc, ReasonForUpdateExt.None);
    }

    private void SetLnaStateCore(int state)
    {
        _lnaState = Math.Clamp(state, 0, 27);
        if (!_streaming) return;
        SdrPlayParamOffsets.WriteByte(_rxChannelA, SdrPlayParamOffsets.RxChan_LnaState, (byte)_lnaState);
        Update(ReasonForUpdate.Tuner_Gr, ReasonForUpdateExt.None);
    }

    private void WriteFsHz(double hz) =>
        SdrPlayParamOffsets.WriteDouble(_devParams, SdrPlayParamOffsets.DevParams_FsHz, hz);

    private void WriteRfHz(double hz) =>
        SdrPlayParamOffsets.WriteDouble(_rxChannelA, SdrPlayParamOffsets.RxChan_RfHz, hz);

    private void Update(ReasonForUpdate r, ReasonForUpdateExt e) =>
        SdrPlay.sdrplay_api_Update(_device.Dev, TunerSelect.A, r, e);

    /// <summary>
    /// Selects the tightest hardware IF bandwidth that fully covers the sample rate.
    /// This is a hardware anti-alias filter, not a demodulator filter — it should
    /// always be wide enough to pass the full span without clipping.
    /// </summary>
    private static BwMHz BwForSampleRate(double sampleRateHz) => sampleRateHz switch
    {
        <= 200_000 => BwMHz.BW_0_200,
        <= 300_000 => BwMHz.BW_0_300,
        <= 600_000 => BwMHz.BW_0_600,
        <= 1_536_000 => BwMHz.BW_1_536,
        <= 5_000_000 => BwMHz.BW_5_000,
        <= 6_000_000 => BwMHz.BW_6_000,
        <= 7_000_000 => BwMHz.BW_7_000,
        _ => BwMHz.BW_8_000,
    };

    /// <summary>
    /// Ensures the given frequency is within the current hardware span.
    /// If it is not, retunes the hardware LO to center on it.
    /// Call this before creating or updating a demodulator.
    /// </summary>
    private void EnsureInSpan(double hz)
    {
        if (_pipeline is null) throw new InvalidOperationException("No active streaming session.");

        double margin = _sampleRateHz * 0.45; // 10% guard band at each edge
        if (Math.Abs(hz - _hwCenterHz) > margin)
        {
            _log.LogInformation(
                "EnsureInSpan: {Hz:F0} Hz outside current span — retuning LO from {Old:F0} to {New:F0}.",
                hz, _hwCenterHz, hz);
            SetHwCenter(hz);
        }
    }

    // ── Private — pipeline event handlers ────────────────────────────────────

    private void OnAudioReady(string demodId, byte[] pcm) =>
        AudioReady?.Invoke(demodId, pcm);

    private void OnWaterfallLine(float[] bins, int seq)
    {
        _wfFrames++;
        if (_wfFpsTimer.ElapsedMilliseconds >= 5_000)
        {
            _log.LogInformation("Waterfall: {Fps:F1} fps",
                _wfFrames / _wfFpsTimer.Elapsed.TotalSeconds);
            _wfFrames = 0;
            _wfFpsTimer.Restart();
        }

        // Clone before handing off — the FftNode owns the source array
        var copy = (float[])bins.Clone();
        _ = Task.Run(() => WaterfallLineReady?.Invoke(copy, seq));
    }

    private void OnMetrics(string demodId, SignalMetrics m) =>
        _ = _hub.Clients.All.Metrics(demodId, m);

    private Task BroadcastStateAsync() =>
        _hub.Clients.All.DeviceState(GetState());
}