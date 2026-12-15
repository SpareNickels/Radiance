namespace Radiance.Server.Dsp;

// Building blocks for turning a wide IQ stream into one channel's audio: filters that discard what is not
// wanted *before* throwing samples away, a resampler that lands on exactly 48 kHz, and an audio level control.

/// <summary>FIR filter design (Kaiser window) and helpers.</summary>
internal static class Fir
{
    /// <summary>Linear-phase low-pass: passes up to <paramref name="passHz"/>, is down by about <paramref name="attDb"/> from <paramref name="stopHz"/>. DC gain is 1.</summary>
    public static float[] Lowpass(double passHz, double stopHz, double rateHz, double attDb = 55)
    {
        double trans = Math.Max(stopHz - passHz, rateHz * 1e-4);
        double fc = (passHz + stopHz) / 2 / rateHz;                       // cycles per sample
        int n = (int)Math.Ceiling((attDb - 7.95) / (2.285 * 2 * Math.PI * trans / rateHz)) + 1;
        n = Math.Clamp(n | 1, 5, 4001);                                   // odd, so the delay is a whole number of samples
        double beta = attDb > 50 ? 0.1102 * (attDb - 8.7) : attDb >= 21 ? 0.5842 * Math.Pow(attDb - 21, 0.4) + 0.07886 * (attDb - 21) : 0;
        var h = new float[n];
        int m = n / 2;
        double sum = 0, i0b = I0(beta);
        for (int i = 0; i < n; i++)
        {
            double k = i - m;
            double sinc = k == 0 ? 2 * fc : Math.Sin(2 * Math.PI * fc * k) / (Math.PI * k);
            double r = k / (m == 0 ? 1 : m);
            double w = I0(beta * Math.Sqrt(Math.Max(0, 1 - r * r))) / i0b;
            h[i] = (float)(sinc * w);
            sum += h[i];
        }
        for (int i = 0; i < n; i++) h[i] = (float)(h[i] / sum);
        return h;
    }

    static double I0(double x)
    {
        double sum = 1, term = 1;
        for (int k = 1; k < 40; k++) { term *= (x / (2 * k)) * (x / (2 * k)); sum += term; if (term < 1e-12 * sum) break; }
        return sum;
    }
}

/// <summary>A streaming FIR filter over interleaved IQ that keeps every <c>factor</c>-th output. Real taps, or complex taps for a band-pass.</summary>
internal sealed class FirDecimator
{
    readonly float[] _re;
    readonly float[]? _im;
    readonly int _factor;
    float[] _carry = [];         // interleaved samples not yet consumed
    float[] _work = new float[0];
    int _pos;                    // start (in complex samples) of the next output's window, within carry+input

    public FirDecimator(float[] realTaps, float[]? imagTaps, int factor)
    {
        _re = realTaps; _im = imagTaps; _factor = Math.Max(1, factor);
    }

    public float[] Process(float[] iq)
    {
        int n = iq.Length / 2;
        int keep = _carry.Length / 2;
        int total = keep + n;
        if (_work.Length < total * 2) _work = new float[total * 2];
        Array.Copy(_carry, 0, _work, 0, keep * 2);
        Array.Copy(iq, 0, _work, keep * 2, n * 2);

        int taps = _re.Length;
        int outCount = total >= taps + _pos ? (total - taps - _pos) / _factor + 1 : 0;
        var o = new float[outCount * 2];
        var w = _work;
        int pos = _pos;
        for (int k = 0; k < outCount; k++, pos += _factor)
        {
            float accRe = 0, accIm = 0;
            int b = pos * 2;
            if (_im is null)
            {
                for (int j = 0; j < taps; j++) { float t = _re[j]; accRe += t * w[b]; accIm += t * w[b + 1]; b += 2; }
            }
            else
            {
                for (int j = 0; j < taps; j++)
                {
                    float tr = _re[j], ti = _im[j], xr = w[b], xi = w[b + 1];
                    accRe += tr * xr - ti * xi; accIm += tr * xi + ti * xr; b += 2;
                }
            }
            o[k * 2] = accRe; o[k * 2 + 1] = accIm;
        }

        int left = Math.Max(0, total - pos);                 // samples from pos on are still needed
        if (pos > total) { _pos = pos - total; left = 0; } else _pos = 0;
        _carry = new float[left * 2];
        Array.Copy(_work, (total - left) * 2, _carry, 0, left * 2);
        return o;
    }
}

/// <summary>Linear-interpolating resampler for interleaved IQ. Only for signals already band-limited well inside the lower rate.</summary>
internal sealed class Resampler
{
    readonly double _ratio;     // input samples per output sample
    double _pos;
    float _prevRe, _prevIm;

    public Resampler(double inRate, double outRate) { _ratio = inRate / outRate; }

    public float[] Process(float[] iq)
    {
        int n = iq.Length / 2;
        if (n == 0) return [];
        var o = new float[(int)(n / _ratio) * 2 + 4];
        int c = 0;
        while (true)
        {
            int i = (int)Math.Floor(_pos);
            if (i + 1 > n - 1) break;
            float f = (float)(_pos - i);
            float ar = i < 0 ? _prevRe : iq[i * 2], ai = i < 0 ? _prevIm : iq[i * 2 + 1];
            float br = iq[(i + 1) * 2], bi = iq[(i + 1) * 2 + 1];
            if (c + 2 > o.Length) Array.Resize(ref o, o.Length * 2);
            o[c++] = ar + (br - ar) * f; o[c++] = ai + (bi - ai) * f;
            _pos += _ratio;
        }
        _pos -= n;
        _prevRe = iq[(n - 1) * 2]; _prevIm = iq[(n - 1) * 2 + 1];
        return c == o.Length ? o : o[..c];
    }
}

/// <summary>Cuts a wide IQ stream down in several cheap steps to a rate of at least <c>minOutRate</c>, keeping everything within ±<c>passHz</c> and rejecting what would fold back into it.</summary>
internal sealed class DecimatingFront
{
    readonly List<FirDecimator> _stages = [];
    public double OutRate { get; }

    public DecimatingFront(double inRate, double passHz, double minOutRate)
    {
        int remaining = Math.Max(1, (int)Math.Floor(inRate / minOutRate));
        double rate = inRate;
        while (remaining > 1)
        {
            int f = Math.Min(remaining, 8);
            double outRate = rate / f;
            double pass = Math.Min(passHz, outRate * 0.4);
            double stop = Math.Max(outRate - passHz, pass + outRate * 0.05);
            _stages.Add(new FirDecimator(Fir.Lowpass(pass, stop, rate), null, f));
            rate = outRate; remaining /= f;
        }
        OutRate = rate;
    }

    public float[] Process(float[] iq)
    {
        foreach (var s in _stages) iq = s.Process(iq);
        return iq;
    }
}

/// <summary>Brings audio to a steady level: quick to turn down on loud signals, slow to turn back up.</summary>
internal sealed class AudioAgc
{
    readonly float _atk, _dec, _target;
    float _level;

    public AudioAgc(double rateHz, double attackSec = 0.003, double decaySec = 0.4, float target = 0.2f)
    {
        _atk = (float)(1 - Math.Exp(-1 / (attackSec * rateHz)));
        _dec = (float)(1 - Math.Exp(-1 / (decaySec * rateHz)));
        _target = target;
    }

    public float Apply(float x)
    {
        float a = MathF.Abs(x);
        _level += (a - _level) * (a > _level ? _atk : _dec);
        float y = x * _target / (_level + 1e-12f);
        return Math.Clamp(y, -1f, 1f);
    }
}
