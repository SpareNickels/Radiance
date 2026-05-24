using Radiance.Shared;

namespace Radiance.Server.Dsp;

// ── Algorithm interface ───────────────────────────────────────────────────────

/// <summary>
/// A stateful demodulation algorithm operating on baseband IQ.
///
/// Contract:
///   - Input is interleaved float32 IQ [I₀,Q₀,I₁,Q₁,...] already mixed down
///     to DC by DemodNode. The algorithm has no knowledge of absolute frequency.
///   - Output is mono float32 PCM normalized to [-1.0, 1.0] at the algorithm's
///     output sample rate (typically 48 kHz after decimation).
///   - Process() may return an empty array if insufficient samples have
///     accumulated to produce output yet (e.g. mid-chunk accumulation).
///   - Implementations are stateful and not thread-safe. DemodNode owns one
///     instance and calls it only from the SDRplay callback thread.
/// </summary>
public interface IDemodAlgorithm : IDisposable
{
    /// <summary>
    /// Called by DemodNode when the hardware sample rate changes.
    /// Implementations must recompute any rate-dependent coefficients
    /// (decimation ratio, filter poles, etc.) and reset transient state.
    /// </summary>
    void SetSampleRate(double hz);

    /// <summary>
    /// Demodulate one block of baseband IQ samples.
    /// Returns mono float32 audio, or Array.Empty&lt;float&gt;() if not yet ready.
    /// </summary>
    float[] Process(float[] basebandIq);
}

// ── Factory ───────────────────────────────────────────────────────────────────

public static class DemodAlgorithm
{
    /// <summary>Creates the appropriate algorithm for the given mode.</summary>
    public static IDemodAlgorithm Create(DemodMode mode, double sampleRateHz) =>
        mode switch
        {
            DemodMode.WFM => new WfmAlgorithm(sampleRateHz),
            DemodMode.AM => new AmAlgorithm(sampleRateHz),
            DemodMode.NFM => new NfmAlgorithm(sampleRateHz),
            // TODO: USB, LSB, CW, DSBSC
            _ => throw new NotSupportedException($"DemodMode.{mode} is not yet implemented.")
        };
}

// ── WFM ───────────────────────────────────────────────────────────────────────

/// <summary>
/// Wideband FM demodulator.
///
/// Signal path:
///   Baseband IQ
///     → complex differential FM discriminator
///     → 75 µs de-emphasis IIR  (North America / Japan standard)
///     → integer decimation to 48 kHz
///
/// FM discriminator: instantaneous phase = atan2(Im(s[n]·conj(s[n-1])), Re(...))
///   The product s[n]·conj(s[n-1]) gives a complex number whose angle is the
///   per-sample phase difference, i.e. the instantaneous frequency deviation.
///   Normalizing by π maps the full FM deviation to [-1, 1].
///
/// De-emphasis: first-order IIR lowpass with τ = 75 µs.
///   H(z) = (1−a) / (1 − a·z⁻¹),  a = exp(−1 / (τ · fs))
///
/// Decimation: integer drop. The FM discriminator bandwidth and de-emphasis
///   roll-off provide sufficient attenuation for the audio band. A proper FIR
///   anti-alias filter before decimation would improve adjacent-channel rejection.
/// </summary>
internal sealed class WfmAlgorithm : IDemodAlgorithm
{
    private const double OutputRateHz = 48_000;
    private const double DeemphTauSec = 75e-6;

    private double _inputRateHz;
    private int _decimStep;
    private int _decimCounter;

    // FM discriminator state
    private float _prevI, _prevQ;

    // De-emphasis IIR state
    private float _deemphA;
    private float _deemphState;

    public WfmAlgorithm(double inputRateHz)
    {
        _inputRateHz = inputRateHz;
        Reconfigure();
    }

    public void SetSampleRate(double hz)
    {
        _inputRateHz = hz;
        _decimCounter = 0;
        _prevI = 0f;
        _prevQ = 0f;
        _deemphState = 0f;
        Reconfigure();
    }

    public float[] Process(float[] iq)
    {
        int pairs = iq.Length / 2;
        // Pre-allocate worst case; trim to actual count before returning
        var out_ = new float[pairs / _decimStep + 1];
        int count = 0;

        for (int n = 0; n < pairs; n++)
        {
            float i = iq[n * 2];
            float q = iq[n * 2 + 1];

            // FM discriminator: angle of s[n] · conj(s[n-1])
            float real = i * _prevI + q * _prevQ;
            float imag = q * _prevI - i * _prevQ;
            _prevI = i;
            _prevQ = q;

            float demod = MathF.Atan2(imag, real) * (1f / MathF.PI);

            // De-emphasis IIR
            _deemphState = demod + _deemphA * (_deemphState - demod);

            // Decimation
            if (++_decimCounter < _decimStep) continue;
            _decimCounter = 0;

            out_[count++] = _deemphState;
        }

        return count == out_.Length ? out_ : out_[..count];
    }

    public void Dispose() { }

    private void Reconfigure()
    {
        _decimStep = Math.Max(1, (int)Math.Round(_inputRateHz / OutputRateHz));
        _deemphA = (float)Math.Exp(-1.0 / (DeemphTauSec * _inputRateHz));
    }
}

// ── AM ────────────────────────────────────────────────────────────────────────

/// <summary>
/// Amplitude modulation demodulator (envelope detector).
///
/// Signal path:
///   Baseband IQ → envelope (magnitude) → DC block → decimation to 48 kHz
///
/// Envelope: |s[n]| = sqrt(I² + Q²)
///   For IQ already at baseband this gives the AM envelope directly.
///
/// DC block: first-order highpass removes the carrier residual.
///   H(z) = (1 − z⁻¹) / (1 − α·z⁻¹),  α = 0.9999 (very low cutoff)
///
/// Decimation: integer drop, same approach as WFM.
/// </summary>
internal sealed class AmAlgorithm : IDemodAlgorithm
{
    private const double OutputRateHz = 48_000;
    private const float DcBlockAlpha = 0.9999f;

    private double _inputRateHz;
    private int _decimStep;
    private int _decimCounter;

    // DC blocking filter state
    private float _dcBlockX;  // x[n-1]
    private float _dcBlockY;  // y[n-1]

    public AmAlgorithm(double inputRateHz)
    {
        _inputRateHz = inputRateHz;
        Reconfigure();
    }

    public void SetSampleRate(double hz)
    {
        _inputRateHz = hz;
        _decimCounter = 0;
        _dcBlockX = 0f;
        _dcBlockY = 0f;
        Reconfigure();
    }

    public float[] Process(float[] iq)
    {
        int pairs = iq.Length / 2;
        var out_ = new float[pairs / _decimStep + 1];
        int count = 0;

        for (int n = 0; n < pairs; n++)
        {
            float i = iq[n * 2];
            float q = iq[n * 2 + 1];

            // Envelope detection
            float env = MathF.Sqrt(i * i + q * q);

            // DC block: y[n] = x[n] - x[n-1] + α·y[n-1]
            float y = env - _dcBlockX + DcBlockAlpha * _dcBlockY;
            _dcBlockX = env;
            _dcBlockY = y;

            // Decimation
            if (++_decimCounter < _decimStep) continue;
            _decimCounter = 0;

            out_[count++] = Math.Clamp(y, -1f, 1f);
        }

        return count == out_.Length ? out_ : out_[..count];
    }

    public void Dispose() { }

    private void Reconfigure() =>
        _decimStep = Math.Max(1, (int)Math.Round(_inputRateHz / OutputRateHz));
}

// ── NFM ───────────────────────────────────────────────────────────────────────

/// <summary>
/// Narrowband FM demodulator.
///
/// Identical discriminator to WFM but without de-emphasis (flat audio response)
/// and with a tighter decimation target matching the NFM audio bandwidth (~8 kHz).
/// The filter passband set by the client on the DemodNode is what actually limits
/// the audio bandwidth; this node just demodulates and decimates.
///
/// Typical use: voice communications, amateur radio, aircraft comms (AM is more
/// common there, but NFM is used on some bands).
/// </summary>
internal sealed class NfmAlgorithm : IDemodAlgorithm
{
    private const double OutputRateHz = 48_000;

    private double _inputRateHz;
    private int _decimStep;
    private int _decimCounter;

    private float _prevI, _prevQ;

    public NfmAlgorithm(double inputRateHz)
    {
        _inputRateHz = inputRateHz;
        Reconfigure();
    }

    public void SetSampleRate(double hz)
    {
        _inputRateHz = hz;
        _decimCounter = 0;
        _prevI = 0f;
        _prevQ = 0f;
        Reconfigure();
    }

    public float[] Process(float[] iq)
    {
        int pairs = iq.Length / 2;
        var out_ = new float[pairs / _decimStep + 1];
        int count = 0;

        for (int n = 0; n < pairs; n++)
        {
            float i = iq[n * 2];
            float q = iq[n * 2 + 1];

            // FM discriminator — identical to WFM, no de-emphasis
            float real = i * _prevI + q * _prevQ;
            float imag = q * _prevI - i * _prevQ;
            _prevI = i;
            _prevQ = q;

            float demod = MathF.Atan2(imag, real) * (1f / MathF.PI);

            if (++_decimCounter < _decimStep) continue;
            _decimCounter = 0;

            out_[count++] = demod;
        }

        return count == out_.Length ? out_ : out_[..count];
    }

    public void Dispose() { }

    private void Reconfigure() =>
        _decimStep = Math.Max(1, (int)Math.Round(_inputRateHz / OutputRateHz));
}