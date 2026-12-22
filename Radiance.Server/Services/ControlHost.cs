using Microsoft.AspNetCore.SignalR;
using Radiance.Server.Hubs;
using Radiance.Shared;

namespace Radiance.Server.Services;

/// <summary>Tells every connection how the controls stand, and once a second moves along whatever waits on the clock.</summary>
public class ControlHost(ControlDesk desk, RadioService radio, IHubContext<RadioHub, IRadioClient> hub, ILogger<ControlHost> log)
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
                    var gone = radio.DropUncovered(DateTimeOffset.UtcNow);
                    if (gone.Count == 0) continue;
                    foreach (var (id, hz) in gone) await hub.Clients.All.DemodDropped(id, hz);
                    await hub.Clients.All.DeviceState(radio.GetState());
                }
                catch (Exception ex) { log.LogWarning(ex, "Keeping the controls up to date failed."); }
            }
        }
        catch (OperationCanceledException) { }
        finally { desk.Changed -= Tell; }
    }

    private void Tell()
    {
        foreach (var id in desk.Connections()) _ = hub.Clients.Client(id).Controls(desk.For(id));
    }
}
