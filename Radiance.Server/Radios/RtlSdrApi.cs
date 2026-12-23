using System.Runtime.InteropServices;

namespace Radiance.Server.Radios;

/// <summary>The part of librtlsdr that Radiance uses. An interface so that the radio can be tested without a dongle.</summary>
public interface IRtlSdrApi
{
    int Count { get; }
    /// <summary>The names the dongle reports. Empty strings when it cannot be read (no driver, or another program has it).</summary>
    (string Maker, string Product, string Serial) Strings(int index);
    nint Open(int index);
    void Close(nint dev);
    /// <summary>The tuner's gain steps in tenths of a dB, lowest first.</summary>
    int[] TunerGains(nint dev);
    int SetSampleRate(nint dev, uint hz);
    int SetCenterFreq(nint dev, uint hz);
    int SetManualGain(nint dev, bool manual);
    int SetTunerGain(nint dev, int tenthsDb);
    int SetDigitalAgc(nint dev, bool on);
    /// <summary>0 off, 1 the I input, 2 the Q input.</summary>
    int SetDirectSampling(nint dev, int mode);
    /// <summary>False when this build of the library has no bias tee control.</summary>
    bool HasBiasTee { get; }
    int SetBiasTee(nint dev, bool on);
    int ResetBuffer(nint dev);
    /// <summary>Calls <paramref name="block"/> with raw unsigned 8-bit I/Q until <see cref="Cancel"/> or a failure.</summary>
    int Read(nint dev, Action<nint, int> block);
    int Cancel(nint dev);
}

/// <summary>
/// librtlsdr, loaded from wherever the user installed it. It is GPL, so Radiance does not ship it.
/// </summary>
public sealed class RtlSdrLibrary : IRtlSdrApi
{
    private const CallingConvention C = CallingConvention.Cdecl;
    [UnmanagedFunctionPointer(C)] private delegate uint CountFn();
    [UnmanagedFunctionPointer(C)] private delegate int StringsFn(uint index, byte[] maker, byte[] product, byte[] serial);
    [UnmanagedFunctionPointer(C)] private delegate int OpenFn(out nint dev, uint index);
    [UnmanagedFunctionPointer(C)] private delegate int DevFn(nint dev);
    [UnmanagedFunctionPointer(C)] private delegate int DevUintFn(nint dev, uint value);
    [UnmanagedFunctionPointer(C)] private delegate int DevIntFn(nint dev, int value);
    [UnmanagedFunctionPointer(C)] private delegate int GainsFn(nint dev, [Out] int[]? gains);
    [UnmanagedFunctionPointer(C)] private delegate void BlockFn(nint buf, uint len, nint context);
    [UnmanagedFunctionPointer(C)] private delegate int ReadFn(nint dev, BlockFn block, nint context, uint buffers, uint length);

    private readonly CountFn _count;
    private readonly StringsFn _strings;
    private readonly OpenFn _open;
    private readonly DevFn _close, _reset, _cancel;
    private readonly DevUintFn _rate, _freq;
    private readonly DevIntFn _gainMode, _gain, _agc, _direct;
    private readonly DevIntFn? _bias;
    private readonly GainsFn _gains;
    private readonly ReadFn _read;

    private RtlSdrLibrary(nint lib)
    {
        T Get<T>(string name) where T : Delegate => Marshal.GetDelegateForFunctionPointer<T>(NativeLibrary.GetExport(lib, name));
        _count = Get<CountFn>("rtlsdr_get_device_count");
        _strings = Get<StringsFn>("rtlsdr_get_device_usb_strings");
        _open = Get<OpenFn>("rtlsdr_open");
        _close = Get<DevFn>("rtlsdr_close");
        _reset = Get<DevFn>("rtlsdr_reset_buffer");
        _cancel = Get<DevFn>("rtlsdr_cancel_async");
        _rate = Get<DevUintFn>("rtlsdr_set_sample_rate");
        _freq = Get<DevUintFn>("rtlsdr_set_center_freq");
        _gainMode = Get<DevIntFn>("rtlsdr_set_tuner_gain_mode");
        _gain = Get<DevIntFn>("rtlsdr_set_tuner_gain");
        _agc = Get<DevIntFn>("rtlsdr_set_agc_mode");
        _direct = Get<DevIntFn>("rtlsdr_set_direct_sampling");
        _gains = Get<GainsFn>("rtlsdr_get_tuner_gains");
        _read = Get<ReadFn>("rtlsdr_read_async");
        if (NativeLibrary.TryGetExport(lib, "rtlsdr_set_bias_tee", out var bias)) _bias = Marshal.GetDelegateForFunctionPointer<DevIntFn>(bias);
    }

    /// <summary>
    /// The first copy that loads: the file named in settings, then a <c>drivers</c> folder beside the server's data, then wherever
    /// the system looks. Null if there is none.
    /// </summary>
    public static RtlSdrLibrary? TryLoad(string? named, string dataDir, ILogger log)
    {
        string[] names = OperatingSystem.IsWindows() ? ["rtlsdr.dll", "librtlsdr.dll"] : ["librtlsdr.so.2", "librtlsdr.so.0", "librtlsdr.so", "librtlsdr.dylib"];
        var candidates = new List<string>();
        if (!string.IsNullOrWhiteSpace(named)) candidates.Add(named);
        candidates.AddRange(names.Select(n => Path.GetFullPath(Path.Combine(dataDir, "drivers", n))));
        candidates.AddRange(names);
        foreach (var path in candidates)
        {
            if (!NativeLibrary.TryLoad(path, out var lib)) continue;
            try
            {
                var api = new RtlSdrLibrary(lib);
                log.LogInformation("RTL-SDR: using {Path}.", path);
                return api;
            }
            catch (EntryPointNotFoundException ex) { log.LogWarning("RTL-SDR: {Path} is not a usable librtlsdr ({Message}).", path, ex.Message); }
        }
        return null;
    }

    public int Count => (int)_count();

    public (string Maker, string Product, string Serial) Strings(int index)
    {
        byte[] m = new byte[256], p = new byte[256], s = new byte[256];
        if (_strings((uint)index, m, p, s) != 0) return ("", "", "");
        static string Text(byte[] b) => System.Text.Encoding.ASCII.GetString(b, 0, Math.Max(0, Array.IndexOf(b, (byte)0)));
        return (Text(m), Text(p), Text(s));
    }

    public nint Open(int index) => _open(out var dev, (uint)index) == 0 ? dev : 0;
    public void Close(nint dev) => _close(dev);

    public int[] TunerGains(nint dev)
    {
        var n = _gains(dev, null);
        if (n <= 0) return [];
        var gains = new int[n];
        _gains(dev, gains);
        return gains;
    }

    public int SetSampleRate(nint dev, uint hz) => _rate(dev, hz);
    public int SetCenterFreq(nint dev, uint hz) => _freq(dev, hz);
    public int SetManualGain(nint dev, bool manual) => _gainMode(dev, manual ? 1 : 0);
    public int SetTunerGain(nint dev, int tenthsDb) => _gain(dev, tenthsDb);
    public int SetDigitalAgc(nint dev, bool on) => _agc(dev, on ? 1 : 0);
    public int SetDirectSampling(nint dev, int mode) => _direct(dev, mode);
    public bool HasBiasTee => _bias is not null;
    public int SetBiasTee(nint dev, bool on) => _bias?.Invoke(dev, on ? 1 : 0) ?? -1;
    public int ResetBuffer(nint dev) => _reset(dev);
    public int Cancel(nint dev) => _cancel(dev);

    public int Read(nint dev, Action<nint, int> block)
    {
        BlockFn callback = (buf, len, _) => block(buf, (int)len);
        var result = _read(dev, callback, 0, 0, 16384);   // 8192 samples a block: a few milliseconds
        GC.KeepAlive(callback);
        return result;
    }
}
