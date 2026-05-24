using Radiance.Shared;
using Radiance.Web.Models;

namespace Radiance.Web.Services;

/// <summary>
/// Contract that both MockReceiverService and the future SignalR-backed
/// RealReceiverService will implement. Swap in Program.cs — nothing else changes.
/// </summary>
public interface IReceiverService
{
    ReceiverState State { get; }
    ConnectionStatus ConnectionStatus { get; }
    DeviceInfo[] AvailableDevices { get; }

    event Action? StateChanged;
    event Action<float[]>? WaterfallLineReady;
    event Action<SignalMetrics>? MetricsUpdated;
    event Action<DeviceInfo[]>? DeviceListUpdated;

    Task StartAsync();
    Task RefreshDeviceListAsync();
    Task ConnectDeviceAsync(string serial = "");
    Task DisconnectDeviceAsync();

    Task SetFrequencyAsync(double hz);
    Task SetVfoOffsetAsync(double hz);
    Task SetBandwidthAsync(double hz);
    Task SetModeAsync(DemodMode mode);
    Task SetFilterAsync(double lowHz, double highHz);
    Task SetSquelchAsync(double db, bool enabled);
    Task SetAntennaAsync(AntennaPort port);
    Task SetGainAsync(int db, bool agc);
    Task SetLnaStateAsync(int state);
    Task SetVolumeAsync(double vol);
    Task SetMuteAsync(bool muted);
    Task SetNoiseBlankerAsync(bool enabled);
    Task SetNotchFilterAsync(bool enabled);


    /// <summary>
    /// Stream mono float32 PCM audio at 48kHz from the server demodulator.
    /// Call SetModeAsync(WFM) before starting. Cancel the token to stop.
    /// </summary>
    IAsyncEnumerable<float[]> StreamAudioAsync(CancellationToken ct = default);
}

// ── Supporting types ─────────────────────────────────────────────────────────

public enum SignalType { AM, NFM, WFM, SSB, CW, Spur, Noise }

public class SimSignal(double offsetHz, float peakDbm, double widthHz,
                       SignalType type, double driftHz = 0)
{
    public double OffsetHz { get; } = offsetHz;
    public float PeakDbm { get; } = peakDbm;
    public double WidthHz { get; } = widthHz;
    public SignalType Type { get; } = type;
    public double DriftHz { get; } = driftHz;
    public double Phase { get; set; } = Random.Shared.NextDouble() * Math.PI * 2;
}

public enum ConnectionStatus
{
    Disconnected,
    Connecting,
    Connected,      // SignalR hub connected, no device selected
    Receiving,      // Device selected and streaming
    Reconnecting,
    Error,
}
