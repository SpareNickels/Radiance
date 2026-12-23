using Radiance.Shared.Settings;
using Radiance.Server.Radios;
using Microsoft.AspNetCore.StaticFiles;
using Radiance.Server.Auth;
using Radiance.Server;
using Radiance.Server.Hubs;
using Radiance.Server.Native;
using Radiance.Server.Services;
using System.Net.WebSockets;
using System.Text.Json;
using Yarp.ReverseProxy.Configuration;

// `Radiance.Server users …` manages people and sign-in from a terminal, then exits. It never starts the server.
if (args.Length > 0 && args[0] == "users") return AuthCli.Run(args[1..]);

var builder = WebApplication.CreateBuilder(args);

// ── Native SDRplay API ────────────────────────────────────────────────────────
// Load sdrplay_api.dll before any services start. Path is read from config
// (appsettings.json "SdrPlay:ApiPath") with a fallback inside SdrPlayLoader.
// Optional: a hosted instance (no SDRplay hardware/driver) still serves the Kiwi-only UI.
try { SdrPlayLoader.Load(builder.Configuration["SdrPlay:ApiPath"]); }
catch (Exception e) { Console.WriteLine($"SDRplay API unavailable ({e.Message}); local-hardware features disabled."); }

// ── Services ──────────────────────────────────────────────────────────────────
builder.AddRadianceAuth();
builder.Services.AddSignalR(o =>
{
    o.MaximumReceiveMessageSize = 1024 * 1024;
    o.EnableDetailedErrors = builder.Environment.IsDevelopment();

    // Waterfall lines arrive at up to 60 fps — buffer a small window so
    // a slow client doesn't cause the server-side channel to block the
    // DSP callback thread. Lines that overflow are dropped (acceptable —
    // the waterfall is a live display, not a recording).
    o.StreamBufferCapacity = 20;
}).AddJsonProtocol(o =>
{
    o.PayloadSerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
    o.PayloadSerializerOptions.PropertyNameCaseInsensitive = true;
    o.PayloadSerializerOptions.Converters.Add(
        new System.Text.Json.Serialization.JsonStringEnumConverter());
}); ;

// RadioService is a singleton — it owns the hardware session and DSP pipeline
// for the lifetime of the process.
// Each kind of radio is a backend; add one here and it shows up in the device list. The simulated radio is for trying things
// without hardware and is off unless "Radio:Simulated" is true.
builder.Services.AddSingleton<IRadioBackend, SdrPlayBackend>();
builder.Services.AddSingleton<IRadioBackend, RtlSdrBackend>();
if (builder.Configuration.GetValue<bool>("Radio:Simulated")) builder.Services.AddSingleton<IRadioBackend, SimulatedBackend>();
builder.Services.AddSingleton(sp => new RadioProfiles(Path.Combine(DataFolder.Resolve(builder.Configuration, builder.Environment), "radio-profiles.json")));
builder.Services.AddSingleton(sp => new KnownRadios(Path.Combine(DataFolder.Resolve(builder.Configuration, builder.Environment), "known-radios.json")));
builder.Services.AddSingleton<RadioService>();
builder.Services.AddSingleton<PresenceService>();
builder.Services.AddSingleton(sp => new ServerSettingsFile(DataFolder.Resolve(builder.Configuration, builder.Environment)));
builder.Services.AddSingleton(sp => new ControlDesk(TimeProvider.System, () => sp.GetRequiredService<ServerSettingsFile>().Current));
builder.Services.AddHostedService<ControlHost>();
builder.Services.AddSingleton<CatalogService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<CatalogService>());
builder.Services.AddSingleton<EibiService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<EibiService>());
builder.Services.AddSingleton<MufService>();
builder.Services.AddSingleton<KiwiRelay>();

// One origin: .NET owns the public port and proxies/serves the frontend itself, so no CORS.
var isDev = builder.Environment.IsDevelopment();
if (isDev)
{
    var vite = $"http://127.0.0.1:{ViteDevServer.PortOf(builder.Configuration)}";
    builder.Services.AddHostedService<ViteDevServer>();
    builder.Services.AddReverseProxy().LoadFromMemory(
        [new RouteConfig { RouteId = "frontend", ClusterId = "vite", Order = 1000,
            Match = new RouteMatch { Path = "{**catch-all}" } }],
        [new ClusterConfig { ClusterId = "vite",
            Destinations = new Dictionary<string, DestinationConfig> { ["vite"] = new() { Address = vite } } }]);
}

var app = builder.Build();

// ── Middleware ────────────────────────────────────────────────────────────────
app.UseRadianceEdge();
app.UseWebSockets();

// The refreshed catalog files win over the copies baked into the UI build (those stay as the fallback).
app.Use(async (ctx, next) =>
{
    if (HttpMethods.IsGet(ctx.Request.Method) && ctx.RequestServices.GetRequiredService<CatalogService>().FileFor(ctx.Request.Path) is { } file)
    {
        ctx.Response.Headers.CacheControl = "no-cache";
        ctx.Response.ContentType = "application/json";
        await ctx.Response.SendFileAsync(file);
        return;
    }
    if (HttpMethods.IsGet(ctx.Request.Method) && ctx.RequestServices.GetRequiredService<EibiService>().FileFor(ctx.Request.Path) is var (eibiFile, eibiType))
    {
        ctx.Response.Headers.CacheControl = "no-cache";
        ctx.Response.ContentType = eibiType;
        await ctx.Response.SendFileAsync(eibiFile);
        return;
    }
    await next();
});
if (!isDev)
{
    app.UseDefaultFiles();
    app.UseStaticFiles(new StaticFileOptions { OnPrepareResponse = SetCacheHeaders });
}

// ── Who may do what: sign-in comes after the page itself and the public catalogs, before any API or socket. ──
app.UseRateLimiter();
app.UseAuthentication();
app.UseLocalOwner();
app.UseAuthorization();
app.MapRadianceAuth();

// ── Is a newer Radiance waiting? The tray app finds out and leaves a note in the data folder; the page shows a badge. ──
// A page on the server computer asks the tray to show its server window. It only shows a window on that screen: everything
// in it is still changed there, never through the server.
app.MapPost("/api/server-window", (string? tab, HttpContext ctx, IConfiguration config, IHostEnvironment env) =>
{
    if (!LocalRequest.SameComputer(ctx) || !config.GetValue<bool>("Radiance:Tray")) return Results.NotFound();
    var note = new OpenWindowNote(tab == "radio" ? "radio" : "general", DateTimeOffset.UtcNow);
    File.WriteAllText(Path.Combine(DataFolder.Resolve(config, env), OpenWindowNote.FileName), System.Text.Json.JsonSerializer.Serialize(note));
    return Results.Ok();
}).RequireAuthorization(AuthSetup.OwnerPolicy);

app.MapGet("/api/update", (CatalogService catalog) =>
{
    try
    {
        var file = Path.Combine(catalog.DataDir, "update.json");
        if (File.Exists(file))
        {
            using var doc = System.Text.Json.JsonDocument.Parse(File.ReadAllText(file));
            var v = doc.RootElement.TryGetProperty("version", out var p) ? p.GetString() : null;
            if (!string.IsNullOrWhiteSpace(v) && v != AppVersion.Current) return Results.Ok(new { available = true, version = v, current = AppVersion.Current });
        }
    }
    catch { /* a damaged note means no badge */ }
    return Results.Ok(new { available = false, version = (string?)null, current = AppVersion.Current });
});

// ── Whether a KiwiSDR takes apps like this one (the page asks before it connects; see CatalogService) ──
app.MapGet("/api/receiver/outside-apps", async (string host, int port, bool? secure, CatalogService catalog, HttpContext ctx) =>
    Results.Ok(new { channels = await catalog.OutsideAppChannelsAsync(host, port, secure == true, ctx.RequestAborted) }));

// ── Ionosphere maps for the Globe's MUF overlay (cached; see MufService) ──────
app.MapGet("/api/muf/{kind}", async (string kind, MufService muf, HttpContext ctx) =>
{
    var map = await muf.GetAsync(kind, ctx.RequestAborted);
    if (map is null) return Results.NotFound();
    ctx.Response.Headers["X-Map-Time"] = map.Value.At.ToString("o");
    ctx.Response.Headers.CacheControl = "public, max-age=300";
    return Results.Text(map.Value.Json, "application/geo+json");
});

// ── SignalR hub ───────────────────────────────────────────────────────────────
app.MapHub<RadioHub>("/hubs/radio");

// ── Raw WebSocket audio stream ────────────────────────────────────────────────
// Bypasses SignalR/JSON for minimal latency — sends raw int16 LE PCM frames.
// Each frame = 9600 bytes = 4800 int16 samples = 100 ms at 48 kHz mono.
//
// Usage: ws://host/ws/audio?demodId=<id>
//   demodId must match an active DemodDescriptor.Id in the current DeviceState.
//   The demodulator must already exist (created via SignalR CreateDemod).
//   Audio decoding is gated — enabled on connect, disabled on disconnect.
//
// Note: this endpoint is best for single-consumer low-latency playback.
// For multi-consumer or recorded audio, use SignalR StreamAudio instead.
app.MapGet("/ws/audio", async (HttpContext ctx, RadioService radio) =>
{
    if (!ctx.WebSockets.IsWebSocketRequest)
    {
        ctx.Response.StatusCode = 400;
        return;
    }

    var demodId = ctx.Request.Query["demodId"].FirstOrDefault();
    if (string.IsNullOrWhiteSpace(demodId))
    {
        ctx.Response.StatusCode = 400;
        await ctx.Response.WriteAsync("demodId query parameter is required.");
        return;
    }

    using var ws = await ctx.WebSockets.AcceptWebSocketAsync();
    using var cts = new CancellationTokenSource();

    void OnAudio(string id, byte[] pcm)
    {
        if (id != demodId) return;
        if (ws.State != WebSocketState.Open) { cts.Cancel(); return; }

        // Fire-and-forget — must not block the DSP callback thread.
        // A slow client will accumulate pending SendAsync tasks; the
        // CancellationTokenSource ensures they abort on disconnect.
        _ = ws.SendAsync(pcm, WebSocketMessageType.Binary, true, cts.Token);
    }

    radio.AudioReady += OnAudio;
    radio.SetAudioEnabled(demodId, true);

    try
    {
        // Keep alive — drain any incoming messages (none expected from client)
        var buf = new byte[256];
        while (ws.State == WebSocketState.Open && !cts.IsCancellationRequested)
        {
            var result = await ws.ReceiveAsync(buf, cts.Token);
            if (result.MessageType == WebSocketMessageType.Close)
                break;
        }
    }
    catch (OperationCanceledException) { }
    finally
    {
        radio.AudioReady -= OnAudio;
        radio.SetAudioEnabled(demodId, false);

        if (ws.State == WebSocketState.Open)
            await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "done", default);
    }
});

// ── Kiwi ws→wss relay ─────────────────────────────────────────────────────────
// Lets an HTTPS page reach plain-ws:// KiwiSDRs. Allowlisted hosts only (see KiwiRelay.cs).
app.MapGet("/relay/info", (KiwiRelay r) => Results.Ok(new { enabled = r.Enabled }));
app.Map("/relay/owrx/{target}", (HttpContext ctx, KiwiRelay r, string target) => r.HandleAsync(ctx, target, "0", "ws"));
app.Map("/relay/kiwi/{target}/{ts}/{**rest}",
    (HttpContext ctx, KiwiRelay r, string target, string ts, string rest) => r.HandleAsync(ctx, target, ts, rest));

// ── Health check ──────────────────────────────────────────────────────────────
// Minimal ops endpoint for load balancers and uptime monitors.
// All real client interactions go through the SignalR hub at /hubs/radio.
app.MapGet("/health", () => Results.Ok(new
{
    status = "ok",
    time = DateTime.UtcNow,
    version = AppVersion.Current
})).AllowAnonymous();

// ── Frontend ──────────────────────────────────────────────────────────────────
// Dev: everything not matched above is proxied to Vite (HMR websocket included).
// Prod: serve the built UI from wwwroot with SPA fallback.
if (isDev) app.MapReverseProxy().AllowAnonymous();
else app.MapFallbackToFile("index.html", new StaticFileOptions { OnPrepareResponse = SetCacheHeaders }).AllowAnonymous();

// Eagerly resolve RadioService so the singleton is constructed at startup
// rather than on the first request. This surfaces any native library load
// failures (missing sdrplay_api.dll, wrong architecture, etc.) immediately
// in the startup log rather than on the first client connection.
_ = app.Services.GetRequiredService<RadioService>();

app.Run();
return 0;

// Built assets carry a content hash in their name, so they can be cached for good. Everything else
// (index.html above all) must be revalidated each time, or a phone's home-screen app keeps showing the
// old build after a redeploy.
static void SetCacheHeaders(StaticFileResponseContext ctx)
{
    var h = ctx.Context.Response.Headers;
    h.CacheControl = ctx.Context.Request.Path.StartsWithSegments("/assets")
        ? "public, max-age=31536000, immutable"
        : "no-cache";
}
