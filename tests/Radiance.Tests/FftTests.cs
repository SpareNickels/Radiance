using System.Numerics;
using Radiance.Server.Dsp;

namespace Radiance.Tests;

public class FftTests
{
    // The textbook definition, slow but obviously right: X[k] = sum x[n] e^(-2πikn/N).
    private static Complex[] Dft(Complex[] x)
    {
        int n = x.Length;
        var y = new Complex[n];
        for (int k = 0; k < n; k++)
            for (int t = 0; t < n; t++)
                y[k] += x[t] * Complex.FromPolarCoordinates(1, -2 * Math.PI * k * t / n);
        return y;
    }

    [Theory]
    [InlineData(2)]
    [InlineData(8)]
    [InlineData(64)]
    [InlineData(256)]
    public void MatchesTheDefinition(int n)
    {
        var rnd = new Random(7);
        var x = new Complex[n];
        for (int i = 0; i < n; i++) x[i] = new Complex(rnd.NextDouble() - .5, rnd.NextDouble() - .5);

        var expected = Dft(x);
        new Fft(n).Forward(x);

        for (int i = 0; i < n; i++) Assert.True((expected[i] - x[i]).Magnitude < 1e-9, $"bin {i}");
    }

    [Fact]
    public void ATonePutsAllItsEnergyInOneBin()
    {
        const int n = 2048, bin = 300;
        var x = new Complex[n];
        for (int i = 0; i < n; i++) x[i] = Complex.FromPolarCoordinates(1, 2 * Math.PI * bin * i / n);
        new Fft(n).Forward(x);

        Assert.Equal(n, x[bin].Magnitude, 6);
        for (int i = 0; i < n; i++) if (i != bin) Assert.True(x[i].Magnitude < 1e-6, $"bin {i}");
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(100)]
    public void RejectsSizesThatAreNotAPowerOfTwo(int n) => Assert.Throws<ArgumentException>(() => new Fft(n));
}
