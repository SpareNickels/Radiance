using Microsoft.AspNetCore.SignalR;
using Radiance.Server.Dsp;
using Radiance.Server.Hubs;
using Radiance.Server.Radios;
using Radiance.Shared;
using System.Diagnostics;

namespace Radiance.Server.Services;

/// <summary>
/// The radio manager. It knows which kinds of radio exist (<see cref="IRadioBackend"/>), opens one at a time, keeps the settings
/// the user chose (span, gains, options) and feeds the radio's I/Q into the DSP pipeline. It knows nothing about any particular
/// radio: each one describes itself in <see cref="RadioCapabilities"/>.
/// All public methods are safe to call from hub handlers.
///
/// Lifetime: singleton, disposed on application shutdown.
/// </summary>
public sealed class RadioService : IDisposable
{
    private readonly IHubContext<RadioHub, IRadioClient> _hub;
    private readonly ILogger<RadioService> _log;
    private readonly IReadOnlyList<IRadioBackend> _backends;

    // Protects everything below. Radios push samples from their own thread and never take it.
    private readonly object _lock = new();

    private IRadioSource? _source;
    private string _deviceId = "";
    private PipelineManager? _pipeline;

    private double _hwCenterHz = 100_000_000;
    private double _sampleRateHz = 2_000_000;

    /// <summary>What was last set on each radio (by device id), so reconnecting restores it.</summary>
    private readonly Dictionary<string, Settings> _saved = new();

    private sealed class Settings
    {
        public bool Agc = true;
        public readonly Dictionary<string, double> Gains = new();
        public readonly Dictionary<string, string> Options = new();
    }

    private readonly Stopwatch _wfFpsTimer = Stopwatch.StartNew();
    private long _wfFrames;

    /// <summary>One waterfall line (full span, FFT-shifted, dBm) and its sequence number. Raised on a thread-pool thread.</summary>
    public event Action<float[], int>? WaterfallLineReady;

    /// <summary>Audio from a demodulator: its id and the PCM chunk. Raised on a thread-pool thread.</summary>
    public event Action<string, byte[]>? AudioReady;

    public RadioService(IHubContext<RadioHub, IRadioClient> hub, ILogger<RadioService> log, IEnumerable<IRadioBackend> backends)
    {
        _hub = hub;
        _log = log;
        _backends = backends.ToList();
    }

    public void Dispose()
    {
        lock (_lock) CloseCore();
    }

    // ── Devices ───────────────────────────────────────────────────────────────

    /// <summary>Every radio any backend can see now, with the connected one marked in use.</summary>
    public DeviceInfo[] ListDevices()
    {
        lock (_lock)
        {
            var all = new List<DeviceInfo>();
            foreach (var b in _backends)
            {
                try { all.AddRange(b.List()); }
                catch (Exception ex) { _log.LogWarning(ex, "Listing {Backend} radios failed.", b.Id); }
            }
            return all.Select(d => d with { InUse = d.Id == _deviceId && _source is not null }).ToArray();
        }
    }

    /// <summary>Opens a radio and starts streaming. An empty id takes the first radio found. Throws with a plain message.</summary>
    public void Connect(ConnectCmd cmd)
    {
        lock (_lock)
        {
            CloseCore();

            var id = cmd.DeviceId;
            if (string.IsNullOrEmpty(id))
            {
                id = ListDevices().FirstOrDefault()?.Id
                    ?? throw new InvalidOperationException("No radio found. Plug one in, or check its driver is installed.");
            }
            var backend = _backends.FirstOrDefault(b => id.StartsWith(b.Id + ":", StringComparison.Ordinal))
                ?? throw new InvalidOperationException($"Unknown radio '{id}'.");

            var source = backend.Open(id);
            try
            {
                var caps = source.Capabilities;
                if (cmd.FrequencyHz > 0) _hwCenterHz = cmd.FrequencyHz;
                if (cmd.SampleRateHz > 0) _sampleRateHz = cmd.SampleRateHz;
                _hwCenterHz = Math.Clamp(_hwCenterHz, caps.MinHz, caps.MaxHz);
                _sampleRateHz = NearestRate(caps, _sampleRateHz);

                if (!_saved.TryGetValue(id, out var s)) _saved[id] = s = new Settings { Agc = caps.HasAgc };
                foreach (var g in caps.Gains) s.Gains.TryAdd(g.Id, g.Default);
                foreach (var o in caps.Options) s.Options.TryAdd(o.Id, o.Default);

                var pipeline = new PipelineManager(_hwCenterHz, _sampleRateHz);
                pipeline.WaterfallLineReady += OnWaterfallLine;
                pipeline.AudioReady += OnAudioReady;
                pipeline.MetricsReady += OnMetrics;

                source.Notice += OnNotice;
                _pipeline = pipeline;
                _source = source;
                _deviceId = id;
                source.Start(new RadioConfig(_hwCenterHz, _sampleRateHz, s.Agc && caps.HasAgc, s.Gains, s.Options),
                    (buf, reset) => pipeline.Push(buf, reset));
                _log.LogInformation("Connected {Model} ({Id}) at {Hz:F0} Hz, {Sps:F0} sps.", caps.Model, id, _hwCenterHz, _sampleRateHz);
            }
            catch
            {
                CloseCore();
                throw;
            }
        }
    }

    public void Disconnect()
    {
        lock (_lock)
        {
            CloseCore();
            _log.LogInformation("Disconnected.");
        }
    }

    private void CloseCore()
    {
        var source = _source;
        _source = null;
        _deviceId = "";
        if (source is not null)
        {
            source.Notice -= OnNotice;
            try { source.Dispose(); }
            catch (Exception ex) { _log.LogWarning(ex, "Closing the radio failed."); }
        }
        if (_pipeline is not null)
        {
            _pipeline.WaterfallLineReady -= OnWaterfallLine;
            _pipeline.AudioReady -= OnAudioReady;
            _pipeline.MetricsReady -= OnMetrics;
            _pipeline.Dispose();
            _pipeline = null;
        }
    }

    private void OnNotice(RadioNotice n)
    {
        _log.LogWarning("Radio: {Message}", n.Message);
        if (!n.Fatal) return;
        // Off the radio's own thread: closing it waits for that thread to finish.
        _ = Task.Run(async () =>
        {
            Disconnect();
            try { await _hub.Clients.All.DeviceState(GetState()); } catch { /* clients may have gone */ }
        });
    }

    // ── Settings ──────────────────────────────────────────────────────────────

    /// <summary>
    /// Retunes the radio's center frequency, shifting the whole captured span. Demodulators that fall outside the new span are
    /// removed by the pipeline. To move a demodulator inside the current span use <see cref="UpdateDemod"/>.
    /// </summary>
    public void SetHwCenter(double hz)
    {
        lock (_lock)
        {
            var src = Source();
            var caps = src.Capabilities;
            if (hz < caps.MinHz || hz > caps.MaxHz)
                throw new ArgumentOutOfRangeException(nameof(hz), $"{caps.Model} tunes from {caps.MinHz / 1e6:0.###} to {caps.MaxHz / 1e6:0.###} MHz.");
            _hwCenterHz = hz;
            _pipeline?.SetHwCenter(hz);
            src.SetCenter(hz);
        }
    }

    /// <summary>Changes the span width. Only the rates the radio lists are accepted.</summary>
    public void SetSampleRate(double hz)
    {
        lock (_lock)
        {
            var src = Source();
            if (!src.Capabilities.SampleRates.Any(r => Math.Abs(r - hz) < 1))
                throw new ArgumentOutOfRangeException(nameof(hz), $"{src.Capabilities.Model} does not offer {hz / 1e6:0.###} MS/s.");
            _sampleRateHz = hz;
            _pipeline?.SetSampleRate(hz);
            src.SetSampleRate(hz);
        }
    }

    public void SetAgc(bool enabled)
    {
        lock (_lock)
        {
            var src = Source();
            if (enabled && !src.Capabilities.HasAgc) throw new InvalidOperationException($"{src.Capabilities.Model} has no AGC.");
            src.SetAgc(enabled);
            _saved[_deviceId].Agc = enabled;
        }
    }

    public void SetGainStage(string stage, double value)
    {
        lock (_lock)
        {
            var src = Source();
            var cap = src.Capabilities.Gains.FirstOrDefault(g => g.Id == stage)
                ?? throw new ArgumentException($"{src.Capabilities.Model} has no gain stage '{stage}'.");
            value = Math.Clamp(value, cap.Min, cap.Max);
            src.SetGain(stage, value);
            _saved[_deviceId].Gains[stage] = value;
        }
    }

    public void SetOption(string id, string value)
    {
        lock (_lock)
        {
            var src = Source();
            var opt = src.Capabilities.Options.FirstOrDefault(o => o.Id == id)
                ?? throw new ArgumentException($"{src.Capabilities.Model} has no option '{id}'.");
            if (opt.Kind == OptionKind.Toggle && value is not ("on" or "off"))
                throw new ArgumentException($"{opt.Label} is on or off.");
            src.SetOption(id, value);
            _saved[_deviceId].Options[id] = value;
        }
    }

    private IRadioSource Source() =>
        _source ?? throw new InvalidOperationException("No radio is connected.");

    private static double NearestRate(RadioCapabilities caps, double want) =>
        caps.SampleRates.Length == 0 ? want : caps.SampleRates.OrderBy(r => Math.Abs(r - want)).First();

    // ── Demodulators ──────────────────────────────────────────────────────────

    /// <summary>
    /// Creates a demodulator. If its frequency is outside the current span the radio has to be retuned first, which moves the span
    /// for everyone listening; that is only done when <paramref name="mayRetune"/> is true.
    /// </summary>
    public string CreateDemod(CreateDemodCmd cmd, bool mayRetune)
    {
        lock (_lock)
        {
            EnsureInSpan(cmd.FrequencyHz, mayRetune);
            return _pipeline?.CreateDemod(cmd) ?? throw new InvalidOperationException("No radio is connected.");
        }
    }

    public void UpdateDemod(UpdateDemodCmd cmd, bool mayRetune)
    {
        lock (_lock)
        {
            EnsureInSpan(cmd.FrequencyHz, mayRetune);
            _pipeline?.UpdateDemod(cmd);
        }
    }

    public void DestroyDemod(string id) { lock (_lock) _pipeline?.DestroyDemod(id); }
    public void DestroyAllDemods() { lock (_lock) _pipeline?.DestroyAllDemods(); }
    public void SetSquelch(string demodId, double thresholdDb, bool enabled) { lock (_lock) _pipeline?.SetSquelch(demodId, thresholdDb, enabled); }

    /// <summary>Gates DSP for a demodulator: on while someone listens, off when the last listener leaves.</summary>
    public void SetAudioEnabled(string demodId, bool enabled) { lock (_lock) _pipeline?.SetAudioEnabled(demodId, enabled); }

    private void EnsureInSpan(double hz, bool mayRetune)
    {
        if (_pipeline is null) throw new InvalidOperationException("No radio is connected.");
        double margin = _sampleRateHz * 0.45; // keep a guard band at each edge
        if (Math.Abs(hz - _hwCenterHz) <= margin) return;
        if (!mayRetune)
            throw new HubException("That frequency is outside the part of the spectrum the radio is covering now. Retuning the radio is not allowed for your account.");
        _log.LogInformation("{Hz:F0} Hz is outside the span; retuning from {Old:F0}.", hz, _hwCenterHz);
        SetHwCenter(hz);
    }

    // ── State ─────────────────────────────────────────────────────────────────

    public DeviceState GetState()
    {
        lock (_lock)
        {
            var caps = _source?.Capabilities;
            _saved.TryGetValue(_deviceId, out var s);
            return new DeviceState(
                Connected: _source is not null,
                Backend: caps?.Backend ?? "",
                Model: caps?.Model ?? "",
                Serial: caps?.Serial ?? "",
                HwCenterHz: _hwCenterHz,
                SampleRateHz: _sampleRateHz,
                Agc: s?.Agc ?? false,
                Gains: s is null ? new() : new(s.Gains),
                Options: s is null ? new() : new(s.Options),
                Capabilities: caps,
                Demods: _pipeline?.GetDemodDescriptors() ?? []);
        }
    }

    // ── Pipeline events ───────────────────────────────────────────────────────

    private void OnAudioReady(string demodId, byte[] pcm) => AudioReady?.Invoke(demodId, pcm);

    private void OnWaterfallLine(float[] bins, int seq)
    {
        _wfFrames++;
        if (_wfFpsTimer.ElapsedMilliseconds >= 5_000)
        {
            _log.LogInformation("Waterfall: {Fps:F1} fps", _wfFrames / _wfFpsTimer.Elapsed.TotalSeconds);
            _wfFrames = 0;
            _wfFpsTimer.Restart();
        }
        // Clone before handing off: the FFT node owns the source array.
        var copy = (float[])bins.Clone();
        _ = Task.Run(() => WaterfallLineReady?.Invoke(copy, seq));
    }

    private void OnMetrics(string demodId, SignalMetrics m) => _ = _hub.Clients.All.Metrics(demodId, m);
}
