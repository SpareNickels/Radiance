using Microsoft.AspNetCore.SignalR;
using Radiance.Server.Hubs;
using Radiance.Shared;
using Radiance.Shared.Settings;

namespace Radiance.Server.Services;

/// <summary>
/// Sends the radio's state to everyone, leaving its location out of what guests get when the server is set that way. Every
/// connection belongs to exactly one of the two groups.
/// </summary>
public static class StateBroadcast
{
    public const string Guests = "guests";
    public const string SignedIn = "signed-in";

    public static DeviceState WithoutLocation(DeviceState s) =>
        s.Profile is null ? s : s with { Profile = s.Profile with { Place = null, Grid = null } };

    public static async Task Tell(IHubClients<IRadioClient> clients, DeviceState state, ServerSettings rules)
    {
        if (!rules.LocationNeedsSignIn || state.Profile is null or { Place: null, Grid: null }) { await clients.All.DeviceState(state); return; }
        await clients.Group(SignedIn).DeviceState(state);
        await clients.Group(Guests).DeviceState(WithoutLocation(state));
    }
}
