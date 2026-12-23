using Radiance.Shared.Settings;
using System.Security.Claims;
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
    private readonly PresenceService _presence;

    private readonly ControlDesk _controls;

    private readonly ServerSettingsFile _settings;

    public RadioHub(RadioService radio, PresenceService presence, ControlDesk controls, ILogger<RadioHub> log, ServerSettingsFile settings)
    {
        _radio = radio;
        _controls = controls;
        _presence = presence;
        _log = log;
        _settings = settings;
    }

    // ── Connection lifecycle ──────────────────────────────────────────────────

    /// <summary>
    /// Bootstraps a new client with the current device state and device list.
    /// State is always safe to send; ListDevices touches the API so it's guarded.
    /// </summary>
    public override async Task OnConnectedAsync()
    {
        await base.OnConnectedAsync();

        var user = Context.User!;
        var http = Context.GetHttpContext();
        var owner = user.IsInRole(Roles.Owner);
        var context = Context;
        if (owner) await Groups.AddToGroupAsync(Context.ConnectionId, PresenceService.Owners);
        _presence.Join(new PresenceEntry(
            Context.ConnectionId, user.Identity?.Name ?? "Someone", owner ? Roles.Owner : Roles.Viewer,
            user.FindFirstValue(ClaimTypes.NameIdentifier) == AuthSetup.GuestId, AuthSetup.CanTune(user),
            http is not null && LocalRequest.Is(http), PresenceService.DeviceName(http?.Request.Headers.UserAgent.ToString() ?? ""),
            DateTimeOffset.UtcNow, []), context.Abort);

        var account = user.FindFirstValue(ClaimTypes.NameIdentifier) ?? "";
        var device = http?.Request.Query["device"].ToString() is { Length: > 0 and <= 64 } d ? d : Context.ConnectionId;
        _controls.Join(Context.ConnectionId, new ControlSeat(
            $"{account}|{device}", account, user.Identity?.Name ?? "Someone",
            PresenceService.DeviceName(http?.Request.Headers.UserAgent.ToString() ?? ""),
            owner ? ControlLevel.Owner : AuthSetup.CanTune(user) ? ControlLevel.Operator : ControlLevel.Listener,
            http is not null && LocalRequest.Is(http)));
        await Clients.Caller.Controls(_controls.For(Context.ConnectionId));

        var guest = user.FindFirstValue(ClaimTypes.NameIdentifier) == AuthSetup.GuestId;
        await Groups.AddToGroupAsync(Context.ConnectionId, guest ? StateBroadcast.Guests : StateBroadcast.SignedIn);
        var state = _radio.GetState();
        await Clients.Caller.DeviceState(guest && _settings.Current.LocationNeedsSignIn ? StateBroadcast.WithoutLocation(state) : state);

        try
        {
            await Clients.Caller.DeviceList(_radio.ListDevices());
            await Clients.Caller.RadioDrivers(_radio.DriverStatuses());
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "ListDevices failed during OnConnectedAsync — pushing empty list");
            await Clients.Caller.DeviceList([]);
        }
    }

    /// <summary>Guests are all one account, so each guest connection is its own maker.</summary>
    private DemodCaller Caller()
    {
        var u = Context.User!;
        var id = u.FindFirstValue(ClaimTypes.NameIdentifier) ?? "";
        if (id == AuthSetup.GuestId) id = $"{AuthSetup.GuestId}:{Context.ConnectionId}";
        return new DemodCaller(id, u.Identity?.Name ?? "Someone", u.IsInRole(Roles.Owner));
    }

    /// <summary>Who is connected, for a screen that has just opened. Changes after that are pushed.</summary>
    [Authorize(Roles = Roles.Owner)]
    public PresenceEntry[] GetPresence() => _presence.List();

    [Authorize(Roles = Roles.Owner)]
    public async Task RemoveConnection(string connectionId)
    {
        if (!await _presence.Remove(connectionId)) throw new HubException("They have already left.");
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        _presence.Leave(Context.ConnectionId);
        _controls.Leave(Context.ConnectionId);
        // A guest who comes back is a new maker, so their channels would be left for only an owner to remove.
        if (Caller().Id.StartsWith($"{AuthSetup.GuestId}:") && _radio.DestroyDemodsOf(Caller().Id))
            await StateBroadcast.Tell(Clients, _radio.GetState(), _settings.Current);
        await base.OnDisconnectedAsync(exception);
    }

    // ── Controls ──────────────────────────────────────────────────────────────
    // One device at a time may move the shared radio and change its settings. See ControlDesk.

    public void TakeControls() => Controls(() => _controls.Take(Context.ConnectionId));
    public void ReleaseControls() => Controls(() => _controls.Release(Context.ConnectionId));
    public void RequestControls() => Controls(() => _controls.Request(Context.ConnectionId));
    public void CancelRequest() => Controls(() => _controls.CancelRequest(Context.ConnectionId));
    public void AnswerRequest(bool allow) => Controls(() => _controls.Answer(Context.ConnectionId, allow));
    public void ControlActivity() => Controls(() => _controls.Activity(Context.ConnectionId));

    [Authorize(Roles = Roles.Owner)]
    public void GiveControls(string connectionId, int? minutes) => Controls(() => _controls.Give(Context.ConnectionId, connectionId, minutes));

    private static void Controls(Action what)
    {
        try { what(); }
        catch (InvalidOperationException ex) { throw new HubException(ex.Message); }
    }

    /// <summary>Takes the controls if they are free; refuses if this device may not move the radio.</summary>
    private void RequireControls()
    {
        if (_controls.Move(Context.ConnectionId) is { } why) throw new HubException(why);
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
            await Clients.All.RadioDrivers(_radio.DriverStatuses());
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
        RequireControls();
        try { await Do(() => _radio.Connect(cmd), "Connect", true); }
        finally { await BroadcastStateAndDevices(); }
    }

    [Authorize(Roles = Roles.Owner)]
    public async Task Disconnect()
    {
        RequireControls();
        _radio.Disconnect();
        _controls.Clear();
        await BroadcastStateAndDevices();
    }

    // ── Radio settings ────────────────────────────────────────────────────────

    /// <summary>
    /// Moves the radio's center frequency, shifting the whole captured span for everyone listening. Like every change to the
    /// shared radio, only the device at the controls may. Moving a demodulator inside the current span needs no such thing.
    /// </summary>
    public Task SetHwCenter(SetHwCenterCmd cmd) => Settings(() => _radio.SetHwCenter(cmd.Hz), "SetHwCenter");

    /// <summary>Changes the span width (one of the rates the radio lists).</summary>
    public Task SetSampleRate(SetSampleRateCmd cmd) => Settings(() => _radio.SetSampleRate(cmd.Sps), "SetSampleRate");

    [Authorize(Roles = Roles.Owner)]
    public Task SetGainStage(SetGainStageCmd cmd) => Settings(() => _radio.SetGainStage(cmd.Stage, cmd.Value), "SetGainStage");

    [Authorize(Roles = Roles.Owner)]
    public Task SetAgc(SetAgcCmd cmd) => Settings(() => _radio.SetAgc(cmd.Enabled), "SetAgc");

    /// <summary>Sets an antenna, bias-T, notch or other option the connected radio lists.</summary>
    [Authorize(Roles = Roles.Owner)]
    public Task SetOption(SetOptionCmd cmd) => Settings(() => _radio.SetOption(cmd.Id, cmd.Value), "SetOption");

    /// <summary>What the owner says about the connected radio. It can switch antennas, so it needs the controls too.</summary>
    [Authorize(Roles = Roles.Owner)]
    public async Task SaveRadioProfile(RadioProfile profile)
    {
        RequireControls();
        await Do(() => _radio.SaveProfile(profile), "SaveRadioProfile", false);
        await BroadcastStateAndDevices();
    }

    private Task Settings(Action change, string what)
    {
        RequireControls();
        return Change(change, what);
    }

    // ── Demodulator lifecycle ─────────────────────────────────────────────────

    /// <summary>
    /// Creates a demodulator and returns its id. If the frequency is outside the current span the radio would have to be retuned,
    /// which only the device at the controls may do; any other gets a clear error instead.
    /// </summary>
    public async Task<string?> CreateDemod(CreateDemodCmd cmd)
    {
        string? id = null;
        await Change(() => id = _radio.CreateDemod(cmd, RequireControls, Caller()), "CreateDemod");
        return id;
    }

    public Task UpdateDemod(UpdateDemodCmd cmd) =>
        Change(() => _radio.UpdateDemod(cmd, RequireControls, Caller()), "UpdateDemod");

    /// <summary>
    /// Destroys a demodulator and frees its DSP resources.
    /// Any clients currently streaming audio from this demod will stop receiving frames.
    /// </summary>
    public Task DestroyDemod(DestroyDemodCmd cmd) => Change(() => _radio.DestroyDemod(cmd.Id, Caller()), "DestroyDemod");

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

        await StateBroadcast.Tell(Clients, _radio.GetState(), _settings.Current);
    }

    /// <summary>
    /// Updates squelch settings for a specific demodulator.
    /// </summary>
    public Task SetSquelch(SetSquelchCmd cmd) => Change(() => _radio.SetSquelch(cmd.DemodId, cmd.Db, cmd.Enabled, Caller()), "SetSquelch");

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
        var connectionId = Context.ConnectionId;
        _presence.Listening(connectionId, cmd.DemodId, true);
        try
        {
            await foreach (var chunk in channel.Reader.ReadAllAsync(ct))
                yield return chunk;
        }
        finally
        {
            _radio.AudioReady -= OnAudio;
            _radio.SetAudioEnabled(cmd.DemodId, false);
            _presence.Listening(connectionId, cmd.DemodId, false);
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
        finally { await StateBroadcast.Tell(Clients, _radio.GetState(), _settings.Current); }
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
        await StateBroadcast.Tell(Clients, _radio.GetState(), _settings.Current);

        try
        {
            await Clients.All.DeviceList(_radio.ListDevices());
            await Clients.All.RadioDrivers(_radio.DriverStatuses());
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "ListDevices failed during broadcast — skipping device list update");
        }
    }
}