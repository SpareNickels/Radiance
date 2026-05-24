using Microsoft.AspNetCore.SignalR.Client;
using Radiance.Shared;
using Radiance.Web.Models;
using System.Runtime.CompilerServices;

namespace Radiance.Web.Services;

public sealed class SignalRReceiverService : IReceiverService, IAsyncDisposable
{
    private readonly HubConnection _hub;

    public ReceiverState State { get; } = new();
    public ConnectionStatus ConnectionStatus { get; private set; } = ConnectionStatus.Disconnected;
    public DeviceInfo[] AvailableDevices { get; private set; } = [];

    public event Action? StateChanged;
    public event Action<float[]>? WaterfallLineReady;
    public event Action<SignalMetrics>? MetricsUpdated;
    public event Action<DeviceInfo[]>? DeviceListUpdated;

    public SignalRReceiverService(string serverUrl = "http://localhost:5120")
    {
        _hub = new HubConnectionBuilder()
            .WithUrl($"{serverUrl}/hubs/radio")
            .WithAutomaticReconnect([
                TimeSpan.Zero,
                TimeSpan.FromSeconds(1),
                TimeSpan.FromSeconds(3),
                TimeSpan.FromSeconds(5),
                TimeSpan.FromSeconds(10),
            ])
            .Build();

        // ── Server → client (Push) ───────────────────────────────────────────

        _hub.On<WaterfallLine>(RadioHubMethods.Push.WaterfallLine, line =>
            WaterfallLineReady?.Invoke(line.DbmBins));

        _hub.On<SignalMetrics>(RadioHubMethods.Push.Metrics, m =>
            MetricsUpdated?.Invoke(m));

        _hub.On<DeviceState>(RadioHubMethods.Push.DeviceState, state =>
        {
            // The server only knows the absolute tuned frequency — it has no concept
            // of our client-side VFO offset. We must not let the server echo clobber
            // CenterFrequencyHz when an offset is active, or every step confirmation
            // will corrupt the center/offset split.
            //
            // Rule: the server's FrequencyHz equals TunedFrequencyHz = Center + Offset.
            // If our offset is zero, the server is authoritative for center.
            // If an offset is active, center stays as-is — we already know it.
            if (State.VfoOffsetHz == 0)
                State.CenterFrequencyHz = state.FrequencyHz;
            // else: center unchanged; server freq == center + offset, which we track locally

            State.BandwidthHz = state.SampleRateHz;
            State.GainDb = (int)state.GainDb;
            State.AgcEnabled = state.AgcEnabled;

            ConnectionStatus = state.Connected
                ? ConnectionStatus.Receiving
                : ConnectionStatus.Connected;

            StateChanged?.Invoke();
        });

        _hub.On<DeviceInfo[]>(RadioHubMethods.Push.DeviceList, devices =>
        {
            AvailableDevices = devices;
            DeviceListUpdated?.Invoke(devices);
            StateChanged?.Invoke();
        });

        // ── Connection lifecycle ─────────────────────────────────────────────

        _hub.Reconnecting += _ =>
        {
            ConnectionStatus = ConnectionStatus.Reconnecting;
            StateChanged?.Invoke();
            return Task.CompletedTask;
        };

        _hub.Reconnected += _ =>
        {
            ConnectionStatus = ConnectionStatus.Connected;
            StartWaterfallStream();
            StateChanged?.Invoke();
            return Task.CompletedTask;
        };

        _hub.Closed += _ =>
        {
            _streamCts.Cancel();
            ConnectionStatus = ConnectionStatus.Disconnected;
            StateChanged?.Invoke();
            return Task.CompletedTask;
        };
    }

    // ── Connection management ────────────────────────────────────────────────

    private CancellationTokenSource _streamCts = new();

    public async Task StartAsync()
    {
        if (_hub.State != HubConnectionState.Disconnected) return;

        ConnectionStatus = ConnectionStatus.Connecting;
        StateChanged?.Invoke();

        try
        {
            await _hub.StartAsync();
            ConnectionStatus = ConnectionStatus.Connected;
            StartWaterfallStream();
        }
        catch
        {
            ConnectionStatus = ConnectionStatus.Error;
        }

        StateChanged?.Invoke();
    }

    private void StartWaterfallStream()
    {
        _streamCts.Cancel();
        _streamCts = new CancellationTokenSource();
        var ct = _streamCts.Token;

        _ = Task.Run(async () =>
        {
            try
            {
                await foreach (var line in _hub.StreamAsync<WaterfallLine>(
                    RadioHubMethods.Invoke.StreamWaterfall, ct))
                {
                    WaterfallLineReady?.Invoke(line.DbmBins);
                }
            }
            catch (OperationCanceledException) { }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[WaterfallStream] {ex.Message}");
            }
        }, ct);
    }

    public async Task RefreshDeviceListAsync()
    {
        await EnsureConnectedAsync();
        await _hub.InvokeAsync(RadioHubMethods.Invoke.ListDevices);
    }

    public async Task ConnectDeviceAsync(string serial = "")
    {
        await EnsureConnectedAsync();
        await _hub.InvokeAsync(RadioHubMethods.Invoke.Connect, serial);
    }

    public async Task DisconnectDeviceAsync()
    {
        if (_hub.State != HubConnectionState.Connected) return;
        await _hub.InvokeAsync(RadioHubMethods.Invoke.Disconnect);
    }

    private async Task EnsureConnectedAsync()
    {
        if (_hub.State == HubConnectionState.Disconnected)
            await StartAsync();
    }

    // ── Tuning commands ──────────────────────────────────────────────────────

    /// <summary>
    /// Hard-retune: moves the hardware center frequency and clears the VFO offset.
    /// The server echo will be allowed to update CenterFrequencyHz (offset is zero).
    /// </summary>
    public async Task SetFrequencyAsync(double hz)
    {
        State.CenterFrequencyHz = hz;
        State.VfoOffsetHz = 0;   // hard tune always resets the VFO offset
        StateChanged?.Invoke();
        await _hub.InvokeAsync(RadioHubMethods.Invoke.SetFrequency, new SetFrequencyCmd(hz));
    }

    /// <summary>
    /// VFO offset tune: moves the listening frequency within the current hardware span.
    /// Does NOT move the hardware center — sends TunedFrequencyHz (center + offset) to
    /// the server so it routes audio to the right place, but center stays fixed.
    /// </summary>
    public async Task SetVfoOffsetAsync(double hz)
    {
        State.VfoOffsetHz = hz;
        StateChanged?.Invoke();
        // Send the absolute tuned frequency — server doesn't know about our VFO model
        await _hub.InvokeAsync(RadioHubMethods.Invoke.SetFrequency,
            new SetFrequencyCmd(State.TunedFrequencyHz));
    }

    public async Task SetBandwidthAsync(double hz)
    {
        State.BandwidthHz = hz;
        StateChanged?.Invoke();
        await _hub.InvokeAsync(RadioHubMethods.Invoke.SetSampleRate, new SetSampleRateCmd(hz));
    }

    public async Task SetModeAsync(DemodMode mode)
    {
        State.Mode = mode;
        StateChanged?.Invoke();
        await _hub.InvokeAsync(RadioHubMethods.Invoke.SetDemod,
            new SetDemodCmd(mode, State.FilterLowHz, State.FilterHighHz));
    }

    public async Task SetFilterAsync(double lo, double hi)
    {
        State.FilterLowHz = lo;
        State.FilterHighHz = hi;
        StateChanged?.Invoke();
        await _hub.InvokeAsync(RadioHubMethods.Invoke.SetDemod,
            new SetDemodCmd(State.Mode, lo, hi));
    }

    public async Task SetSquelchAsync(double db, bool enabled)
    {
        State.SquelchDb = db;
        State.SquelchEnabled = enabled;
        StateChanged?.Invoke();
        await _hub.InvokeAsync(RadioHubMethods.Invoke.SetSquelch, new SetSquelchCmd(db, enabled));
    }

    public async Task SetAntennaAsync(AntennaPort port)
    {
        State.Antenna = port;
        StateChanged?.Invoke();
        await _hub.InvokeAsync(RadioHubMethods.Invoke.SetAntenna, new SetAntennaCmd(port));
    }

    public async Task SetGainAsync(int db, bool agc)
    {
        State.GainDb = db;
        State.AgcEnabled = agc;
        StateChanged?.Invoke();
        await _hub.InvokeAsync(RadioHubMethods.Invoke.SetGain, new SetGainCmd(db, agc));
    }

    public Task SetLnaStateAsync(int state)
    {
        State.LnaState = Math.Clamp(state, 0, 9);
        StateChanged?.Invoke();
        double gainOffset = state * -3.0;
        return _hub.InvokeAsync(RadioHubMethods.Invoke.SetGain,
            new SetGainCmd(State.GainDb + gainOffset, State.AgcEnabled));
    }

    public async IAsyncEnumerable<float[]> StreamAudioAsync(
        [EnumeratorCancellation] CancellationToken ct = default)
    {
        await EnsureConnectedAsync();
        await foreach (var chunk in _hub.StreamAsync<float[]>(
            RadioHubMethods.Invoke.StreamAudio, ct))
        {
            yield return chunk;
        }
    }

    // ── Client-side only ─────────────────────────────────────────────────────

    public Task SetVolumeAsync(double vol)
    {
        State.Volume = Math.Clamp(vol, 0, 1);
        StateChanged?.Invoke();
        return Task.CompletedTask;
    }

    public Task SetMuteAsync(bool muted)
    {
        State.Muted = muted;
        StateChanged?.Invoke();
        return Task.CompletedTask;
    }

    public Task SetNoiseBlankerAsync(bool enabled)
    {
        State.NoiseBlanker = enabled;
        StateChanged?.Invoke();
        return Task.CompletedTask;
    }

    public Task SetNotchFilterAsync(bool enabled)
    {
        State.NotchFilter = enabled;
        StateChanged?.Invoke();
        return Task.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        _streamCts.Cancel();
        _streamCts.Dispose();
        await _hub.DisposeAsync();
    }
}