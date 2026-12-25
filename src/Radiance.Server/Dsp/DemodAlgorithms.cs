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
///     instance and calls it only from the radio's own thread.
/// </summary>
public interface IDemodAlgorithm : IDisposable
{
    /// <summary>
    /// Called by DemodNode when the hardware sample rate changes.
    /// Implementations must recompute any rate-dependent coefficients
    /// (decimation ratio, filter poles, etc.) and reset transient state.
    /// </summary>
    void SetSampleRate(double hz);

    /// <summary>The channel's passband in Hz relative to the dial (for example 300..2700 for upper sideband). Called whenever it changes.</summary>
    void SetPassband(double lowHz, double highHz);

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
            DemodMode.NFM => new FmAlgorithm(sampleRateHz, 5_000),
            DemodMode.FM => new FmAlgorithm(sampleRateHz, 5_000),
            DemodMode.USB or DemodMode.LSB or DemodMode.CW or DemodMode.DSBSC => new SsbAlgorithm(sampleRateHz),
            _ => throw new NotSupportedException($"DemodMode.{mode} is not supported.")
        };
}

// ── Narrow-channel base ───────────────────────────────────────────────────────

/// <summary>
/// Everything the narrow modes share. The wide IQ stream is filtered and decimated (so that nothing outside the channel can
/// fold into it), brought to exactly 48 kHz, and then passed through a band-pass filter set to the channel's passband.
/// Subclasses only decide how to turn that clean complex signal into audio.
/// </summary>
internal abstract class NarrowAlgorithm : IDemodAlgorithm
{
    protected const double AudioRateHz = 48_000;

    double _inputRateHz;
    double _lowHz = -3000, _highHz = 3000;
    DecimatingFront _front = null!;
    Resampler _resampler = null!;
    FirDecimator _channel = null!;

    protected NarrowAlgorithm(double inputRateHz) { _inputRateHz = inputRateHz; Rebuild(); }

    public void SetSampleRate(double hz) { _inputRateHz = hz; Rebuild(); }

    public void SetPassband(double lowHz, double highHz)
    {
        if (highHz <= lowHz) return;
        _lowHz = lowHz; _highHz = highHz;
        BuildChannelFilter();
    }

    public float[] Process(float[] iq)
    {
        var z = _channel.Process(_resampler.Process(_front.Process(iq)));
        return Detect(z);
    }

    /// <summary>Complex baseband already limited to the passband, at 48 kHz. Return audio, one sample per input pair.</summary>
    protected abstract float[] Detect(float[] iq48k);

    protected virtual void Reset() { }

    public void Dispose() { }

    void Rebuild()
    {
        _front = new DecimatingFront(_inputRateHz, 22_000, AudioRateHz);
        _resampler = new Resampler(_front.OutRate, AudioRateHz);
        BuildChannelFilter();
        Reset();
    }

    void BuildChannelFilter()
    {
        double half = (_highHz - _lowHz) / 2, center = (_highHz + _lowHz) / 2;
        half = Math.Clamp(half, 50, 22_000 - Math.Abs(center));
        double trans = Math.Clamp(half * 0.25, 150, 1_500);
        var lp = Fir.Lowpass(half, Math.Min(half + trans, 23_500 - Math.Abs(center)), AudioRateHz);
        if (Math.Abs(center) < 1) { _channel = new FirDecimator(lp, null, 1); return; }
        var im = new float[lp.Length];
        var re = new float[lp.Length];
        int m = lp.Length / 2;
        for (int i = 0; i < lp.Length; i++)
        {
            double ph = 2 * Math.PI * center / AudioRateHz * (i - m);
            re[i] = (float)(lp[i] * Math.Cos(ph));
            im[i] = (float)(-lp[i] * Math.Sin(ph));   // the filter multiplies samples in forward order (a correlation), so the sign is flipped to pass this band rather than its mirror
        }
        _channel = new FirDecimator(re, im, 1);
    }
}

// ── SSB, CW, suppressed-carrier AM ────────────────────────────────────────────

/// <summary>
/// Sideband and CW. The passband filter has already picked the wanted sideband out of the complex signal, so the real
/// part is the audio (a signal 1 kHz above the dial is a 1 kHz tone in USB, and 1 kHz below it is one in LSB).
/// A level control brings the result up to a listenable volume.
/// </summary>
internal sealed class SsbAlgorithm : NarrowAlgorithm
{
    AudioAgc _agc = new(AudioRateHz);

    public SsbAlgorithm(double inputRateHz) : base(inputRateHz) { }

    protected override void Reset() => _agc = new AudioAgc(AudioRateHz);

    protected override float[] Detect(float[] z)
    {
        var o = new float[z.Length / 2];
        for (int n = 0; n < o.Length; n++) o[n] = _agc.Apply(z[n * 2]);
        return o;
    }
}

// ── AM ────────────────────────────────────────────────────────────────────────

/// <summary>
/// Envelope detector. The carrier's level (averaged over about a third of a second) is the reference, so the audio is the
/// envelope relative to it: weak and strong stations come out at the same volume, and fading is followed.
/// </summary>
internal sealed class AmAlgorithm : NarrowAlgorithm
{
    readonly float _alpha = (float)(1 - Math.Exp(-1 / (0.35 * AudioRateHz)));
    float _carrier;

    public AmAlgorithm(double inputRateHz) : base(inputRateHz) { }

    protected override void Reset() => _carrier = 0;

    protected override float[] Detect(float[] z)
    {
        var o = new float[z.Length / 2];
        for (int n = 0; n < o.Length; n++)
        {
            float env = MathF.Sqrt(z[n * 2] * z[n * 2] + z[n * 2 + 1] * z[n * 2 + 1]);
            _carrier = _carrier == 0 ? env : _carrier + (env - _carrier) * _alpha;
            o[n] = Math.Clamp((env / (_carrier + 1e-12f) - 1f) * 0.8f, -1f, 1f);
        }
        return o;
    }
}

// ── NFM / FM ──────────────────────────────────────────────────────────────────

/// <summary>Narrowband FM: the phase change from one sample to the next, scaled so that <c>deviationHz</c> is full volume.</summary>
internal sealed class FmAlgorithm : NarrowAlgorithm
{
    readonly float _scale;
    float _prevI, _prevQ;

    public FmAlgorithm(double inputRateHz, double deviationHz) : base(inputRateHz)
        => _scale = (float)(AudioRateHz / (2 * Math.PI * deviationHz));

    protected override void Reset() { _prevI = 0; _prevQ = 0; }

    protected override float[] Detect(float[] z)
    {
        var o = new float[z.Length / 2];
        for (int n = 0; n < o.Length; n++)
        {
            float i = z[n * 2], q = z[n * 2 + 1];
            float re = i * _prevI + q * _prevQ, im = q * _prevI - i * _prevQ;
            _prevI = i; _prevQ = q;
            o[n] = Math.Clamp(MathF.Atan2(im, re) * _scale, -1f, 1f);
        }
        return o;
    }
}

// ── WFM ───────────────────────────────────────────────────────────────────────

/// <summary>
/// Broadcast FM (75 kHz deviation, mono). IQ is cut down to about 250 kHz keeping ±110 kHz, demodulated, de-emphasised
/// (75 µs), low-passed at 15 kHz and brought to 48 kHz.
/// </summary>
internal sealed class WfmAlgorithm : IDemodAlgorithm
{
    const double AudioRateHz = 48_000, DeviationHz = 75_000, DeemphTauSec = 75e-6;

    double _inputRateHz;
    DecimatingFront _front = null!;
    FirDecimator _audioLp = null!;
    Resampler _resampler = null!;
    float _scale, _deemphA, _deemph, _prevI, _prevQ;

    public WfmAlgorithm(double inputRateHz) { _inputRateHz = inputRateHz; Rebuild(); }

    public void SetSampleRate(double hz) { _inputRateHz = hz; Rebuild(); }

    /// <summary>Broadcast FM has one fixed channel width, so the passband is ignored.</summary>
    public void SetPassband(double lowHz, double highHz) { }

    public float[] Process(float[] iq)
    {
        var z = _front.Process(iq);
        int n = z.Length / 2;
        var a = new float[n * 2];                       // audio in the I slot, Q left at zero
        for (int k = 0; k < n; k++)
        {
            float i = z[k * 2], q = z[k * 2 + 1];
            float re = i * _prevI + q * _prevQ, im = q * _prevI - i * _prevQ;
            _prevI = i; _prevQ = q;
            float d = MathF.Atan2(im, re) * _scale;
            _deemph = d + _deemphA * (_deemph - d);
            a[k * 2] = _deemph;
        }
        var lp = _resampler.Process(_audioLp.Process(a));
        var o = new float[lp.Length / 2];
        for (int k = 0; k < o.Length; k++) o[k] = Math.Clamp(lp[k * 2], -1f, 1f);
        return o;
    }

    public void Dispose() { }

    void Rebuild()
    {
        _front = new DecimatingFront(_inputRateHz, 110_000, 250_000);
        double rate = _front.OutRate;
        _scale = (float)(rate / (2 * Math.PI * DeviationHz));
        _deemphA = (float)Math.Exp(-1.0 / (DeemphTauSec * rate));
        int f = Math.Max(1, (int)Math.Floor(rate / AudioRateHz));
        double lpRate = rate / f;
        _audioLp = new FirDecimator(Fir.Lowpass(15_000, Math.Max(lpRate - 15_000, 20_000), rate), null, f);
        _resampler = new Resampler(lpRate, AudioRateHz);
        _prevI = _prevQ = _deemph = 0;
    }
}
