namespace Radiance.Shared;

// ── Client → Server commands ───────────────────────────────────────────────────

// Hardware
public record SetHwCenterCmd(double Hz);
public record SetSampleRateCmd(double Sps);
/// <summary>Set one gain stage (see <see cref="RadioCapabilities.Gains"/>) to a value in that stage's own units.</summary>
public record SetGainStageCmd(string Stage, double Value);
public record SetAgcCmd(bool Enabled);
/// <summary>Set one radio option (antenna, bias-T, notch, ...) by the id the radio lists in its capabilities.</summary>
public record SetOptionCmd(string Id, string Value);

/// <summary>
/// Open a radio. DeviceId is the Id from <see cref="DeviceInfo"/> (empty for the first one found). Frequency and sample rate of 0
/// keep what the server last used.
/// </summary>
public record ConnectCmd(
    string DeviceId,
    double FrequencyHz,
    double SampleRateHz);

// Demodulators
public record CreateDemodCmd(
    string Id,           // client-suggested ID, or empty to let server assign
    double FrequencyHz,
    DemodMode Mode,
    double FilterLowHz,
    double FilterHighHz);

public record UpdateDemodCmd(
    string Id,
    double FrequencyHz,
    DemodMode Mode,
    double FilterLowHz,
    double FilterHighHz);

public record DestroyDemodCmd(string Id);

public record SetSquelchCmd(string DemodId, double Db, bool Enabled);

/// <summary>Begin streaming audio from a specific demodulator.</summary>
public record StreamAudioCmd(string DemodId);

// ── Server → Client messages ───────────────────────────────────────────────────

/// <summary>
/// One horizontal line of the waterfall, covering the full hardware span.
/// DbmBins: FFT-shifted dBm magnitudes; bin 0 = HwCenterHz - SampleRateHz/2,
/// bin N-1 = HwCenterHz + SampleRateHz/2. The client maps bin index to
/// frequency using the HwCenterHz and SampleRateHz from the latest DeviceState.
///
/// Seq: monotonically increasing sequence number assigned by PipelineManager.
/// Use it to detect dropped frames and to align waterfall lines with audio
/// chunks that share the same sequence number.
/// </summary>
public record WaterfallLine(float[] DbmBins, int Seq);

/// <summary>
/// Encoded audio chunk from a specific demodulator.
/// Mono 16-bit little-endian PCM at 48 kHz, 100 ms per chunk (9600 bytes).
/// </summary>
public record DemodAudio(string DemodId, byte[] Pcm);

/// <summary>
/// Signal metrics for a specific demodulator, broadcast ~4 Hz.
/// DemodId identifies which demodulator these metrics belong to.
/// </summary>
public record SignalMetrics(
    string DemodId,
    float SignalDbm,
    float NoiseFloorDbm,
    float SnrDb,
    bool Squelched);

/// <summary>
/// Full device and pipeline state snapshot.
/// Sent on connect and after any change that affects the client's view.
/// </summary>
public record DeviceState(
    bool Connected,
    /// <summary>Which kind of radio ("sdrplay", "simulated", ...).</summary>
    string Backend,
    /// <summary>The radio's model name, for display.</summary>
    string Model,
    string Serial,
    double HwCenterHz,
    double SampleRateHz,
    bool Agc,
    /// <summary>Current value of each gain stage, by stage id.</summary>
    Dictionary<string, double> Gains,
    /// <summary>Current value of each option, by option id ("on"/"off" for toggles, the chosen label for choices).</summary>
    Dictionary<string, string> Options,
    /// <summary>What the connected radio can do. Null when nothing is connected. The UI draws its controls from this.</summary>
    RadioCapabilities? Capabilities,
    DemodDescriptor[] Demods,

    /// <summary>What the owner has said about the connected radio, or null.</summary>
    RadioProfile? Profile = null,

    /// <summary>Something wrong with the signal right now, such as overload, or null.</summary>
    string? Warning = null);

/// <summary>One connected device, as owners see it. Listening holds the ids of the demodulators it is playing.</summary>
public record PresenceEntry(
    string ConnectionId, string Name, string Role, bool Guest, bool CanRetune, bool Local, string Device, DateTimeOffset Since, string[] Listening);

/// <summary>A radio the server can open. Id is "backend:serial" and is what Connect takes.</summary>
public record DeviceInfo(string Id, string Backend, string Name, string Serial, bool InUse, string? Label = null);

/// <summary>
/// What the owner has said about one radio. It works from whatever the radio reports, so nothing here is about a
/// particular make.
/// </summary>
/// <param name="Name">What the owner calls it.</param>
/// <param name="Place">Where it is, in words ("New York"). Everyone who listens can see it.</param>
/// <param name="Grid">Where it is as a 4 or 6 character Maidenhead grid square: deliberately not exact.</param>
public record RadioProfile(string? Name, string? Place, string? Grid, ChoiceProfile[] Choices, RadioStartup? Startup = null);

/// <summary>
/// How the owner wants the radio each time it is started, in place of wherever it was last left. Anything null or missing
/// is left as it was.
/// </summary>
/// <param name="Mode">The mode the tuner offers first: AM, USB, LSB, CW, NFM or WFM.</param>
public record RadioStartup(
    double? FrequencyHz, string? Mode, double? SampleRateHz, bool? Agc,
    Dictionary<string, double>? Gains, Dictionary<string, string>? Options);

/// <summary>One choice of one of the radio's options, such as an antenna connector.</summary>
/// <param name="Hidden">Not offered: nothing is plugged into it.</param>
/// <param name="NoPower">Nothing that could harm what is plugged in (bias-T) may be on while this is chosen.</param>
public record ChoiceProfile(string Option, string Choice, string? Label, bool Hidden, bool NoPower);

/// <summary>Ready to use, not installed (nothing is wrong, the user may not own such a radio), or installed but not working.</summary>
public enum DriverState { Ready, Missing, Problem }

/// <summary>
/// The state of the software one kind of radio needs, and how to set it up. Each backend describes its own, so the screen
/// needs no knowledge of particular radios.
/// </summary>
/// <param name="Message">What is wrong, when the state is Problem.</param>
/// <param name="Setup">The steps to get this kind of radio working, in order.</param>
/// <param name="Link">Where to get the software.</param>
public record DriverStatus(string Backend, string Name, DriverState State, string? Message, string[] Setup, string Link);

/// <summary>
/// Immutable snapshot of one demodulator's configuration.
/// Embedded in DeviceState.Demods — clients always have the full picture
/// without a separate query.
/// </summary>
public record DemodDescriptor(
    /// <summary>Stable server-assigned ID. Use this in all demod commands.</summary>
    string Id,

    /// <summary>Absolute tuned frequency in Hz.</summary>
    double FrequencyHz,

    /// <summary>Demodulation mode.</summary>
    DemodMode Mode,

    /// <summary>
    /// Lower passband edge in Hz relative to FrequencyHz.
    /// Negative for symmetric or lower-sideband modes (e.g. -4000 for AM).
    /// </summary>
    double FilterLowHz,

    /// <summary>Upper passband edge in Hz relative to FrequencyHz.</summary>
    double FilterHighHz,

    /// <summary>Squelch threshold in dBm. Evaluated only when SquelchEnabled is true.</summary>
    double SquelchDb,

    /// <summary>Whether squelch is active for this demodulator.</summary>
    bool SquelchEnabled,

    /// <summary>Who made it: only they and owners may change or remove it. Empty when nobody is recorded.</summary>
    string MadeById = "",

    /// <summary>The maker's name, for display.</summary>
    string MadeBy = "");

// ── Enumerations ───────────────────────────────────────────────────────────────

public enum DemodMode { AM, FM, NFM, WFM, USB, LSB, CW, DSBSC }

/// <summary>A device asking for the controls.</summary>
public record ControlAsk(string Name, string Device, bool You, double ExpiresInSec);

/// <summary>Who is at the controls, as one connection sees it. <paramref name="HolderConnections"/> is filled for owners only.</summary>
public record ControlState(
    bool Held, string HolderName, string HolderDevice, bool HolderLocal, bool You, bool YourAccount,
    double? IdleInSec, double? EndsInSec, ControlAsk? Ask, bool CanTake, bool CanRequest, string[] HolderConnections);
