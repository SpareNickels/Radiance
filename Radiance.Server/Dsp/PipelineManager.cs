using Radiance.Server.Native;
using Radiance.Shared;
using System.Collections.Concurrent;
using System.Diagnostics;

namespace Radiance.Server.Dsp;

/// <summary>
/// Owns the DSP graph for one hardware streaming session.
/// Wires nodes together, manages the demodulator collection lifecycle,
/// and routes IQ blocks to all active nodes on the radio's own thread.
///
/// Graph topology:
///
///   IqSourceNode
///       │
///       ├── FftNode ──────────────────────────────► WaterfallLineReady (broadcast)
///       │
///       ├── DemodNode[id₀] ───────────────────────► AudioReady(id₀, pcm)
///       ├── DemodNode[id₁] ───────────────────────► AudioReady(id₁, pcm)
///       └── DemodNode[idN] ───────────────────────► AudioReady(idN, pcm)
///
/// IQ blocks flow from IqSourceNode to FftNode and all active DemodNodes
/// simultaneously on the callback thread. Each DemodNode independently
/// mixes down to its target frequency, filters, demodulates, and encodes.
///
/// Demod nodes are created and destroyed dynamically without restarting
/// the hardware stream. The FFT node runs unconditionally — waterfall
/// output is always available regardless of demod state.
///
/// Thread safety:
///   IQ blocks arrive on the radio's own thread.
///   Demod create/update/destroy arrive on hub handler threads.
///   _demods is a ConcurrentDictionary — safe for concurrent read/write.
///   Per-demod mutable state (squelch, audio enabled) is owned by each
///   DemodNode and protected internally.
/// </summary>
public sealed class PipelineManager : IDisposable
{
    private readonly IqSourceNode _source;
    private readonly FftNode _fft;

    // Keyed by stable demod ID. ConcurrentDictionary allows the callback
    // thread to iterate safely while hub threads add/remove entries.
    private readonly ConcurrentDictionary<string, DemodNode> _demods = new();

    // ── Events ────────────────────────────────────────────────────────────────

    /// <summary>
    /// Fires for each waterfall line covering the full hardware span.
    /// float[] bins: FFT-shifted dBm magnitudes, length = FftNode.FftSize.
    /// int seq: monotonic sequence number for dropped-frame detection.
    /// Raised on the radio's own thread.
    /// </summary>
    public event Action<float[], int>? WaterfallLineReady;

    /// <summary>
    /// Fires for each encoded audio chunk from any active demodulator.
    /// string demodId: identifies the source demodulator.
    /// byte[] pcm: encoded audio ready for transmission to the client.
    /// Raised on the radio's own thread.
    /// </summary>
    public event Action<string, byte[]>? AudioReady;

    /// <summary>
    /// Fires with signal metrics for a specific demodulator, ~4 Hz.
    /// string demodId: identifies the source demodulator.
    /// Raised on the radio's own thread.
    /// </summary>
    public event Action<string, SignalMetrics>? MetricsReady;

    // ── Waterfall sequence ────────────────────────────────────────────────────
    private int _wfSeq;

    // ── Construction ──────────────────────────────────────────────────────────

    public PipelineManager(double hwCenterHz, double sampleRateHz)
    {
        _source = new IqSourceNode(hwCenterHz, sampleRateHz);
        _fft = new FftNode(fftSize: 2048);

        _source.Output += _fft.Process;
        _source.Output += OnIqBlock;
        _fft.WaterfallLineReady += OnWaterfallLine;
    }

    // ── Hardware configuration ─────────────────────────────────────────────

    /// <summary>
    /// Updates the hardware center frequency recorded in the source node.
    /// Called after a hardware LO retune so subsequent IqBlocks carry the
    /// correct HwCenterHz, allowing demod nodes to recompute their offsets.
    /// Does NOT retune the hardware — RadioService owns that.
    /// </summary>
    public void SetHwCenter(double hz) => _source.HwCenterHz = hz;

    /// <summary>
    /// Updates the sample rate in the source node and all active demod nodes.
    /// Called after a hardware sample rate change. Does NOT write to hardware.
    /// </summary>
    public void SetSampleRate(double hz)
    {
        _source.SampleRateHz = hz;
        foreach (var (_, demod) in _demods)
            demod.SetSampleRate(hz);
    }

    // ── Demodulator lifecycle ─────────────────────────────────────────────────

    /// <summary>
    /// Creates a new demodulator, wires it into the graph, and returns its ID.
    /// The demodulator begins receiving IQ blocks immediately but will not
    /// decode audio until SetAudioEnabled(id, true) is called.
    /// </summary>
    public string CreateDemod(CreateDemodCmd cmd)
    {
        var id = string.IsNullOrEmpty(cmd.Id) ? Guid.NewGuid().ToString("N")[..8] : cmd.Id;

        var node = new DemodNode(id, cmd.FrequencyHz, cmd.Mode,
            cmd.FilterLowHz, cmd.FilterHighHz, _source.SampleRateHz);

        node.AudioReady += OnDemodAudio;
        node.MetricsReady += OnDemodMetrics;

        if (!_demods.TryAdd(id, node))
        {
            node.AudioReady -= OnDemodAudio;
            node.MetricsReady -= OnDemodMetrics;
            node.Dispose();
            throw new InvalidOperationException($"Demod ID '{id}' already exists.");
        }

        return id;
    }

    /// <summary>
    /// Updates an existing demodulator's frequency, mode, or filter passband.
    /// Changes take effect on the next IQ block — no stream interruption.
    /// </summary>
    public void UpdateDemod(UpdateDemodCmd cmd)
    {
        if (!_demods.TryGetValue(cmd.Id, out var node))
            throw new KeyNotFoundException($"Demod ID '{cmd.Id}' not found.");

        node.Configure(cmd.FrequencyHz, cmd.Mode, cmd.FilterLowHz, cmd.FilterHighHz);
    }

    /// <summary>
    /// Destroys a demodulator, unwires it from the graph, and disposes its resources.
    /// Safe to call while streaming — the node is removed before Dispose() so the
    /// callback thread will not invoke it after this returns.
    /// </summary>
    public void DestroyDemod(string id)
    {
        if (!_demods.TryRemove(id, out var node))
            return; // already gone — idempotent

        node.AudioReady -= OnDemodAudio;
        node.MetricsReady -= OnDemodMetrics;
        node.Dispose();
    }

    /// <summary>
    /// Destroys all active demodulators. Used for administrative cleanup
    /// or to reset the pipeline to a known state without stopping the stream.
    /// </summary>
    public void DestroyAllDemods()
    {
        foreach (var id in _demods.Keys.ToList())
            DestroyDemod(id);
    }

    /// <summary>
    /// Removes any demodulators whose target frequency falls outside the
    /// current hardware span. Called automatically by RadioService after
    /// a hardware retune or sample rate change.
    /// </summary>
    public void PruneOutOfSpanDemods(double hwCenterHz, double sampleRateHz)
    {
        double margin = sampleRateHz * 0.45;
        foreach (var (id, node) in _demods)
        {
            if (Math.Abs(node.FrequencyHz - hwCenterHz) > margin)
            {
                DestroyDemod(id);
            }
        }
    }

    // ── Per-demod configuration ───────────────────────────────────────────────

    /// <summary>
    /// Sets squelch for a specific demodulator.
    /// </summary>
    public void SetSquelch(string id, double thresholdDb, bool enabled)
    {
        if (_demods.TryGetValue(id, out var node))
            node.SetSquelch(thresholdDb, enabled);
    }

    /// <summary>
    /// Gates audio decoding for a specific demodulator.
    /// Pass true when a client subscribes, false when the last subscriber leaves.
    /// The node continues to receive IQ blocks (so metrics stay live) but skips
    /// the demodulation and encoding work when audio is disabled.
    /// </summary>
    public void SetAudioEnabled(string id, bool enabled)
    {
        if (_demods.TryGetValue(id, out var node))
            node.SetAudioEnabled(enabled);
    }

    // ── State snapshot ────────────────────────────────────────────────────────

    /// <summary>
    /// Returns descriptors for all currently active demodulators.
    /// Used by RadioService.GetState() to populate DeviceState.Demods.
    /// </summary>
    public DemodDescriptor[] GetDemodDescriptors() =>
        _demods.Values
               .Select(n => n.ToDescriptor())
               .ToArray();

    /// <summary>
    /// Returns DSP performance metrics for all pipeline nodes.
    /// </summary>
    public IEnumerable<NodeMetrics> GetPipelineMetrics() =>
        new IMetricsProvider[] { _source, _fft }
            .Concat(_demods.Values.Cast<IMetricsProvider>())
            .Select(n => n.Metrics)
            .OfType<NodeMetrics>();

    // ── Samples from the radio ────────────────────────────────────────────────

    /// <summary>The radio's sink: every kind of radio pushes its I/Q blocks here.</summary>
    internal void Push(float[] interleaved, bool reset) => _source.Push(interleaved, reset);

    // ── IQ routing ───────────────────────────────────────────────────────────

    /// <summary>
    /// Receives every IQ block from IqSourceNode and fans out to all active
    /// demod nodes. Called on the radio's own thread.
    ///
    /// ConcurrentDictionary enumeration is snapshot-safe — nodes added or
    /// removed concurrently will appear or disappear on the next block.
    /// </summary>
    private void OnIqBlock(IqBlock block)
    {
        // One the radio has moved away from gets nothing: shifting to it would fold some other signal into its audio.
        foreach (var (_, demod) in _demods)
            if (Math.Abs(demod.FrequencyHz - _source.HwCenterHz) <= _source.SampleRateHz / 2)
                demod.Process(block);
    }

    // ── Event forwarders ──────────────────────────────────────────────────────

    private void OnWaterfallLine(float[] bins)
    {
        int seq = Interlocked.Increment(ref _wfSeq);
        WaterfallLineReady?.Invoke(bins, seq);
    }

    private void OnDemodAudio(string id, byte[] pcm) =>
        AudioReady?.Invoke(id, pcm);

    private void OnDemodMetrics(string id, SignalMetrics m) =>
        MetricsReady?.Invoke(id, m);

    // ── Disposal ──────────────────────────────────────────────────────────────

    public void Dispose()
    {
        _source.Output -= _fft.Process;
        _source.Output -= OnIqBlock;
        _fft.WaterfallLineReady -= OnWaterfallLine;

        DestroyAllDemods();

        _fft.Dispose();
        _source.Dispose();
    }
}