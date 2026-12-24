using Microsoft.AspNetCore.SignalR;
using Radiance.Server.Hubs;
using Radiance.Shared;
using Radiance.Shared.Settings;
using System.Text.Json;

namespace Radiance.Server.Services;

/// <summary>Tells every connection how the controls stand, and once a second moves along whatever waits on the clock.</summary>
public class ControlHost(ControlDesk desk, RadioService radio, IHubContext<RadioHub, IRadioClient> hub, ILogger<ControlHost> log,
    ServerSettingsFile settings, IConfiguration config, IWebHostEnvironment env)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        desk.Changed += Tell;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        try
        {
            while (await timer.WaitForNextTickAsync(stop))
            {
                try
                {
                    desk.Tick();
                    if (radio.ApplyProfile())
                    {
                        await StateBroadcast.Tell(hub.Clients, radio.GetState(), settings.Current);
                        await hub.Clients.All.DeviceList(radio.ListDevices());
                    }
                    var gone = radio.DropUncovered(DateTimeOffset.UtcNow);
                    if (gone.Count == 0) continue;
                    foreach (var (id, hz) in gone) await hub.Clients.All.DemodDropped(id, hz);
                    await StateBroadcast.Tell(hub.Clients, radio.GetState(), settings.Current);
                }
                catch (Exception ex) { log.LogWarning(ex, "Keeping the controls up to date failed."); }
            }
        }
        catch (OperationCanceledException) { }
        finally { desk.Changed -= Tell; }
    }

    private (string, string)? _asking;

    private void NoteRequest()
    {
        var asking = desk.AskingAnOwner();
        if (asking == _asking) return;
        _asking = asking;
        if (asking is not { } who) return;
        try
        {
            var path = Path.Combine(DataFolder.Resolve(config, env), ControlRequestNote.FileName);
            File.WriteAllText(path, JsonSerializer.Serialize(new ControlRequestNote(who.Name, who.Device, DateTimeOffset.UtcNow)));
        }
        catch (IOException ex) { log.LogDebug(ex, "Could not leave the note about a control request."); }
    }

    private void Tell()
    {
        NoteRequest();
        foreach (var id in desk.Connections()) _ = hub.Clients.Client(id).Controls(desk.For(id));
    }
}
