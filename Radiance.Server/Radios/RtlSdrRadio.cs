using Radiance.Shared;
using System.Runtime.InteropServices;

namespace Radiance.Server.Radios;

/// <summary>
/// RTL-SDR dongles (RTL2832U) through the user's own librtlsdr. Without the library there are simply no RTL radios to list.
/// </summary>
public sealed class RtlSdrBackend : IRadioBackend
{
    public const string BackendId = "rtlsdr";
    private readonly Lazy<IRtlSdrApi?> _api;
    private readonly ILogger _log;
    private readonly object _lock = new();
    private (int Index, DeviceInfo Info)? _open;

    public RtlSdrBackend(IConfiguration config, ILogger<RtlSdrBackend> log)
    {
        _log = log;
        _api = new Lazy<IRtlSdrApi?>(() => RtlSdrLibrary.TryLoad(config["Radio:RtlSdrLibrary"], config["Catalog:DataDir"] ?? "catalog-data", log));
    }

    public RtlSdrBackend(IRtlSdrApi api, ILogger log)
    {
        _log = log;
        _api = new Lazy<IRtlSdrApi?>(() => api);
    }

    public string Id => BackendId;

    public DriverStatus Status() => new(BackendId, "RTL-SDR", _api.Value is null ? DriverState.Missing : DriverState.Ready, null,
        OperatingSystem.IsWindows()
            ?
            [
                "Give the dongle the WinUSB driver with Zadig (zadig.akeo.ie).",
                "Copy rtlsdr.dll and the files beside it into %APPDATA%\\Radiance\\server\\drivers. A Blog V4 or V4L needs the build linked here.",
                "Restart Radiance, plug the dongle in, then scan.",
            ]
            :
            [
                "Install librtlsdr with your package manager.",
                "On Linux, blacklist the dvb_usb_rtl28xxu driver.",
                "Restart Radiance, plug the dongle in, then scan.",
            ],
        "https://github.com/rtlsdrblog/rtl-sdr-blog/releases");

    public IReadOnlyList<DeviceInfo> List()
    {
        lock (_lock)
        {
            if (_api.Value is not { } api) return [];
            try { return Enumerate(api).Select(d => d.Info).ToArray(); }
            catch (Exception ex)
            {
                _log.LogWarning("RTL-SDR: cannot list radios ({Message}).", ex.Message);
                return [];
            }
        }
    }

    private List<(int Index, DeviceInfo Info)> Enumerate(IRtlSdrApi api)
    {
        var found = new List<(int Index, DeviceInfo Info)>();
        var count = api.Count;
        for (var i = 0; i < count; i++)
        {
            // The dongle that is streaming cannot be asked for its name again.
            if (_open is { } o && o.Index == i) { found.Add((i, o.Info with { InUse = true })); continue; }
            var (maker, product, serial) = api.Strings(i);
            // Many dongles ship with the same serial, so a repeated or missing one is told apart by its place.
            if (serial.Length == 0 || found.Any(f => f.Info.Serial == serial)) serial = $"{serial}#{i}";
            var name = product.Equals("Blog V4L", StringComparison.OrdinalIgnoreCase) ? "RTL-SDR Blog V4L"
                : product.Equals("Blog V4", StringComparison.OrdinalIgnoreCase) ? "RTL-SDR Blog V4"
                : product.Length > 0 ? $"RTL-SDR ({product})" : "RTL-SDR";
            found.Add((i, new DeviceInfo($"{BackendId}:{serial}", BackendId, name, serial, false)));
        }
        return found;
    }

    public IRadioSource Open(string deviceId)
    {
        lock (_lock)
        {
            var api = _api.Value ?? throw new InvalidOperationException("The RTL-SDR library (librtlsdr) is not installed.");
            var all = Enumerate(api);
            var match = all.FindIndex(d => d.Info.Id == deviceId);
            if (match < 0) throw new InvalidOperationException("That RTL-SDR was not found. It may have been unplugged.");
            var (index, info) = all[match];
            var dev = api.Open(index);
            if (dev == 0)
                throw new InvalidOperationException("The RTL-SDR could not be opened. Another program may be using it, or its WinUSB driver is not installed.");
            _open = (index, info);
            return new RtlSdrSource(api, dev, info, _log, () => { lock (_lock) _open = null; });
        }
    }
}

public sealed class RtlSdrSource : IRadioSource
{
    private readonly IRtlSdrApi _api;
    private readonly ILogger _log;
    private readonly Action _closed;
    private readonly int[] _gains;
    private nint _dev;
    private Thread? _thread;
    private volatile bool _stopping;
    private bool _agc;
    private double _gain;

    public event Action<RadioNotice>? Notice;
    public RadioCapabilities Capabilities { get; }

    public RtlSdrSource(IRtlSdrApi api, nint dev, DeviceInfo info, ILogger log, Action closed)
    {
        _api = api;
        _dev = dev;
        _log = log;
        _closed = closed;
        _gains = api.TunerGains(dev);
        // The V4 and V4L reach HF through their own upconverter, so direct sampling does nothing for them.
        var upconverts = info.Name is "RTL-SDR Blog V4" or "RTL-SDR Blog V4L";

        List<GainStage> gains = [];
        if (_gains.Length > 0)
        {
            double min = Math.Floor(_gains[0] / 10.0), max = Math.Ceiling(_gains[^1] / 10.0);
            _gain = Math.Clamp(30, min, max);
            gains.Add(new GainStage("tuner", "Tuner gain", min, max, 1, "dB", false, _gain,
                "The tuner has its own steps; the nearest one is used. Lower it if strong stations overload the radio."));
        }
        List<RadioOption> options = [new("digital-agc", "Digital AGC", OptionKind.Toggle, "off", Help: "A second automatic gain control inside the chip.")];
        if (api.HasBiasTee)
            options.Add(new("bias-t", "Bias-T power", OptionKind.Toggle, "off",
                Help: "Puts power on the antenna connector, on dongles that have it. Leave off for a passive antenna.", Caution: true));
        if (!upconverts)
            options.Add(new("direct", "HF direct sampling", OptionKind.Choice, "Off", ["Off", "I input", "Q input"],
                "For listening below 24 MHz. An RTL-SDR Blog V3 uses the Q input."));

        Capabilities = new RadioCapabilities(
            RtlSdrBackend.BackendId, info.Name, info.Serial,
            MinHz: 500_000, MaxHz: 1_766_000_000,
            SampleRates: [250_000, 1_024_000, 1_536_000, 1_920_000, 2_048_000, 2_400_000],
            HasAgc: _gains.Length > 0, Gains: [.. gains], Options: [.. options],
            Note: upconverts ? null : "Below about 24 MHz this dongle needs HF direct sampling, or an upconverter.");
    }

    public void Start(RadioConfig c, IqSink sink)
    {
        Check(_api.SetSampleRate(_dev, (uint)c.SampleRateHz), "set the span");
        _agc = c.Agc && Capabilities.HasAgc;
        if (c.Gains.TryGetValue("tuner", out var g)) _gain = g;
        ApplyGain();
        foreach (var o in Capabilities.Options)
            SetOption(o.Id, c.Options.TryGetValue(o.Id, out var v) ? v : o.Default);
        SetCenter(c.CenterHz);
        Check(_api.ResetBuffer(_dev), "start");

        _stopping = false;
        _thread = new Thread(() => Read(sink)) { IsBackground = true, Name = "rtlsdr", Priority = ThreadPriority.AboveNormal };
        _thread.Start();
    }

    private void Read(IqSink sink)
    {
        var reset = true;
        byte[] raw = [];
        var result = _api.Read(_dev, (buf, len) =>
        {
            if (_stopping || len <= 0) return;
            if (raw.Length < len) raw = new byte[len];
            Marshal.Copy(buf, raw, 0, len);
            try { sink(ToFloat(raw.AsSpan(0, len)), reset); }
            catch (Exception ex) { _log.LogError(ex, "RTL-SDR: handling samples failed."); }
            reset = false;
        });
        if (!_stopping) Notice?.Invoke(new RadioNotice($"The RTL-SDR stopped sending (code {result}). It may have been unplugged.", Fatal: true));
    }

    /// <summary>Unsigned bytes, I then Q, to floats of full scale 1. The middle of the converter's range is a little under 128.</summary>
    public static float[] ToFloat(ReadOnlySpan<byte> raw)
    {
        var iq = new float[raw.Length & ~1];
        for (var i = 0; i < iq.Length; i++) iq[i] = (raw[i] - 127.4f) / 128f;
        return iq;
    }

    public void SetCenter(double hz) => Check(_api.SetCenterFreq(_dev, (uint)Math.Round(hz)), $"tune to {hz / 1e6:0.###} MHz");
    public void SetSampleRate(double hz) => Check(_api.SetSampleRate(_dev, (uint)hz), "set the span");

    public void SetAgc(bool enabled)
    {
        _agc = enabled;
        ApplyGain();
    }

    public void SetGain(string stage, double value)
    {
        if (stage != "tuner") throw new ArgumentException($"This radio has no gain stage '{stage}'.");
        _gain = value;
        ApplyGain();
    }

    private void ApplyGain()
    {
        if (_gains.Length == 0) return;
        Check(_api.SetManualGain(_dev, !_agc), "set the gain mode");
        if (!_agc) Check(_api.SetTunerGain(_dev, _gains.MinBy(x => Math.Abs(x - _gain * 10))), "set the gain");
    }

    public void SetOption(string id, string value)
    {
        var opt = Capabilities.Options.FirstOrDefault(o => o.Id == id)
            ?? throw new ArgumentException($"This radio has no option '{id}'.");
        if (opt.Kind == OptionKind.Choice && !(opt.Choices?.Contains(value) ?? false))
            throw new ArgumentException($"'{value}' is not one of the choices for {opt.Label}.");
        var on = value == "on";
        Check(id switch
        {
            "digital-agc" => _api.SetDigitalAgc(_dev, on),
            "bias-t" => _api.SetBiasTee(_dev, on),
            "direct" => _api.SetDirectSampling(_dev, value == "I input" ? 1 : value == "Q input" ? 2 : 0),
            _ => -1,
        }, $"change {opt.Label}");
    }

    private static void Check(int result, string what)
    {
        if (result < 0) throw new InvalidOperationException($"The RTL-SDR would not {what} (code {result}).");
    }

    public void Stop()
    {
        if (_thread is null) return;
        _stopping = true;
        // A cancel that arrives before the read has begun is lost, so it is repeated until the thread ends.
        for (var i = 0; i < 40; i++)
        {
            _api.Cancel(_dev);
            if (_thread.Join(50)) break;
        }
        _thread = null;
    }

    public void Dispose()
    {
        if (_dev == 0) return;
        Stop();
        _api.Close(_dev);
        _dev = 0;
        _closed();
    }
}
