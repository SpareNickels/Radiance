using Radiance.Shared;

namespace Radiance.Server.Radios;

/// <summary>A message from a radio. Fatal means the radio is gone or unusable and the manager should disconnect it.</summary>
public sealed record RadioNotice(string Message, bool Fatal = false,
    /// <summary>True when a condition worth showing on screen starts, false when it has passed. Null for a plain notice.</summary>
    bool? Warning = null);

/// <summary>Receives a block of interleaved float32 I/Q ([I0, Q0, I1, Q1, ...], full scale 1.0). Called on the radio's own thread.</summary>
public delegate void IqSink(float[] interleaved, bool reset);

/// <summary>What a radio is asked to start with.</summary>
public sealed record RadioConfig(
    double CenterHz,
    double SampleRateHz,
    bool Agc,
    IReadOnlyDictionary<string, double> Gains,
    IReadOnlyDictionary<string, string> Options);

/// <summary>
/// One kind of radio the server can find and open (SDRplay, a simulated radio, later rtl_tcp and others). A backend knows how to
/// list the radios it can see and how to open one; it never touches the DSP pipeline.
/// </summary>
public interface IRadioBackend
{
    /// <summary>Short stable name used in device ids and shown as the radio's driver: "sdrplay", "simulated".</summary>
    string Id { get; }

    /// <summary>Radios this backend can see now. Must not throw: a backend whose driver is missing reports no radios.</summary>
    IReadOnlyList<DeviceInfo> List();

    /// <summary>
    /// How this kind of radio's driver is doing, as of the last <see cref="List"/>, or null if it needs none. Must not throw.
    /// </summary>
    DriverStatus? Status() => null;

    /// <summary>Opens the radio with this device id (as listed) and returns it, not yet streaming. Throws with a plain message on failure.</summary>
    IRadioSource Open(string deviceId);
}

/// <summary>
/// One opened radio. It describes itself (<see cref="Capabilities"/>), streams I/Q into the sink it was started with, and applies the
/// settings it is given. The manager keeps the current values; the radio only applies them. Methods are called under the manager's
/// lock, one at a time.
/// </summary>
public interface IRadioSource : IDisposable
{
    RadioCapabilities Capabilities { get; }

    /// <summary>Applies the starting configuration and begins streaming into the sink.</summary>
    void Start(RadioConfig config, IqSink sink);

    void SetCenter(double hz);
    void SetSampleRate(double hz);
    void SetAgc(bool enabled);

    /// <summary>Sets a gain stage by the id in <see cref="RadioCapabilities.Gains"/>.</summary>
    void SetGain(string stage, double value);

    /// <summary>Sets an option by the id in <see cref="RadioCapabilities.Options"/>; toggles use "on" and "off".</summary>
    void SetOption(string id, string value);

    /// <summary>Stops streaming and releases the radio. Safe to call more than once.</summary>
    void Stop();

    /// <summary>Something the user should know about ("the radio was unplugged", "overload"). Raised on any thread.</summary>
    event Action<RadioNotice>? Notice;
}

/// <summary>Checks a radio's description is usable, so a mistake in a new radio shows up in a test and not on a user's screen.</summary>
public static class RadioCapabilitiesCheck
{
    /// <summary>Returns the problems found; empty means the description is sound.</summary>
    public static List<string> Problems(RadioCapabilities c)
    {
        var p = new List<string>();
        if (string.IsNullOrWhiteSpace(c.Model)) p.Add("no model name");
        if (c.MinHz <= 0 || c.MaxHz <= c.MinHz) p.Add("bad frequency range");
        if (c.SampleRates.Length == 0) p.Add("no sample rates");
        if (c.SampleRates.Zip(c.SampleRates.Skip(1)).Any(x => x.Second <= x.First)) p.Add("sample rates not rising");
        foreach (var d in c.Gains.GroupBy(g => g.Id).Where(g => g.Count() > 1)) p.Add($"gain id '{d.Key}' repeated");
        foreach (var g in c.Gains)
        {
            if (g.Max < g.Min || g.Step <= 0) p.Add($"gain '{g.Id}' has a bad range");
            if (g.Default < g.Min || g.Default > g.Max) p.Add($"gain '{g.Id}' default is outside its range");
        }
        foreach (var d in c.Options.GroupBy(o => o.Id).Where(g => g.Count() > 1)) p.Add($"option id '{d.Key}' repeated");
        foreach (var o in c.Options)
        {
            if (o.Kind == OptionKind.Toggle && o.Default is not ("on" or "off")) p.Add($"toggle '{o.Id}' default must be on or off");
            if (o.Kind == OptionKind.Choice && !(o.Choices?.Contains(o.Default) ?? false)) p.Add($"choice '{o.Id}' default is not one of its choices");
            if (o.Caution && o.Default != "off") p.Add($"option '{o.Id}' can power the antenna and must start off");
        }
        return p;
    }
}
