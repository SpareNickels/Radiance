using Radiance.Shared;
using Radiance.Web.Models;
using System.Runtime.CompilerServices;
using System.Timers;

namespace Radiance.Web.Services;

/// <summary>
/// Realistic SDR mock: drifting signals, AM/FM modulation envelopes,
/// bandplan-appropriate noise floor, spurs, fading.
/// </summary>
public class MockReceiverService : IReceiverService, IDisposable
{
    public ReceiverState State { get; } = new();

    public event Action? StateChanged;
    public event Action<float[]>? WaterfallLineReady;
    public event Action<SignalMetrics>? MetricsUpdated;
    public event Action<DeviceInfo[]>? DeviceListUpdated;
    public ConnectionStatus ConnectionStatus => ConnectionStatus.Receiving;
    public DeviceInfo[] AvailableDevices => [new DeviceInfo("MOCK-001", "FAKE-001", false)];

    private readonly System.Timers.Timer _wfTimer;
    private readonly System.Timers.Timer _metricsTimer;
    private readonly Random _rng = new(42);
    private double _tick = 0;

    // Each signal: center offset (Hz), peak dBm, width Hz, type, phase accumulator
    private readonly List<SimSignal> _signals;

    public MockReceiverService()
    {
        _signals = BuildSignals();

        _wfTimer = new System.Timers.Timer(40); // 25 fps
        _wfTimer.Elapsed += OnWaterfallTick;
        _wfTimer.AutoReset = true;
        _wfTimer.Start();

        _metricsTimer = new System.Timers.Timer(200);
        _metricsTimer.Elapsed += OnMetricsTick;
        _metricsTimer.AutoReset = true;
        _metricsTimer.Start();
    }

    // ── Signal definitions ───────────────────────────────────────────────────

    public Task StartAsync() => Task.CompletedTask;
    public Task ConnectDeviceAsync(string serial = "") => Task.CompletedTask;
    public Task DisconnectDeviceAsync() => Task.CompletedTask;

    private List<SimSignal> BuildSignals() =>
    [
        // Strong AM station near center (like ATC on 120.5 MHz)
        new(  0,          -38f, 8_000,   SignalType.AM,    driftHz: 0.3),

        // Another AM carrier left, slightly weaker
        new( -1_850_000,  -55f, 7_000,   SignalType.AM,    driftHz: 0.8),

        // Narrowband FM (NFM) — like a repeater
        new(  2_400_000,  -62f, 12_500,  SignalType.NFM,   driftHz: 0.1),

        // Wide FM broadcast analog
        new( -3_900_000,  -48f, 180_000, SignalType.WFM,   driftHz: 0.05),

        // Faint narrowband — barely above noise, intermittent
        new(  4_100_000,  -85f, 3_000,   SignalType.CW,    driftHz: 2.0),

        // USB sideband voice
        new( -2_700_000,  -70f, 2_700,   SignalType.SSB,   driftHz: 0.4),

        // Broadband noise hump (e.g. switching PSU interference)
        new(  1_200_000,  -78f, 400_000, SignalType.Noise, driftHz: 0),

        // Narrowband spur (harmonic artifact)
        new( -4_600_000,  -90f, 500,     SignalType.Spur,  driftHz: 0),
    ];

    // ── Waterfall generation ─────────────────────────────────────────────────

    private void OnWaterfallTick(object? sender, ElapsedEventArgs e)
    {
        _tick += 0.04; // ~25fps time base

        const int bins = 2048;
        var line = new float[bins];
        double span = State.BandwidthHz;
        double binWidth = span / bins;

        // ── Noise floor: not flat — roll off slightly at band edges,
        //    add low-freq 1/f rise, thermal variation
        float baseNoise = -112f;
        for (int i = 0; i < bins; i++)
        {
            double freqOff = (i - bins / 2.0) * binWidth;
            // 1/f noise rise toward DC
            float oneOverF = (float)(-3.0 * Math.Log10(1 + Math.Abs(freqOff) / 1e6 + 1e-9));
            // Band edge rolloff (simulate front-end filter)
            double edgeDist = Math.Min(i, bins - 1 - i) / (bins * 0.08);
            float edgeRoll = (float)(-8.0 * Math.Max(0, 1.0 - edgeDist));
            // Thermal noise jitter
            float jitter = (float)((_rng.NextDouble() - 0.5) * 3.5);

            line[i] = baseNoise + oneOverF + edgeRoll + jitter;
        }

        // ── DC spike (always present in direct-conversion SDRs)
        int dcBin = bins / 2;
        for (int d = -2; d <= 2; d++)
            line[dcBin + d] = Math.Max(line[dcBin + d], -65f + (float)(_rng.NextDouble() * 3));

        // ── Paint each signal
        foreach (var sig in _signals)
            PaintSignal(line, sig, bins, span, binWidth);

        WaterfallLineReady?.Invoke(line);
    }

    private void PaintSignal(float[] line, SimSignal sig, int bins, double span, double bw)
    {
        sig.Phase += sig.DriftHz * 0.04 * (2 * Math.PI); // drift accumulator

        // Slow drift: sinusoidal wander
        double driftOff = sig.DriftHz * 8000 * Math.Sin(sig.Phase);

        // Amplitude modulation envelope per signal type
        float ampMod = sig.Type switch
        {
            SignalType.AM => 1f + 0.4f * (float)Math.Abs(Math.Sin(_tick * 1.2 + sig.Phase)),
            SignalType.NFM => 1f + 0.25f * (float)Math.Sin(_tick * 3.7 + sig.Phase),
            SignalType.WFM => 1f + 0.15f * (float)Math.Sin(_tick * 0.3 + sig.Phase),
            SignalType.SSB => (float)(0.3 + 0.7 * Math.Abs(Math.Sin(_tick * 2.1 + sig.Phase))
                              * Math.Abs(Math.Sin(_tick * 0.9 + sig.Phase * 1.3))),
            SignalType.CW => (float)(Math.Round(Math.Abs(Math.Sin(_tick * 0.8 + sig.Phase))) // on/off keying
                              * (0.8 + 0.2 * _rng.NextDouble())),
            SignalType.Spur => 1f + 0.05f * (float)(_rng.NextDouble()),
            _ => 1f,
        };

        // Slow fading on weak signals
        if (sig.PeakDbm < -75f)
        {
            double fade = 0.5 + 0.5 * Math.Sin(_tick * 0.4 + sig.Phase * 2.1);
            ampMod *= (float)(0.4 + 0.6 * fade);
        }

        float peakDb = sig.PeakDbm + 20f * (float)Math.Log10(Math.Max(ampMod, 0.001f));

        // Shape: Gaussian for most, flat-top for wideband noise
        double centerBin = (bins / 2.0) + (sig.OffsetHz + driftOff) / bw;
        double sigmaBins = (sig.WidthHz / 2.355) / bw; // FWHM → sigma

        int lo = Math.Max(0, (int)(centerBin - sigmaBins * 4));
        int hi = Math.Min(bins - 1, (int)(centerBin + sigmaBins * 4));

        for (int i = lo; i <= hi; i++)
        {
            float val = sig.Type == SignalType.Noise
                ? peakDb + (float)(_rng.NextDouble() * 6 - 3)  // flat noise hump
                : (float)(peakDb - 40.0 * Math.Pow((i - centerBin) / (sigmaBins * 2), 2)); // Gaussian

            // Add noise texture on top of signal
            val += (float)((_rng.NextDouble() - 0.5) * 1.5);

            if (val > line[i]) line[i] = val;
        }
    }


    public async IAsyncEnumerable<float[]> StreamAudioAsync(
    [EnumeratorCancellation] CancellationToken ct = default)
    {
        await Task.CompletedTask; // satisfy async requirement
        yield break;              // immediately complete — mock has no audio
    }

    // ── Metrics ──────────────────────────────────────────────────────────────

    private void OnMetricsTick(object? sender, ElapsedEventArgs e)
    {
        // Report on the tuned signal (closest to VFO offset)
        var tuned = _signals.MinBy(s => Math.Abs(s.OffsetHz - State.VfoOffsetHz));
        float sig = (tuned?.PeakDbm ?? -100f) + (float)(_rng.NextDouble() * 4 - 2);
        float noise = -112f + (float)(_rng.NextDouble() * 2);
        float snr = sig - noise;
        bool sq = State.SquelchEnabled && sig < (float)State.SquelchDb;
        MetricsUpdated?.Invoke(new SignalMetrics(sig, noise, snr, sq));
    }

    // ── Command stubs ─────────────────────────────────────────────────────────

    public Task SetBandwidthAsync(double hz) { State.BandwidthHz = hz; StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetFrequencyAsync(double hz) { State.CenterFrequencyHz = hz; StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetVfoOffsetAsync(double hz) { State.VfoOffsetHz = hz; StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetModeAsync(DemodMode mode) { State.Mode = mode; StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetFilterAsync(double lo, double hi) { State.FilterLowHz = lo; State.FilterHighHz = hi; StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetSquelchAsync(double db, bool en) { State.SquelchDb = db; State.SquelchEnabled = en; StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetAntennaAsync(AntennaPort p) { State.Antenna = p; StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetGainAsync(int db, bool agc) { State.GainDb = db; State.AgcEnabled = agc; StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetLnaStateAsync(int s) { State.LnaState = Math.Clamp(s, 0, 9); StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetVolumeAsync(double v) { State.Volume = Math.Clamp(v, 0, 1); StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetMuteAsync(bool m) { State.Muted = m; StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetNoiseBlankerAsync(bool en) { State.NoiseBlanker = en; StateChanged?.Invoke(); return Task.CompletedTask; }
    public Task SetNotchFilterAsync(bool en) { State.NotchFilter = en; StateChanged?.Invoke(); return Task.CompletedTask; }

    public void Dispose() { _wfTimer.Dispose(); _metricsTimer.Dispose(); }

    public Task RefreshDeviceListAsync()
    {
        return Task.CompletedTask;
    }
}
