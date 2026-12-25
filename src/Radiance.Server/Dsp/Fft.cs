using System.Numerics;

namespace Radiance.Server.Dsp;

/// <summary>
/// In-place forward FFT for power-of-two sizes (iterative radix-2, decimation in time), unscaled: the same
/// convention as Math.NET's <c>Fourier.Forward(..., FourierOptions.NoScaling)</c>, so X[k] = sum x[n]·e^(-2πikn/N).
/// The twiddle factors and bit-reversal table are computed once per size. An instance is not thread-safe
/// (each FftNode owns its own); the work buffers are the caller's array.
/// </summary>
public sealed class Fft
{
    private readonly int _n;
    private readonly int[] _rev;
    private readonly Complex[] _tw;   // e^(-2πik/N) for k in [0, N/2)

    public int Size => _n;

    public Fft(int size)
    {
        if (size < 2 || (size & (size - 1)) != 0) throw new ArgumentException("FFT size must be a power of two.", nameof(size));
        _n = size;
        int bits = BitOperations.Log2((uint)size);
        _rev = new int[size];
        for (int i = 0; i < size; i++)
            _rev[i] = (int)ReverseBits((uint)i, bits);
        _tw = new Complex[size / 2];
        for (int k = 0; k < size / 2; k++)
        {
            double a = -2.0 * Math.PI * k / size;
            _tw[k] = new Complex(Math.Cos(a), Math.Sin(a));
        }
    }

    private static uint ReverseBits(uint v, int bits)
    {
        uint r = 0;
        for (int i = 0; i < bits; i++) { r = (r << 1) | (v & 1); v >>= 1; }
        return r;
    }

    public void Forward(Complex[] x)
    {
        if (x.Length != _n) throw new ArgumentException("Buffer length must equal the FFT size.", nameof(x));

        for (int i = 0; i < _n; i++)
        {
            int j = _rev[i];
            if (j > i) (x[i], x[j]) = (x[j], x[i]);
        }

        for (int len = 2; len <= _n; len <<= 1)
        {
            int half = len >> 1, step = _n / len;
            for (int start = 0; start < _n; start += len)
            {
                for (int k = 0, t = 0; k < half; k++, t += step)
                {
                    Complex w = _tw[t];
                    Complex a = x[start + k];
                    Complex b = x[start + k + half];
                    double br = b.Real * w.Real - b.Imaginary * w.Imaginary;
                    double bi = b.Real * w.Imaginary + b.Imaginary * w.Real;
                    x[start + k] = new Complex(a.Real + br, a.Imaginary + bi);
                    x[start + k + half] = new Complex(a.Real - br, a.Imaginary - bi);
                }
            }
        }
    }
}
