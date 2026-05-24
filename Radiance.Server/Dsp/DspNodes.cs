using MathNet.Numerics.IntegralTransforms;
using Radiance.Server.Native;
using Radiance.Shared;
using System.Diagnostics;
using System.Numerics;
using System.Runtime.InteropServices;

namespace Radiance.Server.Dsp;

// ── Performance metrics ───────────────────────────────────────────────────────

/// <summary>
/// Immutable performance snapshot for a single DSP node, emitted periodically.
/// Window metrics (Avg, Max) reset each interval; Peak and Dropped never reset.
/// </summary>
public record NodeMetrics(
    string NodeId,
    double CallsPerSecond,
    double SamplesPerSecond,
    double AvgProcessMs,
    double MaxProcessMs,        // window max — resets each interval
    double PeakProcessMs,       // lifetime max — never resets
    long TotalDroppedBlocks,  // lifetime count — never resets
    DateTime CapturedAt);

public interface IMetricsProvider
{
    NodeMetrics? Metrics { get; }
}

// ── Node interface and base ───────────────────────────────────────────────────

/// <summary>
/// Contract for nodes that consume IqBlocks.
/// Does not include an Output event — typed outputs are declared on concrete
/// classes because they carry different types; chaining is owned by PipelineManager.
/// </summary>
public interface IDspNode : IDisposable, IMetricsProvider
{
    string Id { get; }

    /// <summary>Process one IQ block. Called on the SDRplay callback thread.</summary>
    void Process(IqBlock block);

    /// <summary>When false the node skips ProcessCore entirely.</summary>
    bool IsEnabled { get; set; }
}

/// <summary>
/// Base class providing the common processing loop for nodes that consume IqBlocks:
/// enabled check, exception isolation, and automatic per-node performance metrics.
/// Concrete nodes override ProcessCore and fire their own typed output events directly.
/// </summary>
public abstract class DspNodeBase : IDspNode
{
    public string Id { get; }
    public bool IsEnabled { get; set; } = true;
    public NodeMetrics? Metrics { get; private set; }

    private readonly Stopwatch _metricsClock = Stopwatch.StartNew();
    private readonly Stopwatch _processClock = new();

    private long _callCount;
    private long _sampleCount;
    private double _totalProcessMs;
    private double _maxProcessMs;
    private double _peakProcessMs;  // never reset
    private long _totalDropped;   // never reset

    private const double MetricsIntervalMs = 2_000;

    protected DspNodeBase(string id) => Id = id;

    public void Process(IqBlock block)
    {
        if (!IsEnabled) return;

        _processClock.Restart();
        try
        {
            ProcessCore(block);
            _callCount++;
            _sampleCount += block.SampleCount;
        }
        catch (Exception ex)
        {
            _totalDropped++;
            Console.Error.WriteLine($"[{Id}] Error: {ex.Message}");
        }
        finally
        {
            var ms = _processClock.Elapsed.TotalMilliseconds;
            _totalProcessMs += ms;
            if (ms > _maxProcessMs) _maxProcessMs = ms;
            if (ms > _peakProcessMs) _peakProcessMs = ms;
        }

        if (_metricsClock.ElapsedMilliseconds >= MetricsIntervalMs)
            FlushMetrics();
    }

    private void FlushMetrics()
    {
        var elapsed = _metricsClock.Elapsed.TotalSeconds;
        if (elapsed <= 0) return;

        Metrics = new NodeMetrics(
            NodeId: Id,
            CallsPerSecond: _callCount / elapsed,
            SamplesPerSecond: _sampleCount / elapsed,
            AvgProcessMs: _callCount > 0 ? _totalProcessMs / _callCount : 0,
            MaxProcessMs: _maxProcessMs,
            PeakProcessMs: _peakProcessMs,
            TotalDroppedBlocks: _totalDropped,
            CapturedAt: DateTime.UtcNow);

        _callCount = 0;
        _sampleCount = 0;
        _totalProcessMs = 0;
        _maxProcessMs = 0;
        _metricsClock.Restart();
        // _peakProcessMs and _totalDropped intentionally never reset
    }

    protected abstract void ProcessCore(IqBlock block);

    public virtual void Dispose() { }
}

// ── IqSourceNode ──────────────────────────────────────────────────────────────

/// <summary>
/// Entry point of the DSP graph.
/// Receives raw int16 IQ samples from the SDRplay native callback, converts
/// them to interleaved float32, stamps each block with the current hardware
/// center and sample rate, and fires them downstream on the callback thread.
///
/// Not a DspNodeBase — it is a source (produces IqBlocks, does not consume them).
/// Implements IMetricsProvider so PipelineManager can include it in diagnostics.
///
/// Thread safety: HwCenterHz and SampleRateHz are written by hub handler threads
/// and read on the native callback thread. We snapshot both at the top of each
/// callback so a torn read at worst affects one block, which is acceptable since
/// the hardware itself signals a reset after a retune.
/// </summary>
public sealed class IqSourceNode : IMetricsProvider, IDisposable
{
    public string Id => "iq-source";

    /// <summary>
    /// The hardware LO frequency in Hz. Stamped into every IqBlock.
    /// Updated by PipelineManager after a hardware retune.
    /// </summary>
    public double HwCenterHz { get; set; }

    /// <summary>
    /// Hardware capture rate in samples/sec. Stamped into every IqBlock.
    /// Updated by PipelineManager after a sample rate change.
    /// </summary>
    public double SampleRateHz { get; set; }

    /// <summary>
    /// Fires for each converted IqBlock on the SDRplay native callback thread.
    /// Subscribers must complete quickly and must not block.
    /// </summary>
    public event Action<IqBlock>? Output;

    // Held as fields so the GC never collects them while the native API
    // holds unmanaged function pointers to them.
    private readonly StreamCallback _streamCb;
    private readonly EventCallback _eventCb;

    // ── Metrics ───────────────────────────────────────────────────────────────

    public NodeMetrics? Metrics { get; private set; }

    private readonly Stopwatch _metricsClock = Stopwatch.StartNew();
    private readonly Stopwatch _gapClock = Stopwatch.StartNew();
    private long _cbCount;
    private long _sampleCount;
    private double _totalGapMs;
    private double _maxGapMs;
    private double _peakGapMs;     // never reset
    private long _totalDropped;  // never reset
    private bool _firstCallback = true;
    private int _seq;

    private const double MetricsIntervalMs = 2_000;

    // ── Construction ──────────────────────────────────────────────────────────

    public IqSourceNode(double hwCenterHz, double sampleRateHz)
    {
        HwCenterHz = hwCenterHz;
        SampleRateHz = sampleRateHz;
        _streamCb = OnStreamData;
        _eventCb = OnEvent;
    }

    internal StreamCallback StreamCallback => _streamCb;
    internal EventCallback EventCallback => _eventCb;

    // ── SDRplay callback ──────────────────────────────────────────────────────

    private void OnStreamData(
        IntPtr xi, IntPtr xq,
        IntPtr cbParams,
        uint numSamples,
        uint reset,
        IntPtr ctx)
    {
        // Snapshot config so this block has a consistent view even if a hub
        // thread updates HwCenterHz or SampleRateHz mid-callback.
        double hwCenter = HwCenterHz;
        double sampleRate = SampleRateHz;

        double gapMs = _gapClock.Elapsed.TotalMilliseconds;
        _gapClock.Restart();

        if (!_firstCallback)
        {
            _cbCount++;
            _sampleCount += numSamples;
            _totalGapMs += gapMs;
            if (gapMs > _maxGapMs) _maxGapMs = gapMs;
            if (gapMs > _peakGapMs) _peakGapMs = gapMs;
        }
        _firstCallback = false;

        // Convert int16 IQ → interleaved float32 [I₀,Q₀,I₁,Q₁,...]
        int n = (int)numSamples;
        var buf = new float[n * 2];
        const float scale = 1f / 32768f;

        var iShorts = new short[n];
        var qShorts = new short[n];
        Marshal.Copy(xi, iShorts, 0, n);
        Marshal.Copy(xq, qShorts, 0, n);

        for (int i = 0; i < n; i++)
        {
            buf[i * 2] = iShorts[i] * scale;
            buf[i * 2 + 1] = qShorts[i] * scale;
        }

        var block = new IqBlock
        {
            Seq = Interlocked.Increment(ref _seq),
            Timestamp = DateTime.UtcNow,
            Samples = buf,
            HwCenterHz = hwCenter,
            SampleRateHz = sampleRate,
            IsReset = reset != 0,
        };

        try
        {
            Output?.Invoke(block);
        }
        catch (Exception ex)
        {
            _totalDropped++;
            Console.Error.WriteLine($"[{Id}] Downstream error: {ex.Message}");
        }

        if (_metricsClock.ElapsedMilliseconds >= MetricsIntervalMs)
            FlushMetrics();
    }

    private void FlushMetrics()
    {
        var elapsed = _metricsClock.Elapsed.TotalSeconds;
        if (elapsed <= 0 || _cbCount == 0) return;

        Metrics = new NodeMetrics(
            NodeId: Id,
            CallsPerSecond: _cbCount / elapsed,
            SamplesPerSecond: _sampleCount / elapsed,
            AvgProcessMs: _totalGapMs / _cbCount,
            MaxProcessMs: _maxGapMs,
            PeakProcessMs: _peakGapMs,
            TotalDroppedBlocks: _totalDropped,
            CapturedAt: DateTime.UtcNow);

        Console.WriteLine($"[iq-source] Effective sample rate: {_sampleCount / elapsed:F0} sps");

        _cbCount = 0;
        _sampleCount = 0;
        _totalGapMs = 0;
        _maxGapMs = 0;
        _metricsClock.Restart();
        // _peakGapMs and _totalDropped intentionally never reset
    }

    private void OnEvent(SdrPlayEvent eventId, TunerSelect tuner, IntPtr cbParams, IntPtr ctx)
    {
        Console.WriteLine($"[{Id}] Event: {eventId} on tuner {tuner}");
        // TODO: surface overload events to RadioService so it can back off gain
    }

    public void Dispose() { }
}

// ── FftNode ───────────────────────────────────────────────────────────────────

/// <summary>
/// Consumes IqBlocks, accumulates samples into overlapping FFT frames,
/// and fires WaterfallLineReady with the magnitude spectrum for the full
/// hardware span.
///
/// Algorithm:
///   - Hann-windowed FFT of size FftSize
///   - 50% overlap: hop = FftSize/2 IQ pairs so each frequency gets twice
///     as many observations per second, producing a smoother waterfall
///   - FFT-shifted output: bin 0 = HwCenterHz - SampleRateHz/2 (lowest freq),
///     bin FftSize-1 = HwCenterHz + SampleRateHz/2 (highest freq)
///   - Magnitude converted to dBm with a configurable calibration offset
///   - Output throttled to TargetFps — frames that arrive too early are skipped
///
/// The accumulator is flushed on IsReset to prevent pre/post-retune samples
/// from mixing into the same FFT frame and producing garbage output.
///
/// Thread safety: all state is only touched on the callback thread.
/// TargetFps and CorrectionDb may be written from other threads — a torn read
/// at worst produces one slightly wrong frame, which is acceptable.
/// </summary>
public sealed class FftNode : DspNodeBase
{
    private readonly int _fftSize;
    private readonly float[] _window;
    private readonly float[] _accumulator;  // interleaved IQ, length = fftSize * 2
    private readonly Complex[] _fftBuf;
    private int _accumCount;                  // floats currently in accumulator

    private readonly Stopwatch _emitTimer = Stopwatch.StartNew();

    public int FftSize { get; }
    public int TargetFps { get; set; } = 60;

    /// <summary>
    /// Hardware calibration offset in dB added to every magnitude bin.
    /// Adjust to align the dBm readout with a known reference signal.
    /// </summary>
    public float CorrectionDb { get; set; } = -30f;

    /// <summary>
    /// Fires with a dBm magnitude array covering the full hardware span.
    /// FFT-shifted: index 0 = lowest frequency, index FftSize-1 = highest.
    /// The client maps bin index to Hz using HwCenterHz and SampleRateHz
    /// from the latest DeviceState. Raised on the SDRplay callback thread.
    /// </summary>
    public event Action<float[]>? WaterfallLineReady;

    public FftNode(int fftSize = 2048) : base("fft")
    {
        FftSize = fftSize;
        _fftSize = fftSize;
        _window = BuildHannWindow(fftSize);
        _accumulator = new float[fftSize * 2];
        _fftBuf = new Complex[fftSize];
    }

    protected override void ProcessCore(IqBlock block)
    {
        // Flush on reset — never mix pre/post-retune samples into one frame
        if (block.IsReset)
        {
            Array.Clear(_accumulator);
            _accumCount = 0;
        }

        long minIntervalMs = 1000L / TargetFps;
        int i = 0;

        while (i < block.Samples.Length)
        {
            int space = _fftSize * 2 - _accumCount;
            int toCopy = Math.Min(space, block.Samples.Length - i);
            Array.Copy(block.Samples, i, _accumulator, _accumCount, toCopy);
            _accumCount += toCopy;
            i += toCopy;

            if (_accumCount < _fftSize * 2) break;

            if (_emitTimer.ElapsedMilliseconds >= minIntervalMs)
            {
                WaterfallLineReady?.Invoke(ComputeLine());
                _emitTimer.Restart();
            }

            // 50% overlap: hop forward by FftSize/2 IQ pairs = FftSize floats
            int hop = _fftSize / 2;
            int keep = _accumCount - hop * 2;
            Array.Copy(_accumulator, hop * 2, _accumulator, 0, keep);
            _accumCount = keep;
        }
    }

    /// <summary>
    /// Applies the Hann window, runs the FFT, and returns an FFT-shifted
    /// dBm magnitude array. bin 0 = lowest frequency in the span.
    /// </summary>
    private float[] ComputeLine()
    {
        for (int j = 0; j < _fftSize; j++)
        {
            _fftBuf[j] = new Complex(
                _accumulator[j * 2] * _window[j],
                _accumulator[j * 2 + 1] * _window[j]);
        }

        Fourier.Forward(_fftBuf, FourierOptions.NoScaling);

        var result = new float[_fftSize];
        float scale = 1f / _fftSize;
        int half = _fftSize / 2;

        for (int j = 0; j < _fftSize; j++)
        {
            // FFT shift: output[0] = lowest freq (HwCenter - SampleRate/2)
            int src = (j + half) % _fftSize;
            float mag = (float)(_fftBuf[src].Magnitude * scale);
            result[j] = mag > 1e-12f
                ? 20f * MathF.Log10(mag) + CorrectionDb
                : -140f;
        }

        return result;
    }

    private static float[] BuildHannWindow(int size)
    {
        var w = new float[size];
        for (int i = 0; i < size; i++)
            w[i] = 0.5f * (1f - MathF.Cos(2f * MathF.PI * i / (size - 1)));
        return w;
    }
}

// ── DemodNode ─────────────────────────────────────────────────────────────────

/// <summary>
/// A complete, self-contained demodulation channel.
///
/// Owns everything except the demodulation math itself:
///   - Frequency shifting: mixes the full-span IQ down to baseband so the
///     signal at FrequencyHz lands at DC before the algorithm sees it.
///   - Algorithm dispatch: holds an IDemodAlgorithm, swaps it on mode change.
///   - Output encoding: converts float32 PCM to int16 LE bytes and accumulates
///     into fixed-size chunks before firing AudioReady.
///   - Audio gating: skips mix-down and algorithm entirely when disabled,
///     so idle channels have near-zero CPU cost.
///   - Squelch: suppresses AudioReady when signal RMS is below threshold.
///   - Metrics: emits per-demod SignalMetrics ~4 Hz regardless of audio state.
///
/// Does not inherit DspNodeBase — PipelineManager calls Process() directly.
///
/// Thread safety:
///   Process() runs on the SDRplay callback thread.
///   Configure() / SetSampleRate() / SetSquelch() / SetAudioEnabled() are
///   called from hub handler threads. _cfgLock guards all configuration.
///   _audioEnabled and squelch flags are volatile for lock-free reads in Process().
/// </summary>
public sealed class DemodNode : IMetricsProvider, IDisposable
{
    // ── Identity ──────────────────────────────────────────────────────────────

    public string Id { get; }
    public DemodMode Mode { get; private set; }
    public double FrequencyHz { get; private set; }
    public double FilterLowHz { get; private set; }
    public double FilterHighHz { get; private set; }

    // ── Events ────────────────────────────────────────────────────────────────

    /// <summary>
    /// Fires with encoded audio from this channel.
    /// string = demod ID; byte[] = mono 16-bit LE PCM at 48 kHz, 100 ms chunks.
    /// Suppressed when audio is disabled or squelch is closed.
    /// Raised on the SDRplay callback thread.
    /// </summary>
    public event Action<string, byte[]>? AudioReady;

    /// <summary>
    /// Fires with signal metrics ~4 Hz regardless of audio state.
    /// string = demod ID. Raised on the SDRplay callback thread.
    /// </summary>
    public event Action<string, SignalMetrics>? MetricsReady;

    // ── Configuration (lock-protected) ────────────────────────────────────────

    private readonly object _cfgLock = new();
    private double _sampleRateHz;
    private IDemodAlgorithm _algorithm;

    // ── Hot-path flags (volatile) ─────────────────────────────────────────────

    private volatile bool _audioEnabled = false;
    private volatile bool _squelchEnabled = false;
    private volatile float _squelchDb = -90f;

    // ── Frequency shifter ─────────────────────────────────────────────────────
    // Running phasor for e^(-j·2π·offset·n/fs). Maintained across blocks
    // so the phase is continuous at block boundaries.
    private float _phasorRe = 1f;
    private float _phasorIm = 0f;

    // ── Output encoding ───────────────────────────────────────────────────────
    // Accumulate float32 samples from the algorithm into fixed-size chunks
    // before encoding to bytes, to amortize SignalR send overhead.
    private readonly float[] _chunkBuf;
    private int _chunkCount;
    private const int ChunkSamples = 4_800; // 100 ms at 48 kHz

    // ── Metrics ───────────────────────────────────────────────────────────────

    public NodeMetrics? Metrics { get; private set; }

    private readonly Stopwatch _metricsClock = Stopwatch.StartNew();
    private float _noiseFloor = -110f;
    private const double MetricsIntervalMs = 250;

    // ── Construction ──────────────────────────────────────────────────────────

    public DemodNode(
        string id,
        double frequencyHz,
        DemodMode mode,
        double filterLowHz,
        double filterHighHz,
        double sampleRateHz)
    {
        Id = id;
        _sampleRateHz = sampleRateHz;
        _chunkBuf = new float[ChunkSamples];
        _algorithm = DemodAlgorithm.Create(mode, sampleRateHz);
        Mode = mode;
        FrequencyHz = frequencyHz;
        FilterLowHz = filterLowHz;
        FilterHighHz = filterHighHz;
    }

    // ── Public configuration ──────────────────────────────────────────────────

    /// <summary>
    /// Updates frequency, mode, and/or filter passband.
    /// Swaps the inner algorithm if the mode changes.
    /// Resets the frequency-shift phasor so the new offset takes effect cleanly.
    /// </summary>
    public void Configure(
        double frequencyHz,
        DemodMode mode,
        double filterLowHz,
        double filterHighHz)
    {
        lock (_cfgLock)
        {
            FrequencyHz = frequencyHz;
            FilterLowHz = filterLowHz;
            FilterHighHz = filterHighHz;

            if (mode != Mode)
            {
                _algorithm.Dispose();
                _algorithm = DemodAlgorithm.Create(mode, _sampleRateHz);
                Mode = mode;
            }

            _phasorRe = 1f;
            _phasorIm = 0f;
        }
    }

    /// <summary>
    /// Updates the input sample rate and propagates it to the inner algorithm.
    /// </summary>
    public void SetSampleRate(double hz)
    {
        lock (_cfgLock)
        {
            _sampleRateHz = hz;
            _algorithm.SetSampleRate(hz);
            _phasorRe = 1f;
            _phasorIm = 0f;
        }
    }

    /// <summary>Squelch gate evaluated against broadband RMS power.</summary>
    public void SetSquelch(double thresholdDb, bool enabled)
    {
        _squelchDb = (float)thresholdDb;
        _squelchEnabled = enabled;
    }

    /// <summary>
    /// Gates audio decoding. When false, mix-down and the algorithm are skipped
    /// entirely. Metrics continue to fire regardless.
    /// </summary>
    public void SetAudioEnabled(bool enabled) => _audioEnabled = enabled;

    // ── Processing ────────────────────────────────────────────────────────────

    /// <summary>
    /// Called by PipelineManager for every IQ block on the callback thread.
    /// </summary>
    public void Process(IqBlock block)
    {
        float rmsDb = ComputeRmsDb(block.Samples);
        MaybeEmitMetrics(rmsDb);

        if (!_audioEnabled) return;
        if (_squelchEnabled && rmsDb < _squelchDb) return;

        float[] baseband;
        lock (_cfgLock)
            baseband = ShiftToBaseband(block.Samples, block.HwCenterHz);

        float[] pcm = _algorithm.Process(baseband);
        if (pcm.Length > 0)
            AccumulateAudio(pcm);
    }

    // ── State snapshot ────────────────────────────────────────────────────────

    public DemodDescriptor ToDescriptor() => new(
        Id: Id,
        FrequencyHz: FrequencyHz,
        Mode: Mode,
        FilterLowHz: FilterLowHz,
        FilterHighHz: FilterHighHz,
        SquelchDb: _squelchDb,
        SquelchEnabled: _squelchEnabled);

    // ── Disposal ──────────────────────────────────────────────────────────────

    public void Dispose()
    {
        lock (_cfgLock)
            _algorithm.Dispose();
    }

    // ── Private — frequency shifting ──────────────────────────────────────────

    /// <summary>
    /// Mixes the full-span IQ down so the signal at FrequencyHz lands at DC.
    ///
    ///   out[n] = in[n] · e^(-j·2π·(FrequencyHz - HwCenterHz)·n / fs)
    ///
    /// Implemented as a running phasor (multiply by a fixed rotation step each
    /// sample) to avoid computing sin/cos per sample. The phasor is renormalized
    /// once per block to prevent floating-point amplitude drift over time.
    /// Must be called under _cfgLock.
    /// </summary>
    private float[] ShiftToBaseband(float[] samples, double hwCenterHz)
    {
        double offsetHz = FrequencyHz - hwCenterHz;
        double phaseStepRad = -2.0 * Math.PI * offsetHz / _sampleRateHz;
        float stepRe = (float)Math.Cos(phaseStepRad);
        float stepIm = (float)Math.Sin(phaseStepRad);

        int pairs = samples.Length / 2;
        var out_ = new float[samples.Length];

        for (int i = 0; i < pairs; i++)
        {
            float inRe = samples[i * 2];
            float inIm = samples[i * 2 + 1];

            out_[i * 2] = inRe * _phasorRe - inIm * _phasorIm;
            out_[i * 2 + 1] = inRe * _phasorIm + inIm * _phasorRe;

            float newRe = _phasorRe * stepRe - _phasorIm * stepIm;
            float newIm = _phasorRe * stepIm + _phasorIm * stepRe;
            _phasorRe = newRe;
            _phasorIm = newIm;
        }

        // Renormalize once per block to prevent amplitude drift
        float mag = MathF.Sqrt(_phasorRe * _phasorRe + _phasorIm * _phasorIm);
        if (mag > 0f) { _phasorRe /= mag; _phasorIm /= mag; }

        return out_;
    }

    // ── Private — output encoding ─────────────────────────────────────────────

    /// <summary>
    /// Accumulates float32 PCM into ChunkSamples-sized buffers.
    /// When a chunk is full, encodes to int16 LE bytes and fires AudioReady.
    /// </summary>
    private void AccumulateAudio(float[] pcm)
    {
        int i = 0;
        while (i < pcm.Length)
        {
            int space = ChunkSamples - _chunkCount;
            int toCopy = Math.Min(space, pcm.Length - i);
            Array.Copy(pcm, i, _chunkBuf, _chunkCount, toCopy);
            _chunkCount += toCopy;
            i += toCopy;

            if (_chunkCount >= ChunkSamples)
                FlushAudio();
        }
    }

    private void FlushAudio()
    {
        var bytes = new byte[ChunkSamples * 2];
        for (int j = 0; j < ChunkSamples; j++)
        {
            short s = (short)Math.Clamp(_chunkBuf[j] * 32767f, -32768f, 32767f);
            bytes[j * 2] = (byte)(s & 0xFF);
            bytes[j * 2 + 1] = (byte)(s >> 8);
        }
        AudioReady?.Invoke(Id, bytes);
        _chunkCount = 0;
    }

    // ── Private — metrics ─────────────────────────────────────────────────────

    private void MaybeEmitMetrics(float rmsDb)
    {
        if (_metricsClock.ElapsedMilliseconds < MetricsIntervalMs) return;
        _metricsClock.Restart();

        _noiseFloor = _noiseFloor * 0.95f + rmsDb * 0.05f;
        float snr = rmsDb - _noiseFloor;
        bool squelched = _squelchEnabled && rmsDb < _squelchDb;

        MetricsReady?.Invoke(Id, new SignalMetrics(Id, rmsDb, _noiseFloor, snr, squelched));
    }

    /// <summary>
    /// Broadband RMS power of the block in dBm, computed before mix-down.
    /// Used for squelch evaluation and metrics. A bandpass filter before this
    /// computation would give more accurate per-channel readings — acceptable
    /// improvement for a future iteration.
    /// </summary>
    private static float ComputeRmsDb(float[] samples)
    {
        if (samples.Length == 0) return -140f;
        float sum = 0f;
        for (int i = 0; i < samples.Length; i++)
            sum += samples[i] * samples[i];
        float rms = MathF.Sqrt(sum / samples.Length);
        return rms > 1e-12f ? 20f * MathF.Log10(rms) : -140f;
    }
}