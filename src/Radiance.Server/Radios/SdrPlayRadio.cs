using Radiance.Server.Native;
using Radiance.Shared;
using System.Runtime.InteropServices;

namespace Radiance.Server.Radios;

/// <summary>
/// SDRplay RSP radios (RSP1/1A/1B/2/duo/dx/dxR2) through the vendor's sdrplay_api. Each model describes its own gain stages and
/// options here, so nothing above this file needs to know which RSP is plugged in.
/// </summary>
public sealed class SdrPlayBackend : IRadioBackend
{
    public const string BackendId = "sdrplay";
    private readonly ILogger<SdrPlayBackend> _log;
    private readonly object _lock = new();
    private SdrPlayDevice? _activeDevice;
    private string? _failure;   // why the last listing failed

    public SdrPlayBackend(ILogger<SdrPlayBackend> log) => _log = log;

    public string Id => BackendId;

    public IReadOnlyList<DeviceInfo> List()
    {
        lock (_lock)
        {
            // The API cannot be enumerated while a radio is streaming from it, so report the active one.
            if (_activeDevice is { } a) return [Info(a, true)];
            if (SdrPlayLoader.Handle == IntPtr.Zero) return [];
            try
            {
                SdrPlay.Check(SdrPlay.sdrplay_api_Open(), "Open");
                try
                {
                    SdrPlay.Check(SdrPlay.sdrplay_api_LockDeviceApi(), "LockDeviceApi");
                    try
                    {
                        var buf = new SdrPlayDevice[8];
                        SdrPlay.Check(SdrPlay.sdrplay_api_GetDevices(buf, out uint count, 8), "GetDevices");
                        _failure = null;
                        return buf.Take((int)count).Select(d => Info(d, false)).ToArray();
                    }
                    finally { SdrPlay.sdrplay_api_UnlockDeviceApi(); }
                }
                finally { SdrPlay.sdrplay_api_Close(); }
            }
            catch (Exception ex)
            {
                if (_failure is null) _log.LogWarning("SDRplay: cannot list radios ({Message}).", ex.Message);
                _failure = ex.Message;
                return [];
            }
        }
    }

    public DriverStatus Status()
    {
        lock (_lock)
        {
            var windows = OperatingSystem.IsWindows();
            string[] setup =
            [
                "Install the SDRplay API from sdrplay.com. SDRconnect and SDRuno include it.",
                windows ? "Check that SDRplay API Service is running in Windows Services. Its Recovery tab can restart it after a crash."
                        : "Check that the sdrplay service is running.",
                "Plug the radio in, close other SDR programs, then scan.",
            ];
            DriverStatus Say(DriverState state, string? message = null) =>
                new(BackendId, "SDRplay", state, message, setup, "https://www.sdrplay.com/downloads/");

            if (SdrPlayLoader.Handle == IntPtr.Zero) return Say(DriverState.Missing);
            // A radio already open keeps being listed, so a service that has died underneath it has to be looked for.
            if (_failure is null && _activeDevice is null) return Say(DriverState.Ready);
            if (!ServiceRunning())
                return Say(DriverState.Problem, "SDRplay's service is not running, so its radios cannot be used. "
                    + (windows ? "Start SDRplay API Service in Windows Services, then scan." : "Start the sdrplay service, then scan."));
            return _failure is null ? Say(DriverState.Ready)
                : Say(DriverState.Problem, "SDRplay's service is running but not answering. Restart it, then scan.");
        }
    }

    private static bool ServiceRunning()
    {
        var found = System.Diagnostics.Process.GetProcessesByName("sdrplay_apiService");
        foreach (var p in found) p.Dispose();
        return found.Length > 0;
    }

    private static DeviceInfo Info(SdrPlayDevice d, bool inUse) =>
        new($"{BackendId}:{d.SerNo}", BackendId, "SDRplay " + SdrPlayModel.Name(d.HwVer), d.SerNo, inUse);

    public IRadioSource Open(string deviceId)
    {
        lock (_lock)
        {
            if (SdrPlayLoader.Handle == IntPtr.Zero)
                throw new InvalidOperationException("The SDRplay driver (sdrplay_api.dll) is not installed.");
            var serial = deviceId.Contains(':') ? deviceId[(deviceId.IndexOf(':') + 1)..] : deviceId;

            if (SdrPlay.sdrplay_api_Open() is var opened && opened != SdrPlayErr.Success)
            {
                _failure = SdrPlay.ErrStr(opened);
                throw new InvalidOperationException(Status().Message);
            }
            SdrPlayDevice dev;
            try
            {
                SdrPlay.Check(SdrPlay.sdrplay_api_LockDeviceApi(), "LockDeviceApi");
                try
                {
                    var buf = new SdrPlayDevice[8];
                    SdrPlay.Check(SdrPlay.sdrplay_api_GetDevices(buf, out uint count, 8), "GetDevices");
                    var found = buf.Take((int)count).Where(d => string.IsNullOrEmpty(serial) || d.SerNo == serial).ToList();
                    if (found.Count == 0)
                        throw new InvalidOperationException(string.IsNullOrEmpty(serial)
                            ? "No SDRplay radio found."
                            : $"The SDRplay radio {serial} was not found. It may be unplugged or in use by another program.");
                    dev = found[0];
                    dev.Tuner = TunerSelect.A;
                    if (dev.HwVer == SdrPlayHwVer.RSPduo) dev.RspDuoMode = 1;   // single tuner
                    SdrPlay.Check(SdrPlay.sdrplay_api_SelectDevice(ref dev), "SelectDevice");
                }
                finally { SdrPlay.sdrplay_api_UnlockDeviceApi(); }
            }
            catch
            {
                SdrPlay.sdrplay_api_Close();
                throw;
            }
            _activeDevice = dev;
            return new SdrPlaySource(dev, _log, () => { lock (_lock) _activeDevice = null; });
        }
    }
}

static class SdrPlayModel
{
    public static string Name(SdrPlayHwVer v) => v switch
    {
        SdrPlayHwVer.RSP1 => "RSP1",
        SdrPlayHwVer.RSP1A => "RSP1A",
        SdrPlayHwVer.RSP1B => "RSP1B",
        SdrPlayHwVer.RSP2 => "RSP2",
        SdrPlayHwVer.RSPduo => "RSPduo",
        SdrPlayHwVer.RSPdx => "RSPdx",
        SdrPlayHwVer.RSPdxR2 => "RSPdx-R2",
        _ => $"RSP (type {(int)v})",
    };

    /// <summary>How many LNA states the model has at most (the API limits some bands to fewer; an unavailable state is clamped).</summary>
    public static int LnaStates(SdrPlayHwVer v) => v switch
    {
        SdrPlayHwVer.RSP1 => 4,
        SdrPlayHwVer.RSP2 => 9,
        SdrPlayHwVer.RSPdx or SdrPlayHwVer.RSPdxR2 => 28,
        _ => 10,   // RSP1A, RSP1B, RSPduo
    };
}

public sealed class SdrPlaySource : IRadioSource
{
    private readonly SdrPlayDevice _dev0;
    private SdrPlayDevice _dev;
    private readonly ILogger _log;
    private readonly Action _closed;
    private IntPtr _devParams, _rx;
    private bool _streaming, _released, _agc;
    private AgcControl _agcSpeed = AgcControl.AGC_50HZ;
    private IqSink? _sink;
    // Held as fields so the GC never collects the delegates while native code can still call them.
    private StreamCallback? _streamCb;
    private EventCallback? _eventCb;
    private readonly Dictionary<string, string> _options = new();

    public event Action<RadioNotice>? Notice;

    internal SdrPlaySource(SdrPlayDevice dev, ILogger log, Action closed)
    {
        _dev0 = dev; _dev = dev; _log = log; _closed = closed;
        Capabilities = Describe(dev);
    }

    public RadioCapabilities Capabilities { get; }

    private SdrPlayHwVer Hw => _dev0.HwVer;

    internal static RadioCapabilities Describe(SdrPlayDevice d)
    {
        var hw = d.HwVer;
        var gains = new List<GainStage>
        {
            new("lna", "LNA state", 0, SdrPlayModel.LnaStates(hw) - 1, 1, "state", true, 3,
                "Front-end gain reduction. 0 is the most gain; raise it when strong stations overload the radio. Bands with fewer steps use their highest."),
            new("if", "IF reduction", 20, 59, 1, "dB", true, 40,
                "Extra gain reduction after the tuner. Lower is louder."),
        };
        var options = new List<RadioOption>
        {
            new("agc-speed", "AGC speed", OptionKind.Choice, "Medium", ["Slow", "Medium", "Fast"],
                "How quickly automatic gain follows the signal. Slow suits speech on a fading band. No effect with AGC off."),
        };
        string? note = null;
        switch (hw)
        {
            case SdrPlayHwVer.RSP1A:
            case SdrPlayHwVer.RSP1B:
                options.Add(Toggle("bias-t", "Bias-T power", "Puts 4.7 V on the antenna connector for an active antenna or LNA. Leave off for a passive antenna.", true));
                options.Add(Toggle("fm-notch", "FM notch", "Cuts the FM broadcast band (about 88 to 108 MHz) to protect other signals."));
                options.Add(Toggle("dab-notch", "DAB notch", "Cuts digital radio broadcasts (about 174 to 240 MHz)."));
                break;
            case SdrPlayHwVer.RSP2:
                options.Add(new RadioOption("antenna", "Antenna", OptionKind.Choice, "Antenna A", ["Antenna A", "Antenna B", "Hi-Z"], "Hi-Z is the high impedance port for long wires below 60 MHz.", Connector: true));
                options.Add(Toggle("bias-t", "Bias-T power", "Puts power on antenna port B. Leave off for a passive antenna.", true));
                options.Add(Toggle("fm-notch", "FM notch", "Cuts the FM broadcast band."));
                break;
            case SdrPlayHwVer.RSPduo:
                options.Add(new RadioOption("antenna", "Antenna", OptionKind.Choice, "50 ohm", ["50 ohm", "Hi-Z"], "Hi-Z is the high impedance port for long wires below 60 MHz.", Connector: true));
                options.Add(Toggle("bias-t", "Bias-T power", "Puts power on the antenna connector. Leave off for a passive antenna.", true));
                options.Add(Toggle("fm-notch", "FM notch", "Cuts the FM broadcast band."));
                options.Add(Toggle("dab-notch", "DAB notch", "Cuts digital radio broadcasts."));
                options.Add(Toggle("am-notch", "AM broadcast notch", "Cuts the medium wave band on the Hi-Z port."));
                note = "Single tuner mode. The second tuner is not used.";
                break;
            case SdrPlayHwVer.RSPdx:
            case SdrPlayHwVer.RSPdxR2:
                options.Add(new RadioOption("antenna", "Antenna", OptionKind.Choice, "Antenna A", ["Antenna A", "Antenna B", "Antenna C"], "A and B cover everything. C is the BNC connector, for below 200 MHz.", Connector: true));
                options.Add(Toggle("bias-t", "Bias-T power", "Powers an active antenna or LNA on antenna port B only. Leave off for a passive antenna.", true));
                options.Add(Toggle("fm-notch", "FM + AM notch", "Cuts the FM and medium wave broadcast bands. Turn it off to listen to either."));
                options.Add(Toggle("dab-notch", "DAB notch", "Cuts digital radio broadcasts (about 174 to 240 MHz)."));
                break;
        }
        return new RadioCapabilities(
            SdrPlayBackend.BackendId, "SDRplay " + SdrPlayModel.Name(hw), d.SerNo,
            MinHz: 1_000, MaxHz: 2_000_000_000,
            SampleRates: [2_000_000, 4_000_000, 6_000_000, 8_000_000, 10_000_000],
            HasAgc: true, Gains: [.. gains], Options: [.. options], Note: note);
    }

    private static RadioOption Toggle(string id, string label, string help, bool caution = false) =>
        new(id, label, OptionKind.Toggle, "off", Help: help, Caution: caution);

    // ── Start / stop ──────────────────────────────────────────────────────────

    public void Start(RadioConfig c, IqSink sink)
    {
        _sink = sink;
        SdrPlay.Check(SdrPlay.sdrplay_api_GetDeviceParams(_dev.Dev, out var deviceParams), "GetDeviceParams");
        _devParams = Marshal.ReadIntPtr(deviceParams, 0);
        _rx = Marshal.ReadIntPtr(deviceParams, 8);

        WriteDouble(_devParams, SdrPlayParamOffsets.DevParams_FsHz, c.SampleRateHz);
        WriteDouble(_rx, SdrPlayParamOffsets.RxChan_RfHz, c.CenterHz);
        SdrPlayParamOffsets.WriteInt(_rx, SdrPlayParamOffsets.RxChan_BwType, (int)BwForSampleRate(c.SampleRateHz));
        SdrPlayParamOffsets.WriteInt(_rx, SdrPlayParamOffsets.RxChan_IfType, (int)IfkHz.Zero);
        WriteAgc(c.Agc);
        foreach (var g in c.Gains) WriteGain(g.Key, g.Value);
        foreach (var o in Capabilities.Options)
            WriteOption(o.Id, c.Options.TryGetValue(o.Id, out var v) ? v : o.Default, out _, out _);

        _streamCb = OnStream;
        _eventCb = OnEvent;
        var cbs = new CallbackFns { StreamACbFn = _streamCb, StreamBCbFn = _streamCb, EventCbFn = _eventCb };
        SdrPlay.Check(SdrPlay.sdrplay_api_Init(_dev.Dev, ref cbs, IntPtr.Zero), "Init");
        _streaming = true;
        _log.LogInformation("SDRplay {Model} {Serial}: streaming at {Hz:F0} Hz, {Sps:F0} sps.", Capabilities.Model, Capabilities.Serial, c.CenterHz, c.SampleRateHz);
    }

    public void Stop()
    {
        if (_streaming) { SdrPlay.sdrplay_api_Uninit(_dev.Dev); _streaming = false; }
    }

    public void Dispose()
    {
        if (_released) return;
        Stop();
        SdrPlay.sdrplay_api_ReleaseDevice(ref _dev);
        SdrPlay.sdrplay_api_Close();   // the API needs a full Open/Close cycle before the next SelectDevice
        _released = true;
        _closed();
    }

    // ── Settings ──────────────────────────────────────────────────────────────

    public void SetCenter(double hz)
    {
        WriteDouble(_rx, SdrPlayParamOffsets.RxChan_RfHz, hz);
        Update(ReasonForUpdate.Tuner_Frf);
    }

    public void SetSampleRate(double hz)
    {
        WriteDouble(_devParams, SdrPlayParamOffsets.DevParams_FsHz, hz);
        SdrPlayParamOffsets.WriteInt(_rx, SdrPlayParamOffsets.RxChan_BwType, (int)BwForSampleRate(hz));
        Update(ReasonForUpdate.Dev_Fs | ReasonForUpdate.Tuner_BwType);
    }

    public void SetAgc(bool enabled)
    {
        WriteAgc(enabled);
        Update(ReasonForUpdate.Ctrl_Agc);
    }

    public void SetGain(string stage, double value)
    {
        WriteGain(stage, value);
        Update(ReasonForUpdate.Tuner_Gr);
    }

    public void SetOption(string id, string value)
    {
        WriteOption(id, value, out var reason, out var ext);
        Update(reason, ext);
    }

    private void WriteAgc(bool enabled)
    {
        _agc = enabled;
        SdrPlayParamOffsets.WriteInt(_rx, SdrPlayParamOffsets.RxChan_AgcEnable, (int)(enabled ? _agcSpeed : AgcControl.Disable));
        SdrPlayParamOffsets.WriteInt(_rx, SdrPlayParamOffsets.RxChan_AgcSetPoint, -30);
    }

    private void WriteGain(string stage, double value)
    {
        var cap = Capabilities.Gains.FirstOrDefault(g => g.Id == stage)
            ?? throw new ArgumentException($"This radio has no gain stage '{stage}'.");
        int v = (int)Math.Round(Math.Clamp(value, cap.Min, cap.Max));
        if (stage == "lna") SdrPlayParamOffsets.WriteByte(_rx, SdrPlayParamOffsets.RxChan_LnaState, (byte)v);
        else SdrPlayParamOffsets.WriteInt(_rx, SdrPlayParamOffsets.RxChan_GainRdB, v);
    }

    /// <summary>Writes one option into the parameter block and says which update flags apply it.</summary>
    private void WriteOption(string id, string value, out ReasonForUpdate reason, out ReasonForUpdateExt ext)
    {
        reason = ReasonForUpdate.None; ext = ReasonForUpdateExt.None;
        var opt = Capabilities.Options.FirstOrDefault(o => o.Id == id)
            ?? throw new ArgumentException($"This radio has no option '{id}'.");
        if (opt.Kind == OptionKind.Choice && !(opt.Choices?.Contains(value) ?? false))
            throw new ArgumentException($"'{value}' is not one of the choices for {opt.Label}.");
        bool on = value == "on";
        byte b = (byte)(on ? 1 : 0);
        _options[id] = value;

        if (id == "agc-speed")
        {
            _agcSpeed = value switch { "Slow" => AgcControl.AGC_5HZ, "Fast" => AgcControl.AGC_100HZ, _ => AgcControl.AGC_50HZ };
            WriteAgc(_agc);
            reason = ReasonForUpdate.Ctrl_Agc;
            return;
        }

        switch (Hw, id)
        {
            case (SdrPlayHwVer.RSP1A or SdrPlayHwVer.RSP1B, "bias-t"): Rx(SdrPlayParamOffsets.RxChan_Rsp1aBiasT, b); reason = ReasonForUpdate.Rsp1a_BiasT; break;
            case (SdrPlayHwVer.RSP1A or SdrPlayHwVer.RSP1B, "fm-notch"): Dev(SdrPlayParamOffsets.DevParams_Rsp1aRfNotch, b); reason = ReasonForUpdate.Rsp1a_RfNotch; break;
            case (SdrPlayHwVer.RSP1A or SdrPlayHwVer.RSP1B, "dab-notch"): Dev(SdrPlayParamOffsets.DevParams_Rsp1aDabNotch, b); reason = ReasonForUpdate.Rsp1a_RfDabNotch; break;

            case (SdrPlayHwVer.RSP2, "bias-t"): Rx(SdrPlayParamOffsets.RxChan_Rsp2BiasT, b); reason = ReasonForUpdate.Rsp2_BiasT; break;
            case (SdrPlayHwVer.RSP2, "fm-notch"): Rx(SdrPlayParamOffsets.RxChan_Rsp2RfNotch, b); reason = ReasonForUpdate.Rsp2_RfNotch; break;
            case (SdrPlayHwVer.RSP2, "antenna"):
                // Hi-Z is the AM port; A and B are the two normal antenna connectors.
                SdrPlayParamOffsets.WriteInt(_rx, SdrPlayParamOffsets.RxChan_Rsp2AmPort, value == "Hi-Z" ? 1 : 0);
                SdrPlayParamOffsets.WriteInt(_rx, SdrPlayParamOffsets.RxChan_Rsp2Antenna, value == "Antenna B" ? 6 : 5);
                reason = ReasonForUpdate.Rsp2_AmPort | ReasonForUpdate.Rsp2_Antenna; break;

            case (SdrPlayHwVer.RSPduo, "antenna"):
                SdrPlayParamOffsets.WriteInt(_rx, SdrPlayParamOffsets.RxChan_RspDuoAmPort, value == "Hi-Z" ? 1 : 0);
                reason = ReasonForUpdate.RspDuo_AmPort; break;
            case (SdrPlayHwVer.RSPduo, "bias-t"): Rx(SdrPlayParamOffsets.RxChan_RspDuoBiasT, b); reason = ReasonForUpdate.RspDuo_BiasT; break;
            case (SdrPlayHwVer.RSPduo, "fm-notch"): Rx(SdrPlayParamOffsets.RxChan_RspDuoRfNotch, b); reason = ReasonForUpdate.RspDuo_RfNotch; break;
            case (SdrPlayHwVer.RSPduo, "dab-notch"): Rx(SdrPlayParamOffsets.RxChan_RspDuoDabNotch, b); reason = ReasonForUpdate.RspDuo_RfDabNotch; break;
            case (SdrPlayHwVer.RSPduo, "am-notch"): Rx(SdrPlayParamOffsets.RxChan_RspDuoAmNotch, b); reason = ReasonForUpdate.RspDuo_Tuner1AmNotch; break;

            case (SdrPlayHwVer.RSPdx or SdrPlayHwVer.RSPdxR2, "antenna"):
                SdrPlayParamOffsets.WriteInt(_devParams, SdrPlayParamOffsets.DevParams_RspDxAntenna,
                    value == "Antenna B" ? 1 : value == "Antenna C" ? 2 : 0);
                ext = ReasonForUpdateExt.RspDx_AntennaControl; break;
            case (SdrPlayHwVer.RSPdx or SdrPlayHwVer.RSPdxR2, "bias-t"): Dev(SdrPlayParamOffsets.DevParams_RspDxBiasT, b); ext = ReasonForUpdateExt.RspDx_BiasTControl; break;
            case (SdrPlayHwVer.RSPdx or SdrPlayHwVer.RSPdxR2, "fm-notch"): Dev(SdrPlayParamOffsets.DevParams_RspDxRfNotch, b); ext = ReasonForUpdateExt.RspDx_RfNotchControl; break;
            case (SdrPlayHwVer.RSPdx or SdrPlayHwVer.RSPdxR2, "dab-notch"): Dev(SdrPlayParamOffsets.DevParams_RspDxDabNotch, b); ext = ReasonForUpdateExt.RspDx_RfDabNotchControl; break;
            default: throw new ArgumentException($"Option '{id}' is not supported on this radio.");
        }
    }

    private void Rx(int offset, byte v) => SdrPlayParamOffsets.WriteByte(_rx, offset, v);
    private void Dev(int offset, byte v) => SdrPlayParamOffsets.WriteByte(_devParams, offset, v);
    private static void WriteDouble(IntPtr p, int off, double v) => SdrPlayParamOffsets.WriteDouble(p, off, v);

    private void Update(ReasonForUpdate r, ReasonForUpdateExt e = ReasonForUpdateExt.None)
    {
        if (!_streaming) return;
        var err = SdrPlay.sdrplay_api_Update(_dev.Dev, TunerSelect.A, r, e);
        if (err != SdrPlayErr.Success)
            throw new InvalidOperationException($"The radio refused the change: {SdrPlay.ErrStr(err)}.");
    }

    /// <summary>The tightest hardware filter that still covers the whole span.</summary>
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

    // ── Callbacks (native thread) ─────────────────────────────────────────────

    private void OnStream(IntPtr xi, IntPtr xq, IntPtr cbParams, uint numSamples, uint reset, IntPtr ctx)
    {
        int n = (int)numSamples;
        if (n <= 0) return;
        var buf = new float[n * 2];     // the pipeline keeps the array, so it is not reused
        var i = new short[n]; var q = new short[n];
        Marshal.Copy(xi, i, 0, n);
        Marshal.Copy(xq, q, 0, n);
        const float scale = 1f / 32768f;
        for (int k = 0; k < n; k++) { buf[2 * k] = i[k] * scale; buf[2 * k + 1] = q[k] * scale; }
        _sink?.Invoke(buf, reset != 0);
    }

    private void OnEvent(SdrPlayEvent id, TunerSelect tuner, IntPtr cbParams, IntPtr ctx)
    {
        switch (id)
        {
            case SdrPlayEvent.DeviceRemoved: Notice?.Invoke(new("The radio was unplugged.", true)); break;
            case SdrPlayEvent.DeviceFailure: Notice?.Invoke(new("The radio reported a failure.", true)); break;
            case SdrPlayEvent.PowerOverloadChange:
                // The first field says whether it started (0) or passed (1). The API sends nothing more until it is acknowledged.
                bool started = cbParams != IntPtr.Zero && Marshal.ReadInt32(cbParams) == 0;
                SdrPlay.sdrplay_api_Update(_dev.Dev, tuner, ReasonForUpdate.Ctrl_OverloadMsgAck, ReasonForUpdateExt.None);
                Notice?.Invoke(new("A signal is too strong for the radio. Raise the LNA state or IF reduction, or turn on a notch.", Warning: started));
                break;
        }
    }
}
