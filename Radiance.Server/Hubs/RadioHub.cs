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
    /// Selects and initializes a device, then broadcasts the new state.
    /// On failure the state is still broadcast so clients reflect the (unchanged) reality.
    /// </summary>
    [Authorize(Roles = Roles.Owner)]   // the tuner is shared: viewers listen, owners tune
    public async Task Connect(ConnectCmd cmd)
    {
        try
        {
            _radio.Connect(cmd);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Connect failed for serial '{Serial}'", cmd.Serial);
        }

        await BroadcastStateAndDevices();
    }

    /// <summary>
    /// Stops streaming and releases the device, then broadcasts the new state.
    /// </summary>
    [Authorize(Roles = Roles.Owner)]   // the tuner is shared: viewers listen, owners tune
    public async Task Disconnect()
    {
        _radio.Disconnect();
        await BroadcastStateAndDevices();
    }

    // ── Hardware configuration ────────────────────────────────────────────────

    /// <summary>
    /// Retunes the hardware LO to a new center frequency.
    /// This shifts the entire captured span — all active demodulators will
    /// be validated against the new span and removed if they fall outside it.
    /// Only call this when you genuinely need to move outside the current span;
    /// repositioning a demodulator within the span uses UpdateDemod instead.
    /// </summary>
    [Authorize(Roles = Roles.Owner)]   // the tuner is shared: viewers listen, owners tune
    public async Task SetHwCenter(SetHwCenterCmd cmd)
    {
        try
        {
            _radio.SetHwCenter(cmd.Hz);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "SetHwCenter failed (Hz={Hz})", cmd.Hz);
        }

        await Clients.All.DeviceState(_radio.GetState());
    }

    /// <summary>
    /// Changes the hardware sample rate, which also changes the span width.
    /// Active demodulators outside the new span are removed.
    /// </summary>
    [Authorize(Roles = Roles.Owner)]   // the tuner is shared: viewers listen, owners tune
    public async Task SetSampleRate(SetSampleRateCmd cmd)
    {
        try
        {
            _radio.SetSampleRate(cmd.Sps);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "SetSampleRate failed (Sps={Sps})", cmd.Sps);
        }

        await Clients.All.DeviceState(_radio.GetState());
    }

    /// <summary>
    /// Adjusts hardware gain. When AGC is disabled, Db is passed to the service
    /// which converts it to the appropriate LNA state for the connected hardware.
    /// </summary>
    [Authorize(Roles = Roles.Owner)]   // the tuner is shared: viewers listen, owners tune
    public async Task SetGain(SetGainCmd cmd)
    {
        try
        {
            _radio.SetGain(cmd);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "SetGain failed");
        }

        await Clients.All.DeviceState(_radio.GetState());
    }

    /// <summary>Selects the physical antenna port on the hardware.</summary>
    [Authorize(Roles = Roles.Owner)]   // the tuner is shared: viewers listen, owners tune
    public async Task SetAntenna(SetAntennaCmd cmd)
    {
        try
        {
            _radio.SetAntenna((int)cmd.Port);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "SetAntenna failed (Port={Port})", cmd.Port);
        }

        await Clients.All.DeviceState(_radio.GetState());
    }

    // ── Demodulator lifecycle ─────────────────────────────────────────────────

    /// <summary>
    /// Creates a new demodulator at the requested frequency.
    /// If the frequency falls outside the current hardware span, the service
    /// will retune the hardware LO first.
    /// Returns the assigned demodulator ID, or null on failure.
    /// All clients receive the updated device state (which includes the new demod).
    /// </summary>
    public async Task<string?> CreateDemod(CreateDemodCmd cmd)
    {
        string? id = null;
        try
        {
            id = _radio.CreateDemod(cmd);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "CreateDemod failed (FrequencyHz={Hz})", cmd.FrequencyHz);
        }

        await Clients.All.DeviceState(_radio.GetState());
        return id;
    }

    /// <summary>
    /// Updates an existing demodulator's frequency, mode, or filter.
    /// If the new frequency is outside the current span, the hardware is retuned.
    /// </summary>
    public async Task UpdateDemod(UpdateDemodCmd cmd)
    {
        try
        {
            _radio.UpdateDemod(cmd);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "UpdateDemod failed (Id={Id})", cmd.Id);
        }

        await Clients.All.DeviceState(_radio.GetState());
    }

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