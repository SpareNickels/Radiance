using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Radiance.Server.Auth;
using Radiance.Shared.Auth;
using Radiance.Server.Services;
using Radiance.Shared;
using System.Runtime.CompilerServices;
using System.Threading.Channels;

namespace Radiance.Server.Hubs;

/// <summary>
/// SignalR hub — the sole entry point for all client↔server radio communication.
///
/// Responsibilities:
///   - Deliver current state to newly connected clients
///   - Translate client commands into RadioService calls
///   - Broadcast state changes to all connected clients after mutations
///   - Stream waterfall lines and per-demod audio to subscribing clients
///
/// The hub is intentionally thin — no business logic lives here.
/// All decisions (whether a retune is needed, whether a demod ID is valid, etc.)
/// are made in RadioService. The hub only translates and routes.
/// </summary>
[Authorize]
public class RadioHub : Hub<IRadioClient>
{
    private readonly RadioService _radio;
    private readonly ILogger<RadioHub> _log;

    public RadioHub(RadioService radio, ILogger<RadioHub> log)
    {
        _radio = radio;
        _log = log;
    }

    // ── Connection lifecycle ──────────────────────────────────────────────────

    /// <summary>
    /// Bootstraps a new client with the current device state and device list.
    /// State is always safe to send; ListDevices touches the API so it's guarded.
    /// </summary>
    public override async Task OnConnectedAsync()
    {
        await base.OnConnectedAsync();
        await Clients.Caller.DeviceState(_radio.GetState());

        try
        {
            await Clients.Caller.DeviceList(_radio.ListDevices());
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "ListDevices failed during OnConnectedAsync — pushing empty list");
            await Clients.Caller.DeviceList([]);
        }
    }

    // ── Device management ─────────────────────────────────────────────────────

    /// <summary>
    /// Re-enumerates connected SDR hardware and broadcasts the updated list to all clients.
    /// Returns the list to the caller as well so they can act on it immediately.
    /// </summary>
    public async Task<DeviceInfo[]> ListDevices()
    {
        try
        {
            var devices = _radio.ListDevices();
            await Clients.All.DeviceList(devices);
            return devices;
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "ListDevices failed");
            await Clients.Caller.DeviceList([]);
            return [];
        }
    }

    /// <summary>
    /// Opens a radio (by the id ListDevices gave) and starts streaming, then broadcasts the new state. A failure is reported to the
    /// caller with a plain message; the state is still broadcast so clients show what is actually true.
    /// </summary>
    [Authorize(Roles = Roles.Owner)]   // the radio is shared: choosing it and its gain, antenna and so on is the owner's
    public async Task Connect(ConnectCmd cmd)
    {
        try { await Do(() => _radio.Connect(cmd), "Connect", true); }
        finally { await BroadcastStateAndDevices(); }
    }

    [Authorize(Roles = Roles.Owner)]
    public async Task Disconnect()
    {
        _radio.Disconnect();
        await BroadcastStateAndDevices();
    }

    // ── Radio settings ────────────────────────────────────────────────────────

    /// <summary>
    /// Moves the radio's center frequency, shifting the whole captured span for everyone listening. Allowed for owners and for
    /// viewers given "may retune the radio". Moving a demodulator inside the current span needs no such permission.
    /// </summary>
    [Authorize(Policy = AuthSetup.TunePolicy)]
    public Task SetHwCenter(SetHwCenterCmd cmd) => Change(() => _radio.SetHwCenter(cmd.Hz), "SetHwCenter");

    /// <summary>Changes the span width (one of the rates the radio lists). Same permission as SetHwCenter.</summary>
    [Authorize(Policy = AuthSetup.TunePolicy)]
    public Task SetSampleRate(SetSampleRateCmd cmd) => Change(() => _radio.SetSampleRate(cmd.Sps), "SetSampleRate");

    [Authorize(Roles = Roles.Owner)]
    public Task SetGainStage(SetGainStageCmd cmd) => Change(() => _radio.SetGainStage(cmd.Stage, cmd.Value), "SetGainStage");

    [Authorize(Roles = Roles.Owner)]
    public Task SetAgc(SetAgcCmd cmd) => Change(() => _radio.SetAgc(cmd.Enabled), "SetAgc");

    /// <summary>Sets an antenna, bias-T, notch or other option the connected radio lists.</summary>
    [Authorize(Roles = Roles.Owner)]
    public Task SetOption(SetOptionCmd cmd) => Change(() => _radio.SetOption(cmd.Id, cmd.Value), "SetOption");

    // ── Demodulator lifecycle ─────────────────────────────────────────────────

    /// <summary>
    /// Creates a demodulator and returns its id. If the frequency is outside the current span the radio would have to be retuned,
    /// which only owners and people allowed to retune may do; everyone else gets a clear error instead.
    /// </summary>
    public async Task<string?> CreateDemod(CreateDemodCmd cmd)
    {
        string? id = null;
        await Change(() => id = _radio.CreateDemod(cmd, AuthSetup.CanTune(Context.User!)), "CreateDemod");
        return id;
    }

    public Task UpdateDemod(UpdateDemodCmd cmd) =>
        Change(() => _radio.UpdateDemod(cmd, AuthSetup.CanTune(Context.User!)), "UpdateDemod");

    /// <summary>
    /// Destroys a demodulator and frees its DSP resources.
    /// Any clients currently streaming audio from this demod will stop receiving frames.
    /// </summary>
    public async Task DestroyDemod(DestroyDemodCmd cmd)
    {
        try
        {
            _radio.DestroyDemod(cmd.Id);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "DestroyDemod failed (Id={Id})", cmd.Id);
        }

        await Clients.All.DeviceState(_radio.GetState());
    }

    /// <summary>
    /// Destroys all active demodulators in one call.
    /// Useful for administrative cleanup when demods have been left lingering
    /// by disconnected clients, or to reset to a clean state before reconnecting.
    /// </summary>
    [Authorize(Roles = Roles.Owner)]   // the tuner is shared: viewers listen, owners tune
    public async Task DestroyAllDemods()
    {
        try
        {
            _radio.DestroyAllDemods();
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "DestroyAllDemods failed");
        }

        await Clients.All.DeviceState(_radio.GetState());
    }

    /// <summary>
    /// Updates squelch settings for a specific demodulator.
    /// </summary>
    public async Task SetSquelch(SetSquelchCmd cmd)
    {
        try
        {
            _radio.SetSquelch(cmd.DemodId, cmd.Db, cmd.Enabled);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "SetSquelch failed (DemodId={Id})", cmd.DemodId);
        }

        await Clients.All.DeviceState(_radio.GetState());
    }

    // ── Streaming ─────────────────────────────────────────────────────────────

    /// <summary>
    /// Server-to-client stream of waterfall lines covering the full hardware span.
    /// Each line carries the FFT magnitude bins plus a sequence number so the client
    /// can detect dropped frames and align waterfall lines with audio chunks.
    ///
    /// The client is responsible for all view-layer concerns: zoom, pan, frequency
    /// axis labeling. The server always pushes the full span at full resolution.
    ///
    /// Cancellation (client disconnect or explicit cancel) cleanly unsubscribes
    /// from the waterfall event without affecting other subscribers.
    /// </summary>
    public async IAsyncEnumerable<WaterfallLine> StreamWaterfall(
        [EnumeratorCancellation] CancellationToken ct)
    {
        var channel = Channel.CreateUnbounded<WaterfallLine>(
            new UnboundedChannelOptions { SingleWriter = true });

        void OnLine(float[] bins, int seq) =>
            channel.Writer.TryWrite(new WaterfallLine(bins, seq));

        _radio.WaterfallLineReady += OnLine;
        try
        {
            await foreach (var line in channel.Reader.ReadAllAsync(ct))
                yield return line;
        }
        finally
        {
            _radio.WaterfallLineReady -= OnLine;
        }
    }

    /// <summary>
    /// Server-to-client stream of encoded audio for a specific demodulator.
    /// The caller must supply the ID of an existing demodulator; if the demod
    /// is destroyed while this stream is active, the stream completes naturally.
    ///
    /// Audio is only decoded while at least one client is subscribed — the service
    /// gates the demod's DSP work to avoid burning CPU for silent channels.
    /// </summary>
    public async IAsyncEnumerable<DemodAudio> StreamAudio(
        StreamAudioCmd cmd,
        [EnumeratorCancellation] CancellationToken ct)
    {
        var channel = Channel.CreateUnbounded<DemodAudio>(
            new UnboundedChannelOptions { SingleWriter = true });

        void OnAudio(string demodId, byte[] pcm)
        {
            if (demodId == cmd.DemodId)
                channel.Writer.TryWrite(new DemodAudio(demodId, pcm));
        }

        _radio.AudioReady += OnAudio;
        _radio.SetAudioEnabled(cmd.DemodId, true);
        try
        {
            await foreach (var chunk in channel.Reader.ReadAllAsync(ct))
                yield return chunk;
        }
        finally
        {
            _radio.AudioReady -= OnAudio;
            _radio.SetAudioEnabled(cmd.DemodId, false);
        }
    }

    // ── Private helpers ───────────────────────────────────────────────────────

    /// <summary>
    /// Broadcasts both device state and the current device list to all clients.
    /// Used after Connect/Disconnect where both may have changed simultaneously.
    /// ListDevices is guarded separately so a failure there doesn't suppress the state push.
    /// </summary>
    /// <summary>Runs a change, then tells everyone the state. A refusal reaches the caller as a plain message.</summary>
    private async Task Change(Action change, string what)
    {
        try { await Do(change, what, false); }
        finally { await Clients.All.DeviceState(_radio.GetState()); }
    }

    private Task Do(Action change, string what, bool alwaysTell)
    {
        try { change(); }
        catch (HubException) { throw; }
        catch (Exception ex) when (ex is InvalidOperationException or ArgumentException)
        {
            _log.LogWarning("{What}: {Message}", what, ex.Message);
            throw new HubException(ex.Message.Split(" (Parameter")[0]);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "{What} failed", what);
            throw new HubException(alwaysTell ? $"The radio could not be opened: {ex.Message}" : $"That change failed: {ex.Message}");
        }
        return Task.CompletedTask;
    }

    private async Task BroadcastStateAndDevices()
    {
        await Clients.All.DeviceState(_radio.GetState());

        try
        {
            await Clients.All.DeviceList(_radio.ListDevices());
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "ListDevices failed during broadcast — skipping device list update");
        }
    }
}