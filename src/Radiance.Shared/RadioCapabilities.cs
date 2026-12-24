namespace Radiance.Shared;

/// <summary>
/// What one connected radio can do. The radio describes itself, and the UI draws its controls from this, so no screen or module
/// needs to know a radio's name: a new radio only has to describe itself correctly.
/// </summary>
public record RadioCapabilities(
    string Backend,
    string Model,
    string Serial,
    /// <summary>Lowest and highest frequency the tuner can be set to, in Hz.</summary>
    double MinHz,
    double MaxHz,
    /// <summary>The sample rates (span widths) the radio offers, in samples per second, lowest first.</summary>
    double[] SampleRates,
    /// <summary>Whether the radio has automatic gain control. While it is on, manual gain stages do nothing.</summary>
    bool HasAgc,
    GainStage[] Gains,
    RadioOption[] Options,
    /// <summary>Anything worth telling the user about this radio ("HF needs direct sampling"), or null.</summary>
    string? Note = null);

/// <summary>One adjustable gain stage. Values are in the radio's own units.</summary>
public record GainStage(
    string Id,
    string Label,
    double Min,
    double Max,
    double Step,
    /// <summary>"dB" or "state" (a numbered step with no fixed dB).</summary>
    string Unit,
    /// <summary>True when a higher value means <b>less</b> gain (attenuation, "gain reduction").</summary>
    bool Attenuation,
    double Default,
    string? Help = null);

public enum OptionKind { Toggle, Choice }

/// <summary>A switch or a choice on the radio: an antenna port, bias-T, a notch filter.</summary>
public record RadioOption(
    string Id,
    string Label,
    OptionKind Kind,
    /// <summary>Starting value: "on" or "off" for a toggle, one of the choices for a choice.</summary>
    string Default,
    /// <summary>For a Choice: the allowed values, which are also their labels.</summary>
    string[]? Choices = null,
    string? Help = null,
    /// <summary>True if turning it on could harm something plugged in (bias-T puts power on the antenna line).</summary>
    bool Caution = false,
    /// <summary>A choice between physical sockets, which an owner can label and switch off.</summary>
    bool Connector = false);
