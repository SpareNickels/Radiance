using Radiance.Shared;

namespace Radiance.Server.Radios;

/// <summary>
/// A radio that needs no hardware: it makes a steady noise floor plus a few carriers (an AM broadcast tone and a pair of narrow
/// signals), so the whole path (waterfall, tuning, demodulators, audio, the controls) can be tried without a receiver, and
/// tests can run the real pipeline. It describes itself like any real radio, including a gain stage, an option and an AGC.
/// Off unless the server is started with <c>Radio:Simulated=true</c>.
/// </summary>
public sealed class SimulatedBackend : IRadioBackend
{
    public const string BackendId = "simulated";
    private bool _open;

    public string Id => BackendId;

    public IReadOnlyList<DeviceInfo> List() =>
        [new DeviceInfo($"{BackendId}:sim-1", BackendId, "Simulated radio", "sim-1", _open)];

    public IRadioSource Open(string deviceId)
    {
        _open = true;
        return new SimulatedSource(() => _open = false);
    }
}

public sealed class SimulatedSource : IRadioSource
{
    private readonly Action _closed;
    private Thread? _thread;
    private volatile bool _run;
    private IqSink? _sink;

    private double _center = 100_000_000, _rate = 2_000_000;
    private double _noiseAmp = 0.02;
    private volatile bool _agc;
    private double _gain = 0.5;
    private volatile bool _carriersOn = true;

#pragma warning disable CS0067 // part of the contract; this radio never has anything to report
    public event Action<RadioNotice>? Notice;
#pragma warning restore CS0067

    public SimulatedSource(Action closed) => _closed = closed;

    public RadioCapabilities Capabilities { get; } = new(
        Backend: SimulatedBackend.BackendId,
        Model: "Simulated radio",
        Serial: "sim-1",
        MinHz: 1_000, MaxHz: 2_000_000_000,
        SampleRates: [250_000, 1_000_000, 2_000_000, 4_000_000],
        HasAgc: true,
        Gains: [new GainStage("level", "Level", 0, 10, 1, "state", false, 5, "How strong the simulated signals are.")],
        Options: [new RadioOption("carriers", "Test signals", OptionKind.Toggle, "on", Help: "Turn the made-up signals off to see only noise."),
            new RadioOption("antenna", "Antenna", OptionKind.Choice, "Port A", ["Port A", "Port B"], "Two pretend connectors; they sound the same.", Connector: true),
            new RadioOption("bias-t", "Bias-T power", OptionKind.Toggle, "off", Help: "Powers nothing: it is here to try the setup.", Caution: true)],
        Note: "A made-up radio for trying things out. Signals sit at every 100 kHz plus an AM tone at 100.1 MHz.");

    public void Start(RadioConfig config, IqSink sink)
    {
        _sink = sink;
        _center = config.CenterHz;
        _rate = config.SampleRateHz;
        _agc = config.Agc;
        if (config.Gains.TryGetValue("level", out var g)) _gain = g / 10.0;
        if (config.Options.TryGetValue("carriers", out var c)) _carriersOn = c == "on";
        _run = true;
        _thread = new Thread(Loop) { IsBackground = true, Name = "simulated-radio" };
        _thread.Start();
    }

    public void SetCenter(double hz) => _center = hz;
    public void SetSampleRate(double hz) => _rate = hz;
    public void SetAgc(bool enabled) => _agc = enabled;
    public void SetGain(string stage, double value) { if (stage == "level") _gain = value / 10.0; }
    public void SetOption(string id, string value) { if (id == "carriers") _carriersOn = value == "on"; }

    private void Loop()
    {
        var rng = new Random(1);
        const int block = 4096;
        double phase = 0;           // sample clock, in samples
        double audioPhase = 0;      // 1 kHz tone phase
        var sw = System.Diagnostics.Stopwatch.StartNew();
        double produced = 0;
        bool reset = true;
        while (_run)
        {
            double rate = _rate, center = _center;
            // Pace the blocks to real time, so the rate looks like a real radio's.
            double due = sw.Elapsed.TotalSeconds * rate;
            if (produced + block > due) { Thread.Sleep(2); continue; }
            produced += block;

            var buf = new float[block * 2];
            double level = _agc ? 0.5 : _gain;
            for (int n = 0; n < block; n++)
            {
                double t = (phase + n) / rate;
                double i = (rng.NextDouble() - 0.5) * _noiseAmp, q = (rng.NextDouble() - 0.5) * _noiseAmp;
                if (_carriersOn)
                {
                    // Carriers every 100 kHz, narrow-band FM-ish (steady). One of them is AM with a 1 kHz tone.
                    double first = Math.Ceiling((center - rate / 2 * 0.9) / 100_000) * 100_000;
                    for (double f = first; f < center + rate / 2 * 0.9; f += 100_000)
                    {
                        double off = f - center;
                        double amp = 0.15 * level;
                        if (Math.Abs(f - 100_100_000) < 1) amp *= 0.6 * (1 + 0.8 * Math.Sin(2 * Math.PI * 1000 * (audioPhase + n / rate)));
                        double a = 2 * Math.PI * off * t;
                        i += amp * Math.Cos(a);
                        q += amp * Math.Sin(a);
                    }
                }
                buf[2 * n] = (float)i;
                buf[2 * n + 1] = (float)q;
            }
            phase += block;
            audioPhase += block / rate;
            try { _sink?.Invoke(buf, reset); } catch { /* the pipeline reports its own faults */ }
            reset = false;
        }
    }

    public void Stop()
    {
        _run = false;
        _thread?.Join(500);
        _thread = null;
    }

    public void Dispose()
    {
        Stop();
        _closed();
    }
}
