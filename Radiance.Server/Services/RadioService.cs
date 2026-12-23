using Microsoft.AspNetCore.SignalR;
using Radiance.Server.Dsp;
using Radiance.Server.Hubs;
using Radiance.Server.Radios;
using Radiance.Shared;
using Radiance.Shared.Settings;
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
    private readonly RadioProfiles _profiles;
    private readonly KnownRadios _known;
    private RadioProfile? _applied;   // the profile the connected radio was last brought into line with
    private readonly Func<ServerSettings> _rules;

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

    public RadioService(IHubContext<RadioHub, IRadioClient> hub, ILogger<RadioService> log, IEnumerable<IRadioBackend> backends, RadioProfiles? profiles = null, ServerSettingsFile? settings = null, KnownRadios? known = null)
    {
        _rules = () => settings?.Current ?? new ServerSettings();
        _profiles = profiles ?? new RadioProfiles();
        _known = known ?? new KnownRadios();
        _hub = hub;
        _log = log;
        _backends = backends.ToList();
    }

    public void Dispose()
    {
        lock (_lock) CloseCore();
    }

    // ── Devices ───────────────────────────────────────────────────────────────

    /// <summary>The state of every kind of radio's driver. Ask after <see cref="ListDevices"/>, which is what finds problems.</summary>
    public DriverStatus[] DriverStatuses()
    {
        lock (_lock)
        {
            var all = new List<DriverStatus>();
            foreach (var b in _backends)
            {
                try { if (b.Status() is { } s) all.Add(s); }
                catch (Exception ex) { _log.LogWarning(ex, "Asking about the {Backend} driver failed.", b.Id); }
            }
            return [.. all];
        }
    }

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
            return all.Select(d => d with { InUse = d.Id == _deviceId && _source is not null, Label = _profiles.Get(d.Id)?.Name }).ToArray();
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
                _applied = _profiles.Get(id);
                var start = _applied?.Startup;     // what the owner wants wins over where the page was
                if (cmd.FrequencyHz > 0) _hwCenterHz = cmd.FrequencyHz;
                if (cmd.SampleRateHz > 0) _sampleRateHz = cmd.SampleRateHz;
                _hwCenterHz = start?.FrequencyHz ?? _hwCenterHz;
                _sampleRateHz = start?.SampleRateHz ?? _sampleRateHz;
                _hwCenterHz = Math.Clamp(_hwCenterHz, caps.MinHz, caps.MaxHz);
                _sampleRateHz = NearestRate(caps, _sampleRateHz);

                if (!_saved.TryGetValue(id, out var s)) _saved[id] = s = new Settings { Agc = caps.HasAgc };
                foreach (var g in caps.Gains) s.Gains.TryAdd(g.Id, g.Default);
                foreach (var o in caps.Options) s.Options.TryAdd(o.Id, o.Default);
                s.Agc = start?.Agc ?? s.Agc;
                foreach (var (stage, value) in start?.Gains ?? []) if (s.Gains.ContainsKey(stage)) s.Gains[stage] = value;
                foreach (var (option, value) in start?.Options ?? []) if (s.Options.ContainsKey(option)) s.Options[option] = value;
                foreach (var (option, value) in Corrections(caps, s.Options, _applied)) s.Options[option] = value;
                _known.Remember(id, caps);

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
            Interlocked.Increment(ref _warningChange);
            _warning = null;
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

    /// <summary>A warning stays up this long after the radio says it has passed, so one that comes and goes can be read.</summary>
    public static readonly TimeSpan WarningLingers = TimeSpan.FromSeconds(3);
    private volatile string? _warning;
    private int _warningChange;

    /// <summary>Raises or lowers the warning. Takes no lock: this arrives on the radio's thread, which closing waits for.</summary>
    private void Warn(string message, bool on)
    {
        var change = Interlocked.Increment(ref _warningChange);
        if (on && _warning == message) return;
        _ = Task.Run(async () =>
        {
            if (!on) await Task.Delay(WarningLingers);
            if (change != Volatile.Read(ref _warningChange) || _warning == (on ? message : null)) return;
            _warning = on ? message : null;
            if (on) _log.LogWarning("Radio: {Message}", message);
            try { await StateBroadcast.Tell(_hub.Clients, GetState(), _rules()); } catch { /* clients may have gone */ }
        });
    }

    private void OnNotice(RadioNotice n)
    {
        if (n.Warning is { } on) { Warn(n.Message, on); return; }
        _log.LogWarning("Radio: {Message}", n.Message);
        if (!n.Fatal) return;
        // Off the radio's own thread: closing it waits for that thread to finish.
        _ = Task.Run(async () =>
        {
            Disconnect();
            try { await StateBroadcast.Tell(_hub.Clients, GetState(), _rules()); } catch { /* clients may have gone */ }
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

            var profile = _profiles.Get(_deviceId);
            var current = _saved[_deviceId].Options;
            if (profile?.Choices.Any(c => c.Option == id && c.Choice == value && c.Hidden) == true)
                throw new ArgumentException($"{value} is not offered on this radio.");
            if (opt.Caution && value == "on" && PowerForbidden(current, profile))
                throw new InvalidOperationException($"{opt.Label} stays off: what is selected is marked as never to be powered.");

            // Choosing something that must not be powered turns the power off before switching to it.
            var after = new Dictionary<string, string>(current) { [id] = value };
            foreach (var (other, off) in Corrections(src.Capabilities, after, profile)) Apply(src, other, off);
            Apply(src, id, value);
        }
    }

    /// <summary>
    /// The owner may have changed what they say about the connected radio. If so, brings the radio into line (power off where
    /// it is now forbidden, away from a choice no longer offered) and returns true so that everyone can be told.
    /// </summary>
    public bool ApplyProfile()
    {
        lock (_lock)
        {
            if (_source is not { } src) return false;
            var profile = _profiles.Get(_deviceId);
            if (ReferenceEquals(profile, _applied)) return false;
            _applied = profile;
            foreach (var (option, value) in Corrections(src.Capabilities, _saved[_deviceId].Options, profile)) Apply(src, option, value);
            return true;
        }
    }

    private void Apply(IRadioSource src, string option, string value)
    {
        src.SetOption(option, value);
        _saved[_deviceId].Options[option] = value;
    }

    private static bool PowerForbidden(IReadOnlyDictionary<string, string> options, RadioProfile? profile) =>
        profile?.Choices.Any(c => c.NoPower && options.GetValueOrDefault(c.Option) == c.Choice) == true;

    /// <summary>
    /// The changes needed for the settings to agree with the profile: power off where it is forbidden (first, so it is off
    /// before anything is switched), then away from any choice that is no longer offered.
    /// </summary>
    private static List<(string Option, string Value)> Corrections(
        RadioCapabilities caps, IReadOnlyDictionary<string, string> options, RadioProfile? profile)
    {
        var changes = new List<(string, string)>();
        if (profile is null) return changes;
        var after = new Dictionary<string, string>(options);
        var moved = new List<(string, string)>();
        foreach (var o in caps.Options.Where(o => o.Kind == OptionKind.Choice))
        {
            bool Hidden(string choice) => profile.Choices.Any(c => c.Option == o.Id && c.Choice == choice && c.Hidden);
            if (after.TryGetValue(o.Id, out var now) && Hidden(now) && o.Choices?.FirstOrDefault(c => !Hidden(c)) is { } other)
            {
                after[o.Id] = other;
                moved.Add((o.Id, other));
            }
        }
        if (PowerForbidden(after, profile))
            changes.AddRange(caps.Options.Where(o => o.Caution && after.GetValueOrDefault(o.Id) == "on").Select(o => (o.Id, "off")));
        changes.AddRange(moved);
        return changes;
    }

    private IRadioSource Source() =>
        _source ?? throw new InvalidOperationException("No radio is connected.");

    private static double NearestRate(RadioCapabilities caps, double want) =>
        caps.SampleRates.Length == 0 ? want : caps.SampleRates.OrderBy(r => Math.Abs(r - want)).First();

    // ── Demodulators ──────────────────────────────────────────────────────────

    /// <summary>
    /// Creates a demodulator. If its frequency is outside the current span the radio has to be retuned first, which moves the span
    /// for everyone listening, so <paramref name="retune"/> is asked first; it throws if this caller may not.
    /// </summary>
    // Who made each demodulator, and how many listeners each one has. Both are guarded by _lock.
    private readonly Dictionary<string, DemodCaller> _makers = new();
    private readonly Dictionary<string, int> _listeners = new();

    /// <summary>A demodulator belongs to whoever made it. Owners may change any of them. A null caller is the server itself.</summary>
    private void EnsureMayChange(string demodId, DemodCaller? by)
    {
        if (by is null || by.IsOwner || !_makers.TryGetValue(demodId, out var maker) || maker.Id == by.Id) return;
        throw new HubException($"That channel belongs to {maker.Name}. Make your own to change it.");
    }

    private void EnsureBelowLimit(DemodCaller? by)
    {
        var most = _rules().MaxDemodsPerPerson;
        if (by is null || by.IsOwner || most == 0) return;
        var theirs = (_pipeline?.GetDemodDescriptors() ?? []).Count(d => _makers.TryGetValue(d.Id, out var m) && m.Id == by.Id);
        if (theirs >= most) throw new InvalidOperationException($"You have {most} demodulators, the most this server allows each person. Remove one first.");
    }

    public string CreateDemod(CreateDemodCmd cmd, Action retune, DemodCaller? by = null)
    {
        lock (_lock)
        {
            EnsureBelowLimit(by);   // before anything else, so a refused one never moves the span
            EnsureInSpan(cmd.FrequencyHz, retune);
            var id = _pipeline?.CreateDemod(cmd) ?? throw new InvalidOperationException("No radio is connected.");
            if (by is not null) _makers[id] = by;
            return id;
        }
    }

    public void UpdateDemod(UpdateDemodCmd cmd, Action retune, DemodCaller? by = null)
    {
        lock (_lock)
        {
            EnsureMayChange(cmd.Id, by);   // before anything else, so a refused change never moves the span
            EnsureInSpan(cmd.FrequencyHz, retune);
            _pipeline?.UpdateDemod(cmd);
        }
    }

    public void DestroyDemod(string id, DemodCaller? by = null)
    {
        lock (_lock)
        {
            EnsureMayChange(id, by);
            _pipeline?.DestroyDemod(id);
            _makers.Remove(id);
        }
    }

    public void DestroyAllDemods() { lock (_lock) { _pipeline?.DestroyAllDemods(); _makers.Clear(); } }

    /// <summary>Removes everything one caller made: for a guest, who cannot come back as the same person.</summary>
    public bool DestroyDemodsOf(string callerId)
    {
        lock (_lock)
        {
            var theirs = _makers.Where(m => m.Value.Id == callerId).Select(m => m.Key).ToList();
            foreach (var id in theirs) DestroyDemod(id);
            return theirs.Count > 0;
        }
    }

    public void SetSquelch(string demodId, double thresholdDb, bool enabled, DemodCaller? by = null)
    {
        lock (_lock)
        {
            EnsureMayChange(demodId, by);
            _pipeline?.SetSquelch(demodId, thresholdDb, enabled);
        }
    }

    /// <summary>Gates DSP for a demodulator: on while someone listens, off when the last listener leaves.</summary>
    public void SetAudioEnabled(string demodId, bool enabled)
    {
        lock (_lock)
        {
            // Each call with true is one more listener and each with false one fewer; the DSP stops only when none are left.
            var n = Math.Max(0, _listeners.GetValueOrDefault(demodId) + (enabled ? 1 : -1));
            if (n == 0) _listeners.Remove(demodId); else _listeners[demodId] = n;
            _pipeline?.SetAudioEnabled(demodId, n > 0);
        }
    }

    // Demodulators the span has moved away from, and since when.
    private readonly Dictionary<string, DateTimeOffset> _uncovered = new();

    /// <summary>A drag of the waterfall can sweep past a frequency and back, so it is given this long before it goes.</summary>
    public static readonly TimeSpan UncoveredFor = TimeSpan.FromSeconds(3);

    /// <summary>Removes the demodulators that have been outside what the radio covers for too long, and says which they were.</summary>
    public List<(string Id, double Hz)> DropUncovered(DateTimeOffset now)
    {
        lock (_lock)
        {
            var gone = new List<(string, double)>();
            var demods = _pipeline?.GetDemodDescriptors() ?? [];
            foreach (var d in demods)
            {
                if (Math.Abs(d.FrequencyHz - _hwCenterHz) <= _sampleRateHz / 2) _uncovered.Remove(d.Id);
                else if (!_uncovered.TryGetValue(d.Id, out var since)) _uncovered[d.Id] = now;
                else if (now - since >= UncoveredFor) gone.Add((d.Id, d.FrequencyHz));
            }
            foreach (var (id, _) in gone) { DestroyDemod(id); _uncovered.Remove(id); }
            return gone;
        }
    }

    private void EnsureInSpan(double hz, Action retune)
    {
        if (_pipeline is null) throw new InvalidOperationException("No radio is connected.");
        double margin = _sampleRateHz * 0.45; // keep a guard band at each edge
        var off = Math.Abs(hz - _hwCenterHz);
        if (off <= margin) return;
        // In the guard band, but still on screen: moved to the middle if this caller may move the radio, left as it is if not.
        if (off <= _sampleRateHz / 2)
        {
            try { retune(); }
            catch (HubException) { return; }
        }
        else retune();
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
                Demods: (_pipeline?.GetDemodDescriptors() ?? [])
                    .Select(d => _makers.TryGetValue(d.Id, out var m) ? d with { MadeById = m.Id, MadeBy = m.Name } : d)
                    .ToArray(),
                Profile: _source is null ? null : _profiles.Get(_deviceId),
                Warning: _source is null ? null : _warning);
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
