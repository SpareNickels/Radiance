namespace Radiance.Shared;

// ── Client → Server commands ───────────────────────────────────────────────────

// Hardware
public record SetHwCenterCmd(double Hz);
public record SetSampleRateCmd(double Sps);
public record SetGainCmd(double Db, bool Agc);
public record SetAntennaCmd(AntennaPort Port);

public record ConnectCmd(
    string Serial,
    double FrequencyHz,
    double SampleRateHz,
    int LnaState,
    bool Agc,
    int Antenna);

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
    string DriverKey,
    string HardwareKey,
    string Serial,
    double HwCenterHz,
    double SampleRateHz,
    double GainDb,
    bool AgcEnabled,
    string Antenna,
    string[] AvailableAntennas,
    DemodDescriptor[] Demods);

/// <summary>Lightweight device descriptor returned by ListDevices.</summary>
public record DeviceInfo(string Serial, string HwVer, bool InUse);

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
    bool SquelchEnabled);

// ── Enumerations ───────────────────────────────────────────────────────────────

public enum DemodMode { AM, FM, NFM, WFM, USB, LSB, CW, DSBSC }
public enum AntennaPort { Antenna_A, Antenna_B, Hi_Z }