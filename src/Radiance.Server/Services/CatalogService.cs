using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace Radiance.Server.Services;

/// <summary>
/// Keeps the receiver catalog fresh without anyone running npm scripts.
///   • the list    — receiverbook.de's KiwiSDR directory, one request every Catalog:ListHours (24)
///   • the health  — each receiver's public /status page, one request each every Catalog:HealthMinutes (20)
/// Results are written to {DataDir}/catalog/kiwisdr.json and health.json and served at /catalog/*.json
/// ahead of the static copies in the UI build, which remain the fallback. A failed run keeps the last good file.
/// Same file format as src/radiance-ui/scripts/fetch-catalog.mjs and check-catalog.mjs.
/// </summary>
sealed class CatalogService(IConfiguration config, IWebHostEnvironment env, ILogger<CatalogService> log) : BackgroundService
{
    const string Source = "https://www.receiverbook.de/map";
    static readonly HttpClient Http = new(new SocketsHttpHandler { AllowAutoRedirect = false, ConnectTimeout = TimeSpan.FromSeconds(5) })
        { Timeout = TimeSpan.FromSeconds(20) };

    /// <summary>Folder that holds catalog/kiwisdr.json and catalog/health.json (also read by the relay's allowlist).</summary>
    public string DataDir => DataFolder.Resolve(config, env);
    string CatDir => Path.Combine(DataDir, "catalog");
    string ListFile => Path.Combine(CatDir, "kiwisdr.json");
    string HealthFile => Path.Combine(CatDir, "health.json");

    RegionIndex? regionsCache;
    bool regionsTried;
    RegionIndex? Regions
    {
        get
        {
            if (!regionsTried) { regionsTried = true; regionsCache = RegionIndex.Load(Path.Combine(AppContext.BaseDirectory, "Data", "regions.json"), log); }
            return regionsCache;
        }
    }

    bool Enabled => config.GetValue("Catalog:Enabled", true);
    TimeSpan ListEvery => TimeSpan.FromHours(config.GetValue("Catalog:ListHours", 24.0));
    TimeSpan HealthEvery => TimeSpan.FromMinutes(config.GetValue("Catalog:HealthMinutes", 20.0));
    int Concurrency => Math.Clamp(config.GetValue("Catalog:Parallel", 12), 1, 64);

    /// <summary>The refreshed file for a /catalog/ request, or null to fall through to the static copy.</summary>
    public string? FileFor(PathString path) =>
        !Enabled ? null
        : path.Equals("/catalog/kiwisdr.json", StringComparison.OrdinalIgnoreCase) && File.Exists(ListFile) ? ListFile
        : path.Equals("/catalog/health.json", StringComparison.OrdinalIgnoreCase) && File.Exists(HealthFile) ? HealthFile
        : null;

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        if (!Enabled) { log.LogInformation("Catalog refresh is off (Catalog:Enabled=false)"); return; }
        Directory.CreateDirectory(CatDir);
        // A list saved before regions existed is refreshed once, so the new fields appear without waiting a day.
        if (Regions is not null && File.Exists(ListFile) && !File.ReadAllText(ListFile).Contains("\"country\"", StringComparison.Ordinal))
            File.SetLastWriteTimeUtc(ListFile, DateTime.UtcNow.AddDays(-2));
        await Task.Delay(TimeSpan.FromSeconds(5), ct).ContinueWith(_ => { });   // let the server finish starting
        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (Due(ListFile, ListEvery, ref _listTried)) await RefreshListAsync(ct);
                if (File.Exists(ListFile) && Due(HealthFile, HealthEvery, ref _healthTried)) await RefreshHealthAsync(ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
            catch (Exception e) { log.LogWarning(e, "Catalog refresh failed"); }
            await Task.Delay(TimeSpan.FromMinutes(1), ct).ContinueWith(_ => { });
        }
    }

    // Never retry a failed run sooner than 10 minutes, so a directory that is down is not hammered.
    DateTime _listTried, _healthTried;
    static bool Due(string file, TimeSpan every, ref DateTime tried)
    {
        if (DateTime.UtcNow - tried < TimeSpan.FromMinutes(10)) return false;
        if (Age(file) < every) return false;
        tried = DateTime.UtcNow;
        return true;
    }

    static TimeSpan Age(string file) => File.Exists(file) ? DateTime.UtcNow - File.GetLastWriteTimeUtc(file) : TimeSpan.MaxValue;

    // ── The list ──────────────────────────────────────────────────────────────

    async Task RefreshListAsync(CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, Source);
        req.Headers.UserAgent.ParseAdd("Radiance-catalog/1.0");
        using var res = await Http.SendAsync(req, ct);
        if (!res.IsSuccessStatusCode) { log.LogWarning("Catalog list: {Source} answered {Status}", Source, (int)res.StatusCode); return; }
        var html = await res.Content.ReadAsStringAsync(ct);

        // The directory embeds its data as `var receivers = [...]` in the map page.
        var line = html.Split('\n').FirstOrDefault(l => l.TrimStart().StartsWith("var receivers = ", StringComparison.Ordinal));
        if (line is null) { log.LogWarning("Catalog list: receiverbook's page changed shape, keeping the old list"); return; }
        var json = line[line.IndexOf('[')..].TrimEnd().TrimEnd(';');

        var entries = new List<Dictionary<string, object?>>();
        using (var doc = JsonDocument.Parse(json))
        foreach (var site in doc.RootElement.EnumerateArray())
        {
            double? lat = null, lon = null;
            if (site.TryGetProperty("location", out var loc) && loc.TryGetProperty("coordinates", out var c) && c.GetArrayLength() >= 2)
            { lon = Math.Round(c[0].GetDouble(), 3); lat = Math.Round(c[1].GetDouble(), 3); }
            if (!site.TryGetProperty("receivers", out var rs)) continue;
            foreach (var r in rs.EnumerateArray())
            {
                var type = Str(r, "type");
                if (type is not ("KiwiSDR" or "OpenWebRX")) continue;
                if (!Uri.TryCreate(Str(r, "url"), UriKind.Absolute, out var u)) continue;
                var secure = u.Scheme == "https";
                var entry = new Dictionary<string, object?>
                {
                    ["name"] = Clean(Str(r, "label")), ["place"] = Clean(Str(site, "label")),
                    ["host"] = u.Host, ["port"] = u.IsDefaultPort ? (secure ? 443 : 80) : u.Port,
                    ["secure"] = secure, ["version"] = r.TryGetProperty("version", out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null,
                    ["lat"] = lat, ["lon"] = lon,
                };
                if (type == "OpenWebRX") entry["kind"] = "openwebrx";     // no kind means a KiwiSDR
                entries.Add(entry);
            }
        }
        // Receivers kiwisdr.com lists but receiverbook does not (src/radiance-ui/public/catalog/extra.json).
        var have = entries.Select(e => $"{e["host"]}:{e["port"]}").ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach (var dir in new[] { Path.Combine(env.ContentRootPath, "..", "radiance-ui", "public"), env.WebRootPath ?? Path.Combine(env.ContentRootPath, "wwwroot") })
        {
            var extra = Path.Combine(dir, "catalog", "extra.json");
            if (!File.Exists(extra)) continue;
            try
            {
                using var xd = JsonDocument.Parse(File.ReadAllText(extra));
                foreach (var r in xd.RootElement.GetProperty("receivers").EnumerateArray())
                    if (have.Add($"{Str(r, "host")}:{r.GetProperty("port").GetInt32()}"))
                        entries.Add(JsonSerializer.Deserialize<Dictionary<string, object?>>(r.GetRawText())!);
            }
            catch (Exception e) { log.LogWarning(e, "Catalog extra list unreadable: {File}", extra); }
            break;
        }

        // Name where each receiver is (continent, country, state/region) from its coordinates.
        var regions = Regions;
        if (regions is not null)
            foreach (var e in entries)
                if (e["lat"] is double la && e["lon"] is double lo && regions.Find(la, lo) is { } p)
                {
                    e["continent"] = p.Continent.Length > 0 ? p.Continent : null;
                    e["country"] = p.Country; e["cc"] = p.CountryCode.Length > 0 ? p.CountryCode : null; e["region"] = p.Region;
                }

        // A broken page must not wipe a good list.
        if (entries.Count < 100) { log.LogWarning("Catalog list: only {N} receivers found, keeping the old list", entries.Count); return; }

        WriteAtomic(ListFile, JsonSerializer.Serialize(new Dictionary<string, object?>
        { ["source"] = Source, ["fetched"] = DateTime.UtcNow.ToString("o"), ["count"] = entries.Count, ["receivers"] = entries }));
        log.LogInformation("Catalog list refreshed: {N} KiwiSDR receivers", entries.Count);
    }

    static string Str(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

    // Strip the HTML the directory allows in labels, collapse whitespace.
    static string Clean(string s) => System.Text.RegularExpressions.Regex.Replace(
        System.Text.RegularExpressions.Regex.Replace(s, "<[^>]*>", " "), @"\s+", " ").Trim();

    // ── Outside apps ──────────────────────────────────────────────────────────

    readonly System.Collections.Concurrent.ConcurrentDictionary<string, (int Channels, DateTime At)> _outside = new();

    /// <summary>
    /// How many channels a KiwiSDR's owner allows apps other than the receiver's own page, asked before connecting.
    /// Null when the receiver does not say, cannot be reached, or is on this network (the limit does not apply there).
    /// </summary>
    public async Task<int?> OutsideAppChannelsAsync(string host, int port, bool secure, CancellationToken ct)
    {
        if (Uri.CheckHostName(host) == UriHostNameType.Unknown || port is < 1 or > 65535) return null;
        var key = $"{host}:{port}";
        if (_outside.TryGetValue(key, out var seen) && DateTime.UtcNow - seen.At < TimeSpan.FromMinutes(5)) return seen.Channels;
        var h = await CheckAsync(host, port, secure, owrx: false, config.GetValue("Relay:AllowPrivate", false), ct);
        if (h.GetValueOrDefault("ext") is not double ext) return null;
        if (_outside.Count > 2000) _outside.Clear();
        _outside[key] = ((int)ext, DateTime.UtcNow);
        return (int)ext;
    }

    // ── The health ────────────────────────────────────────────────────────────

    async Task RefreshHealthAsync(CancellationToken ct)
    {
        using var doc = JsonDocument.Parse(await File.ReadAllTextAsync(ListFile, ct));
        var targets = new Dictionary<string, (string host, int port, bool secure, bool owrx)>();
        foreach (var r in doc.RootElement.GetProperty("receivers").EnumerateArray())
        {
            var host = Str(r, "host"); var port = r.GetProperty("port").GetInt32();
            if (host.Length > 0) targets.TryAdd($"{host}:{port}", (host, port, r.GetProperty("secure").GetBoolean(), Str(r, "kind") == "openwebrx"));
        }

        var results = new System.Collections.Concurrent.ConcurrentDictionary<string, Dictionary<string, object?>>();
        var allowPrivate = config.GetValue("Relay:AllowPrivate", false);
        await Parallel.ForEachAsync(targets, new ParallelOptions { MaxDegreeOfParallelism = Concurrency, CancellationToken = ct },
            async (t, token) => results[t.Key] = await CheckAsync(t.Value.host, t.Value.port, t.Value.secure, t.Value.owrx, allowPrivate, token));

        WriteAtomic(HealthFile, JsonSerializer.Serialize(new Dictionary<string, object?>
        { ["checked"] = DateTime.UtcNow.ToString("o"), ["receivers"] = results }));
        log.LogInformation("Catalog health refreshed: {Up}/{N} up", results.Values.Count(h => h["up"] is true), results.Count);
    }

    static async Task<Dictionary<string, object?>> CheckAsync(string host, int port, bool secure, bool owrx, bool allowPrivate, CancellationToken ct)
    {
        var t0 = Environment.TickCount64;
        try
        {
            // The directory is user-submitted: never probe anything that points inside our own network,
            // including where a redirect sends us (several proxied radios answer /status with a 307).
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(TimeSpan.FromSeconds(8));
            var url = new Uri($"{(secure ? "https" : "http")}://{host}:{port}{(owrx ? "/status.json" : "/status")}");
            HttpResponseMessage res;
            for (var hop = 0; ; hop++)
            {
                if (!allowPrivate && await IsInternalAsync(url.Host, cts.Token)) return new() { ["up"] = false, ["err"] = "private" };
                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                req.Headers.UserAgent.ParseAdd("Radiance-catalog/1.0");
                res = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token);
                if ((int)res.StatusCode is >= 300 and < 400 && res.Headers.Location is { } loc && hop < 3)
                {
                    url = loc.IsAbsoluteUri ? loc : new Uri(url, loc);
                    res.Dispose();
                    if (url.Scheme is not ("http" or "https")) return new() { ["up"] = false, ["err"] = "redirect" };
                    continue;
                }
                break;
            }
            using var _ = res;
            if (!res.IsSuccessStatusCode) return new() { ["up"] = false, ["err"] = $"HTTP {(int)res.StatusCode}" };

            var body = await ReadCappedAsync(res, 16 * 1024, cts.Token);
            if (owrx)
            {
                // OpenWebRX answers /status.json with JSON: the client limit and software version are all it shares about load.
                try
                {
                    using var jd = JsonDocument.Parse(body);
                    var root = jd.RootElement;
                    // Each band setup (profile) is a slice of spectrum: center frequency and bandwidth.
                    var bands = new List<long[]>();
                    var named = new List<Dictionary<string, object?>>();   // same name the websocket lists: "<sdr> <profile>"
                    if (root.TryGetProperty("sdrs", out var sdrs) && sdrs.ValueKind == JsonValueKind.Array)
                        foreach (var sdr in sdrs.EnumerateArray())
                            if (sdr.TryGetProperty("profiles", out var ps) && ps.ValueKind == JsonValueKind.Array)
                                foreach (var p in ps.EnumerateArray())
                                    if (p.TryGetProperty("center_freq", out var cf) && cf.TryGetInt64(out var c) && p.TryGetProperty("sample_rate", out var sr) && sr.TryGetInt64(out var r) && r > 0)
                                    {
                                        bands.Add([c - r / 2, c + r / 2]);
                                        named.Add(new() { ["name"] = $"{Str(sdr, "name")} {Str(p, "name")}".Trim(), ["lo"] = c - r / 2, ["hi"] = c + r / 2 });
                                    }
                    return new()
                    {
                        ["up"] = true, ["status"] = "active", ["ms"] = Environment.TickCount64 - t0, ["bands"] = bands.Count > 0 ? bands : null, ["profiles"] = named.Count > 0 ? named : null,
                        ["max"] = root.TryGetProperty("max_clients", out var mc) && mc.TryGetInt32(out var m) ? m : null,
                        ["sw"] = root.TryGetProperty("version", out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null,
                    };
                }
                catch (JsonException) { return new() { ["up"] = false, ["err"] = "not OpenWebRX" }; }
            }
            var kv = new Dictionary<string, string>();
            foreach (var l in body.Split('\n')) { var j = l.IndexOf('='); if (j > 0) kv[l[..j]] = l[(j + 1)..].Trim(); }
            double? Num(string k) => kv.TryGetValue(k, out var s) && double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d) ? d : null;
            var h = new Dictionary<string, object?>
            {
                ["up"] = !(kv.TryGetValue("offline", out var off) && off == "yes"),
                ["status"] = kv.GetValueOrDefault("status"),
                ["users"] = Num("users"), ["max"] = Num("users_max"),
                ["ms"] = Environment.TickCount64 - t0,
                ["sw"] = kv.GetValueOrDefault("sw_version"),
            };
            if (kv.TryGetValue("snr", out var snr) && double.TryParse(snr.Split(',').Last(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var s2)) h["snr"] = s2;
            if (Num("gps_good") > 0) h["gps"] = true;
            if (Num("ext_api") is { } ext) h["ext"] = ext;     // channels the owner allows apps other than the receiver's own page
            // A Kiwi reports what it covers as "low-high" in Hz.
            if (kv.TryGetValue("bands", out var bs) && bs.Split('-') is [var bl, var bh] && long.TryParse(bl, out var lo) && long.TryParse(bh, out var hi) && hi > lo) h["bands"] = new List<long[]> { new[] { lo, hi } };
            return h;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception e) { return new() { ["up"] = false, ["err"] = ((e.InnerException ?? e) is SocketException se ? se.SocketErrorCode.ToString() : e.GetType().Name.Replace("Exception", "")) }; }
    }

    static async Task<bool> IsInternalAsync(string host, CancellationToken ct)
    {
        if (IPAddress.TryParse(host, out var ip)) return KiwiRelay.IsPrivate(ip);
        var addrs = await Dns.GetHostAddressesAsync(host, ct);
        return addrs.Length == 0 || addrs.Any(KiwiRelay.IsPrivate);
    }

    static async Task<string> ReadCappedAsync(HttpResponseMessage res, int max, CancellationToken ct)
    {
        await using var s = await res.Content.ReadAsStreamAsync(ct);
        var buf = new byte[max]; var n = 0;
        while (n < max) { var r = await s.ReadAsync(buf.AsMemory(n, max - n), ct); if (r == 0) break; n += r; }
        return Encoding.UTF8.GetString(buf, 0, n);
    }

    // ── Files ─────────────────────────────────────────────────────────────────

    static void WriteAtomic(string file, string text)
    {
        var tmp = file + ".tmp";
        File.WriteAllText(tmp, text);
        File.Move(tmp, file, overwrite: true);
    }

}
