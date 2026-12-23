using System.Net;
using Radiance.Shared.Settings;

namespace Radiance.Server.Auth;

/// <summary>
/// Is this request from the person sitting at the computer that runs Radiance? Those requests are the owner and need no
/// login. A tunnel or proxy on the same machine (Tailscale serve, Cloudflare Tunnel) also connects from 127.0.0.1, so a
/// loopback address alone is not enough: the request must also name a local address and carry no proxy headers.
/// </summary>
public static class LocalRequest
{
    const string Key = "radiance.local";
    const string Here = "radiance.here";

    static readonly string[] ProxyHeaders =
        ["X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto", "Forwarded", "X-Real-IP", "CF-Connecting-IP", "CF-Ray", "Tailscale-User-Login"];

    /// <summary>Decide once, first thing, before forwarded headers are applied and removed.</summary>
    public static void Mark(HttpContext ctx)
    {
        var here = Compute(ctx);
        ctx.Items[Here] = here;
        ctx.Items[Key] = here && ctx.RequestServices?.GetService<ServerSettingsFile>()?.Current.RequireSignInHere != true;
    }

    /// <summary>Made from the server computer, whether or not that alone makes it trusted.</summary>
    public static bool SameComputer(HttpContext ctx) => ctx.Items[Here] is true;

    public static bool Is(HttpContext ctx) => ctx.Items[Key] is true;

    static bool Compute(HttpContext ctx)
    {
        var ip = ctx.Connection.RemoteIpAddress;
        if (ip is null) return false;
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        if (!IPAddress.IsLoopback(ip)) return false;
        foreach (var h in ProxyHeaders) if (ctx.Request.Headers.ContainsKey(h)) return false;
        var host = ctx.Request.Host.Host;
        return host is "localhost" or "127.0.0.1" or "[::1]" or "::1" || host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase);
    }
}
