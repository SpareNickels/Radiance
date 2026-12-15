using Radiance.Server.Dsp;
using Radiance.Shared;

namespace Radiance.Tests;

public class DemodTests
{
    const double Fs = 2_048_000;

    /// <summary>One second of IQ: a station at <paramref name="offsetHz"/> from the center, made by <paramref name="make"/>(t) → complex, scaled small like a real antenna signal, over noise.</summary>
    static float[] Signal(double seconds, Func<double, (double re, double im)> make, double scale = 1e-3)
    {
        int n = (int)(Fs * seconds);
        var rng = new Random(1);
        var iq = new float[n * 2];
        for (int k = 0; k < n; k++)
        {
            var (re, im) = make(k / Fs);
            iq[k * 2] = (float)(re * scale + (rng.NextDouble() - 0.5) * scale * 0.02);
            iq[k * 2 + 1] = (float)(im * scale + (rng.NextDouble() - 0.5) * scale * 0.02);
        }
        return iq;
    }

    /// <summary>Runs the signal through the algorithm in realistic blocks, after mixing the station to the center.</summary>
    static float[] Run(IDemodAlgorithm a, float[] iq, double offsetHz)
    {
        var o = new List<float>();
        int block = 16_384 * 2;
        double ph = 0, step = -2 * Math.PI * offsetHz / Fs;
        for (int i = 0; i < iq.Length; i += block)
        {
            int len = Math.Min(block, iq.Length - i);
            var b = new float[len];
            for (int k = 0; k < len / 2; k++, ph += step)
            {
                double c = Math.Cos(ph), s = Math.Sin(ph);
                float x = iq[i + k * 2], y = iq[i + k * 2 + 1];
                b[k * 2] = (float)(x * c - y * s); b[k * 2 + 1] = (float)(x * s + y * c);
            }
            o.AddRange(a.Process(b));
        }
        return [.. o.Skip(24_000)];                // skip the first half second while filters and levels settle
    }

    static double ToneLevel(float[] a, double hz)
    {
        double re = 0, im = 0;
        for (int n = 0; n < a.Length; n++) { double p = 2 * Math.PI * hz * n / 48_000; re += a[n] * Math.Cos(p); im += a[n] * Math.Sin(p); }
        return 2 * Math.Sqrt(re * re + im * im) / a.Length;
    }

    static double Rms(float[] a) => Math.Sqrt(a.Sum(x => (double)x * x) / a.Length);

    [Fact]
    public void AM_gives_audible_audio_from_a_weak_station_off_center()
    {
        const double off = 150_000;
        var iq = Signal(2, t => { double env = 1 + 0.6 * Math.Cos(2 * Math.PI * 1000 * t); var p = 2 * Math.PI * off * t; return (env * Math.Cos(p), env * Math.Sin(p)); });
        var a = DemodAlgorithm.Create(DemodMode.AM, Fs); a.SetPassband(-4900, 4900);
        var o = Run(a, iq, off);
        Assert.True(ToneLevel(o, 1000) > 0.2, $"1 kHz tone was {ToneLevel(o, 1000):F3}");
        Assert.True(Rms(o) < 0.9);
    }

    [Theory]
    [InlineData(DemodMode.USB, 300, 2700, 1000, 1000)]
    [InlineData(DemodMode.LSB, -2700, -300, -1000, 1000)]
    [InlineData(DemodMode.CW, 300, 700, 500, 500)]
    public void Sideband_modes_turn_a_tone_in_the_passband_into_the_same_pitch(DemodMode mode, double lo, double hi, double toneOffsetHz, double expectHz)
    {
        const double dial = -300_000;
        var iq = Signal(2, t => { var p = 2 * Math.PI * (dial + toneOffsetHz) * t; return (Math.Cos(p), Math.Sin(p)); });
        var a = DemodAlgorithm.Create(mode, Fs); a.SetPassband(lo, hi);
        var o = Run(a, iq, dial);
        Assert.True(ToneLevel(o, expectHz) > 0.1, $"{mode}: tone at {expectHz} Hz was {ToneLevel(o, expectHz):F3}");
    }

    [Fact]
    public void Upper_sideband_rejects_a_signal_below_the_dial()
    {
        var iq = Signal(2, t => { var p = 2 * Math.PI * -1000 * t; return (Math.Cos(p), Math.Sin(p)); });
        var a = DemodAlgorithm.Create(DemodMode.USB, Fs); a.SetPassband(300, 2700);
        var o = Run(a, iq, 0);
        Assert.True(ToneLevel(o, 1000) < 0.05, $"leaked {ToneLevel(o, 1000):F3}");
    }

    [Fact]
    public void NFM_recovers_a_tone()
    {
        const double off = 80_000;
        var iq = Signal(2, t => { var p = 2 * Math.PI * off * t + (3000 / 1000.0) * Math.Sin(2 * Math.PI * 1000 * t); return (Math.Cos(p), Math.Sin(p)); });
        var a = DemodAlgorithm.Create(DemodMode.NFM, Fs); a.SetPassband(-6000, 6000);
        var o = Run(a, iq, off);
        Assert.True(ToneLevel(o, 1000) > 0.3, $"tone was {ToneLevel(o, 1000):F3}");
    }

    [Fact]
    public void WFM_recovers_a_tone()
    {
        const double off = 200_000;
        var iq = Signal(2, t => { var p = 2 * Math.PI * off * t + (50000 / 1000.0) * Math.Sin(2 * Math.PI * 1000 * t); return (Math.Cos(p), Math.Sin(p)); });
        var a = DemodAlgorithm.Create(DemodMode.WFM, Fs);
        var o = Run(a, iq, off);
        Assert.True(ToneLevel(o, 1000) > 0.3, $"tone was {ToneLevel(o, 1000):F3}");
    }
}
