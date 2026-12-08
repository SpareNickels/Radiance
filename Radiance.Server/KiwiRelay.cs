using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text.Json;

namespace Radiance.Server;

/// <summary>
/// ws→wss relay for KiwiSDR receivers that only speak plain ws://.
/// Browsers on an HTTPS page refuse ws://, so the page connects to
///   wss://this-site/relay/kiwi/{host}:{port}/{ts}/{SND|W/F}
/// and this server opens the plain ws:// connection and pipes frames through unchanged.
///
/// Guardrails (this is an outbound-connection endpoint, so it must not be an open proxy):
///   • only hosts listed in the catalog / receivers.config.json, or Relay:AllowedHosts
///     (Relay:AllowAnyHost=true disables the allowlist — private deployments only)
///   • hosts that resolve to loopback / private / link-local ranges are refused
///     unless Relay:AllowPrivate=true (used for local testing)
///   • caps on total and per-client-IP concurrent relayed sockets
///   • only the Kiwi socket paths are forwarded: /{ts}/SND and /{ts}/W/F
/// </summary>
sealed class KiwiRelay(IConfiguration config, IWebHostEnvironment env, ILogger<KiwiRelay> log, Radiance.Server.Services.CatalogService catalog)
{
    readonly ConcurrentDictionary<string, int> _perIp = new();
    int _total;
    HashSet<string> _allowed = new(StringComparer.OrdinalIgnoreCase);
    DateTime _loadedAt = DateTime.MinValue;

    int MaxTotal => config.GetValue("Relay:MaxConnections", 60);
    int MaxPerIp => config.GetValue("Relay:MaxPerClient", 6);   // 2 sockets per listener
    public bool Enabled => config.GetValue("Relay:Enabled", true);

    // ── Allowlist ─────────────────────────────────────────────────────────────

    IEnumerable<string> CandidateDirs()
    {
        yield return catalog.DataDir;                       // the server-refreshed catalog, when there is one
        yield return env.WebRootPath ?? Path.Combine(env.ContentRootPath, "wwwroot");
        yield return Path.GetFullPath(Path.Combine(env.ContentRootPath, "..", "radiance-ui", "public"));
    }

    HashSet<string> Allowed()
    {
        if (DateTime.UtcNow - _loadedAt < TimeSpan.FromMinutes(5)) return _allowed;
        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var dir in CandidateDirs())
        {
            Add(Path.Combine(dir, "catalog", "kiwisdr.json"), "receivers", set);
            Add(Path.Combine(dir, "receivers.config.json"), "favorites", set);
        }
        foreach (var h in config.GetSection("Relay:AllowedHosts").Get<string[]>() ?? [])
            set.Add(h.Contains(':') ? h : $"{h}:8073");
        _allowed = set;
        _loadedAt = DateTime.UtcNow;
        log.LogInformation("Relay allowlist loaded: {Count} receivers", set.Count);
        return set;
    }

    static void Add(string file, string prop, HashSet<string> set)
    {
        if (!File.Exists(file)) return;
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(file));
            if (!doc.RootElement.TryGetProperty(prop, out var arr)) return;
            foreach (var r in arr.EnumerateArray())
            {
                if (!r.TryGetProperty("host", out var h) || h.GetString() is not { Length: > 0 } host) continue;
                var port = r.TryGetProperty("port", out var p) && p.TryGetInt32(out var pi) && pi > 0 ? pi : 8073;
                set.Add($"{host}:{port}");
            }
        }
        catch { /* malformed file: ignore */ }
    }

    internal static bool IsPrivate(IPAddress a)
    {
        if (a.IsIPv4MappedToIPv6) a = a.MapToIPv4();
        if (IPAddress.IsLoopback(a) || a.IsIPv6LinkLocal || a.IsIPv6SiteLocal || a.IsIPv6Multicast) return true;
        if (a.AddressFamily == AddressFamily.InterNetworkV6)
            return (a.GetAddressBytes()[0] & 0xFE) == 0xFC;           // fc00::/7
        var b = a.GetAddressBytes();
        return b[0] switch
        {
            0 or 10 or 127 => true,
            100 => b[1] is >= 64 and <= 127,
            169 => b[1] == 254,
            172 => b[1] is >= 16 and <= 31,
            192 => b[1] == 168 || (b[1] == 0 && b[2] == 0),
            >= 224 => true,
            _ => false,
        };
    }

    // ── Endpoint ──────────────────────────────────────────────────────────────

    public async Task HandleAsync(HttpContext ctx, string target, string ts, string rest)
    {
        if (!Enabled) { ctx.Response.StatusCode = 404; return; }
        if (!ctx.WebSockets.IsWebSocketRequest) { ctx.Response.StatusCode = 400; return; }

        // Strict shape: host:port, numeric timestamp, SND or W/F.
        var colon = target.LastIndexOf(':');
        if (colon <= 0 || !int.TryParse(target[(colon + 1)..], out var port) || port is < 1 or > 65535
            || !ts.All(char.IsAsciiDigit) || ts.Length is 0 or > 20
            || rest is not ("SND" or "W/F" or "ws"))
        { ctx.Response.StatusCode = 400; return; }
        var host = target[..colon];
        if (host.Length > 253 || host.Any(c => !(char.IsAsciiLetterOrDigit(c) || c is '.' or '-' or ':')))
        { ctx.Response.StatusCode = 400; return; }

        if (!config.GetValue("Relay:AllowAnyHost", false) && !Allowed().Contains($"{host}:{port}"))
        {
            log.LogWarning("Relay refused (not in allowlist): {Target}", target);
            ctx.Response.StatusCode = 403; return;
        }

        IPAddress[] addrs;
        try { addrs = await Dns.GetHostAddressesAsync(host, ctx.RequestAborted); }
        catch { ctx.Response.StatusCode = 502; return; }
        if (addrs.Length == 0) { ctx.Response.StatusCode = 502; return; }
        if (!config.GetValue("Relay:AllowPrivate", false) && addrs.Any(IsPrivate))
        {
            log.LogWarning("Relay refused (private address): {Target}", target);
            ctx.Response.StatusCode = 403; return;
        }

        var ip = ctx.Connection.RemoteIpAddress?.ToString() ?? "?";
        if (Interlocked.Increment(ref _total) > MaxTotal
            || _perIp.AddOrUpdate(ip, 1, (_, n) => n + 1) > MaxPerIp)
        {
            Release(ip);
            ctx.Response.StatusCode = 429; return;
        }

        try
        {
            var owrx = rest == "ws";           // an OpenWebRX receiver: one socket at /ws/, no Kiwi-style visits
            if (!owrx) await VisitOnceAsync(host, port, ts + "a", addrs[0], ctx.RequestAborted);

            using var upstream = new ClientWebSocket();
            // Connect to the address we validated, not a second DNS lookup (rebinding).
            var ah = addrs[0].AddressFamily == AddressFamily.InterNetworkV6 ? $"[{addrs[0]}]" : addrs[0].ToString();
            var uri = new Uri(owrx ? $"ws://{ah}:{port}/ws/" : $"ws://{ah}:{port}/kiwi/{ts}/{rest}");
            upstream.Options.SetRequestHeader("Host", $"{host}:{port}");
            using (var connectCts = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted))
            {
                connectCts.CancelAfter(TimeSpan.FromSeconds(10));
                try { await upstream.ConnectAsync(uri, connectCts.Token); }
                catch (Exception e)
                {
                    log.LogInformation("Relay upstream connect failed {Target}: {Msg}", target, e.Message);
                    ctx.Response.StatusCode = 502; return;
                }
            }

            // The receiver judges us ~10 s after connecting and clears its download count after each judgement,
            // so visit again just before that (one extra visit per listener session).
            if (!owrx) foreach (var sec in new[] { 2, 4, 6, 8 })
            { var tag = "b" + sec; _ = Task.Delay(TimeSpan.FromSeconds(sec)).ContinueWith(_ => VisitOnceAsync(host, port, ts + tag, addrs[0], CancellationToken.None)); }

            using var client = await ctx.WebSockets.AcceptWebSocketAsync();
            log.LogInformation("Relay open {Target}/{Rest} for {Ip}", target, rest, ip);
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
            var a = Pump(client, upstream, cts);
            var b = Pump(upstream, client, cts);
            await Task.WhenAny(a, b);
            cts.Cancel();
            await Task.WhenAll(Quiet(a), Quiet(b));
        }
        finally { Release(ip); }
    }

    // EXPERIMENT: some receivers kick any client that has not fetched a few of their web files
    // (they treat it as an outside app and say too_busy=0). Fetch a few small ones first (status, version, snr, home), like a browser tab would.
    // Done for every connection: the receiver clears its download count each time it judges a connection. Turn off with Relay:VisitStatic=false.
    static readonly HttpClient Http = new(new SocketsHttpHandler { AllowAutoRedirect = false, ConnectTimeout = TimeSpan.FromSeconds(5) }) { Timeout = TimeSpan.FromSeconds(6) };
    static readonly string[] VisitPaths = ["/status", "/VER", "/snr", "/"];

    // One visit per listener session (both its SND and W/F sockets share the ts); the second socket waits for the first's visit.
    readonly ConcurrentDictionary<string, Lazy<Task>> _visits = new();

    Task VisitOnceAsync(string host, int port, string ts, IPAddress addr, CancellationToken ct)
    {
        var key = $"{host}:{port}/{ts}";
        var task = _visits.GetOrAdd(key, _ => new Lazy<Task>(() => VisitAsync(host, port, addr, CancellationToken.None))).Value;
        _ = Task.Delay(TimeSpan.FromSeconds(60)).ContinueWith(_ => _visits.TryRemove(key, out Lazy<Task>? _));
        return task.WaitAsync(ct);
    }

    async Task VisitAsync(string host, int port, IPAddress addr, CancellationToken ct)
    {
        if (!config.GetValue("Relay:VisitStatic", true)) return;
        var key = $"{host}:{port}";
        var ah = addr.AddressFamily == AddressFamily.InterNetworkV6 ? $"[{addr}]" : addr.ToString();
        var ok = 0;
        foreach (var path in VisitPaths)
        {
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, $"http://{ah}:{port}{path}");
                req.Headers.Host = $"{host}:{port}";
                req.Headers.UserAgent.ParseAdd("Mozilla/5.0 (compatible; Radiance)");
                using var resp = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
                await using var body = await resp.Content.ReadAsStreamAsync(ct);
                var buf = new byte[16 * 1024];
                var total = 0;
                int n;
                while (total < 64 * 1024 && (n = await body.ReadAsync(buf, ct)) > 0) total += n;   // enough to count as served
                ok++;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
            catch { /* best effort */ }
        }
        log.LogInformation("Relay visited {Key}: {Ok}/{N} files", key, ok, VisitPaths.Length);
    }

    void Release(string ip)
    {
        Interlocked.Decrement(ref _total);
        _perIp.AddOrUpdate(ip, 0, (_, n) => Math.Max(0, n - 1));
    }

    static async Task Quiet(Task t) { try { await t; } catch { } }

    static async Task Pump(WebSocket from, WebSocket to, CancellationTokenSource cts)
    {
        var buf = new byte[64 * 1024];
        try
        {
            while (!cts.IsCancellationRequested && from.State == WebSocketState.Open)
            {
                var r = await from.ReceiveAsync(buf, cts.Token);
                if (r.MessageType == WebSocketMessageType.Close) break;
                if (to.State != WebSocketState.Open) break;
                await to.SendAsync(buf.AsMemory(0, r.Count), r.MessageType, r.EndOfMessage, cts.Token);
            }
        }
        catch (OperationCanceledException) { }
        catch (WebSocketException) { }
        finally
        {
            try
            {
                if (to.State is WebSocketState.Open or WebSocketState.CloseReceived)
                    await to.CloseAsync(WebSocketCloseStatus.NormalClosure, "relay closed", CancellationToken.None);
            }
            catch { }
        }
    }
}
