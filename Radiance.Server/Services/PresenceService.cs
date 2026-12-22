using Microsoft.AspNetCore.SignalR;
using Radiance.Server.Hubs;
using Radiance.Shared;

namespace Radiance.Server.Services;

/// <summary>
/// Who is connected and what each is listening to. Only owners are told: they are in the <see cref="Owners"/> group, which gets
/// the whole list again after every change.
/// </summary>
public class PresenceService(IHubContext<RadioHub, IRadioClient> hub)
{
    public const string Owners = "owners";

    private sealed record Seat(PresenceEntry Entry, Action Abort, List<string> Listening);
    private readonly Dictionary<string, Seat> _seats = new();
    private readonly object _lock = new();

    public void Join(PresenceEntry entry, Action abort)
    {
        lock (_lock) _seats[entry.ConnectionId] = new Seat(entry, abort, []);
        Tell();
    }

    public void Leave(string connectionId)
    {
        lock (_lock) _seats.Remove(connectionId);
        Tell();
    }

    /// <summary>One more (or one fewer) audio stream of a demodulator on this connection.</summary>
    public void Listening(string connectionId, string demodId, bool started)
    {
        lock (_lock)
        {
            if (!_seats.TryGetValue(connectionId, out var seat)) return;   // already gone
            if (started) seat.Listening.Add(demodId); else seat.Listening.Remove(demodId);
        }
        Tell();
    }

    public PresenceEntry[] List()
    {
        lock (_lock)
            return _seats.Values.Select(s => s.Entry with { Listening = s.Listening.Distinct().ToArray() }).OrderBy(e => e.Since).ToArray();
    }

    /// <summary>
    /// Ends one connection. This is a disconnect and not a ban: to keep someone out, disable their account or turn guests off.
    /// </summary>
    public async Task<bool> Remove(string connectionId)
    {
        Seat? seat;
        lock (_lock) _seats.TryGetValue(connectionId, out seat);
        if (seat is null) return false;
        await hub.Clients.Client(connectionId).Removed();
        // A moment for the message to arrive; the connection is closed whether or not the page listens.
        _ = Task.Delay(500).ContinueWith(_ => seat.Abort(), TaskScheduler.Default);
        return true;
    }

    private void Tell() => _ = hub.Clients.Group(Owners).Presence(List());

    /// <summary>A short name for the device, from what the browser says about itself.</summary>
    public static string DeviceName(string userAgent)
    {
        bool Has(string s) => userAgent.Contains(s, StringComparison.OrdinalIgnoreCase);
        var system = Has("iPhone") ? "iPhone" : Has("iPad") ? "iPad" : Has("Android") ? "Android" : Has("Windows") ? "Windows"
            : Has("Mac OS") ? "Mac" : Has("Linux") ? "Linux" : "Unknown device";
        var browser = Has("Edg") ? "Edge" : Has("Firefox") || Has("FxiOS") ? "Firefox" : Has("Chrome") || Has("CriOS") ? "Chrome"
            : Has("Safari") ? "Safari" : "";
        return browser.Length > 0 ? $"{system}, {browser}" : system;
    }
}
