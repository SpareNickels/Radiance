namespace Radiance.Server.Services;

/// <summary>
/// The ionosphere maps for the Globe's MUF overlay: contour lines of the Maximum Usable Frequency (and the critical
/// frequency foF2), computed from ionosonde measurements by prop.kc2g.com and republished there every 15 minutes.
/// This fetches each map at most once per 15 minutes however many people are looking, keeps the last good copy when the
/// site is unreachable, and serves it at /api/muf/{muf|fof2}. Nothing is fetched until somebody asks for the overlay.
/// </summary>
sealed class MufService(IConfiguration config, ILogger<MufService> log)
{
    static readonly HttpClient Http = new(new SocketsHttpHandler { ConnectTimeout = TimeSpan.FromSeconds(8) }) { Timeout = TimeSpan.FromSeconds(25) };
    static readonly TimeSpan Fresh = TimeSpan.FromMinutes(15);
    static readonly Dictionary<string, string> Urls = new()
    {
        ["muf"]  = "https://prop.kc2g.com/renders/current/mufd-normal-now.geojson",
        ["fof2"] = "https://prop.kc2g.com/renders/current/fof2-normal-now.geojson",
    };

    sealed record Entry(string Json, DateTime At);
    readonly Dictionary<string, Entry> cache = [];
    readonly SemaphoreSlim gate = new(1, 1);

    public bool Enabled => config.GetValue("Muf:Enabled", true);

    /// <summary>The map's GeoJSON and when it was fetched, or null when it is off, unknown, or has never been reachable.</summary>
    public async Task<(string Json, DateTime At)?> GetAsync(string kind, CancellationToken ct)
    {
        if (!Enabled || !Urls.TryGetValue(kind, out var url)) return null;
        if (cache.TryGetValue(kind, out var e) && DateTime.UtcNow - e.At < Fresh) return (e.Json, e.At);
        await gate.WaitAsync(ct);
        try
        {
            if (cache.TryGetValue(kind, out e) && DateTime.UtcNow - e.At < Fresh) return (e.Json, e.At);
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                req.Headers.UserAgent.ParseAdd("Radiance-muf/1.0");
                using var res = await Http.SendAsync(req, ct);
                res.EnsureSuccessStatusCode();
                var json = await res.Content.ReadAsStringAsync(ct);
                if (!json.Contains("\"FeatureCollection\"")) throw new InvalidDataException("not a GeoJSON feature collection");
                cache[kind] = e = new Entry(json, DateTime.UtcNow);
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                log.LogInformation("MUF map ({Kind}) not refreshed: {Message}", kind, ex.Message);
                if (e is null) { cache.TryGetValue(kind, out e); }
                if (e is not null) cache[kind] = e with { At = DateTime.UtcNow - Fresh + TimeSpan.FromMinutes(2) };   // keep the old copy, try again in 2 minutes
            }
            return e is null ? null : (e.Json, e.At);
        }
        finally { gate.Release(); }
    }
}
