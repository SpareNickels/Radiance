namespace Radiance.Server.Dsp;

/// <summary>
/// A block of raw IQ samples captured from the hardware, flowing through
/// the hardware → FFT and hardware → demod pipeline stages.
///
/// The full captured span is [HwCenterHz - SampleRateHz/2, HwCenterHz + SampleRateHz/2].
/// All frequencies within that span are present simultaneously — no retuning
/// is required to move a demodulator within it.
///
/// Immutable — nodes produce new blocks, never mutate in place.
/// </summary>
public sealed record IqBlock
{
    /// <summary>
    /// Monotonically increasing sequence number assigned by IqSourceNode.
    /// Shared by all blocks produced from the same hardware callback invocation,
    /// allowing downstream nodes (FFT lines, audio chunks) to be aligned on the client.
    /// </summary>
    public int Seq { get; init; }

    /// <summary>
    /// Wall-clock time this block was captured (UTC).
    /// Used for latency measurement and client-side jitter buffering.
    /// Not guaranteed to be perfectly aligned with sample timestamps —
    /// treat as an approximation to within one callback interval.
    /// </summary>
    public DateTime Timestamp { get; init; }

    /// <summary>
    /// Interleaved float32 IQ samples: [I₀, Q₀, I₁, Q₁, …].
    /// Values are normalized to [-1.0, 1.0] (divided by 32768 from int16).
    /// Length is always even. SampleCount gives the number of IQ pairs.
    /// </summary>
    public float[] Samples { get; init; } = [];

    /// <summary>
    /// The hardware local oscillator frequency in Hz.
    /// This is the physical center of the captured span — the frequency the
    /// SDR tuned to. It only changes when a hardware retune is explicitly
    /// requested; repositioning a demodulator within the span does not affect it.
    /// </summary>
    public double HwCenterHz { get; init; }

    /// <summary>
    /// The hardware capture rate in samples per second (IQ pairs/sec).
    /// Determines the total span width: SpanHz = SampleRateHz.
    /// Typical values: 1e6, 2e6, 6e6, 10e6.
    /// </summary>
    public double SampleRateHz { get; init; }

    /// <summary>
    /// True if the hardware stream was reset at the start of this block
    /// (e.g. immediately after a hardware retune or an API-level discontinuity).
    /// Downstream nodes that accumulate samples across blocks (e.g. FftNode)
    /// must flush their accumulators when this is true to avoid mixing
    /// pre- and post-retune samples into the same FFT frame.
    /// </summary>
    public bool IsReset { get; init; }

    // ── Derived properties ────────────────────────────────────────────────────

    /// <summary>Number of IQ sample pairs in this block.</summary>
    public int SampleCount => Samples.Length / 2;

    /// <summary>Duration of this block in milliseconds at the current sample rate.</summary>
    public double DurationMs => SampleCount / SampleRateHz * 1000.0;

    /// <summary>The lowest frequency present in this block (Hz).</summary>
    public double SpanLowHz => HwCenterHz - SampleRateHz / 2.0;

    /// <summary>The highest frequency present in this block (Hz).</summary>
    public double SpanHighHz => HwCenterHz + SampleRateHz / 2.0;

    /// <summary>
    /// Returns true if the given absolute frequency falls within the captured span.
    /// Used by RadioService to decide whether a new demodulator requires a hardware
    /// retune or can be serviced from the current IQ stream.
    /// </summary>
    public bool ContainsFrequency(double hz) =>
        hz >= SpanLowHz && hz <= SpanHighHz;
}

/// <summary>
/// A block of decoded audio samples produced by a DemodNode, flowing from
/// the demodulator to its subscribers (client audio streams, recorders, etc.).
///
/// This type is entirely independent of the hardware capture layer — it carries
/// no HwCenterHz, no span geometry, and no IQ structure. By the time data
/// reaches this type, mixing, filtering, and demodulation are complete.
///
/// Immutable — produced by DemodNode, consumed by subscribers.
/// </summary>
public sealed record AudioBlock
{
    /// <summary>
    /// Sequence number inherited from the IqBlock that produced this audio.
    /// Allows the client to align audio chunks with the waterfall frame
    /// that was computed from the same hardware callback.
    /// </summary>
    public int Seq { get; init; }

    /// <summary>
    /// The stable ID of the DemodNode that produced this block.
    /// Used by subscribers to route audio to the correct client stream
    /// or recording pipeline when multiple demodulators are active.
    /// </summary>
    public string DemodId { get; init; } = "";

    /// <summary>
    /// Wall-clock time the source IqBlock was captured (UTC).
    /// Propagated from IqBlock.Timestamp for end-to-end latency measurement.
    /// </summary>
    public DateTime Timestamp { get; init; }

    /// <summary>
    /// Real-valued PCM samples normalized to [-1.0, 1.0].
    /// These are mono baseband audio samples ready for encoding or playback.
    /// Not interleaved — length equals the number of audio samples directly.
    /// </summary>
    public float[] Samples { get; init; } = [];

    /// <summary>
    /// Audio sample rate in Hz (e.g. 48000).
    /// This is the output rate after decimation from the hardware capture rate
    /// and is independent of IqBlock.SampleRateHz.
    /// </summary>
    public double SampleRateHz { get; init; }

    /// <summary>
    /// The absolute frequency in Hz that this audio was demodulated from.
    /// Informational — useful for labeling recordings or log output.
    /// Does not affect playback or encoding.
    /// </summary>
    public double SourceFrequencyHz { get; init; }

    // ── Derived properties ────────────────────────────────────────────────────

    /// <summary>Number of audio samples in this block.</summary>
    public int SampleCount => Samples.Length;

    /// <summary>Duration of this block in milliseconds at the audio sample rate.</summary>
    public double DurationMs => SampleCount / SampleRateHz * 1000.0;
}