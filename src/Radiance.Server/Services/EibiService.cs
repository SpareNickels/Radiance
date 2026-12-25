using System.Text;
using System.Text.Json;

namespace Radiance.Server.Services;

/// <summary>
/// Keeps the shortwave broadcast schedule fresh: EiBi's CSV database (eibispace.de, free to use and redistribute),
/// one file per broadcast season. Once a day it fetches the current season's file, checks it looks right, and stores it
/// as {DataDir}/catalog/eibi.csv (converted to UTF-8) next to eibi.meta.json. Both are served at /catalog/ ahead of the
/// copy baked into the UI build, which stays as the fallback. A failed run keeps the last good file.
/// </summary>
sealed class EibiService(IConfiguration config, CatalogService catalog, ILogger<EibiService> log) : BackgroundService
{
    const string Base = "http://www.eibispace.de/dx/";
    static readonly HttpClient Http = new(new SocketsHttpHandler { AllowAutoRedirect = false, ConnectTimeout = TimeSpan.FromSeconds(8) })
        { Timeout = TimeSpan.FromSeconds(60) };

    bool Enabled => config.GetValue("Eibi:Enabled", true);
    TimeSpan Every => TimeSpan.FromHours(config.GetValue("Eibi:Hours", 24.0));
    string Dir => Path.Combine(catalog.DataDir, "catalog");
    string CsvFile => Path.Combine(Dir, "eibi.csv");
    string MetaFile => Path.Combine(Dir, "eibi.meta.json");

    /// <summary>The refreshed file for a /catalog/ request, or null to fall through to the static copy.</summary>
    public (string File, string ContentType)? FileFor(PathString path) =>
        !Enabled ? null
        : path.Equals("/catalog/eibi.csv", StringComparison.OrdinalIgnoreCase) && File.Exists(CsvFile) ? (CsvFile, "text/csv; charset=utf-8")
        : path.Equals("/catalog/eibi.meta.json", StringComparison.OrdinalIgnoreCase) && File.Exists(MetaFile) ? (MetaFile, "application/json")
        : null;

    /// <summary>
    /// The season code EiBi uses for a date: A for summer, B for winter, plus the two-digit year the season starts in.
    /// Seasons change on the last Sunday of March and of October.
    /// </summary>
    public static string SeasonFor(DateTime utc)
    {
        static DateTime LastSunday(int year, int month)
        {
            var d = new DateTime(year, month, DateTime.DaysInMonth(year, month), 0, 0, 0, DateTimeKind.Utc);
            while (d.DayOfWeek != DayOfWeek.Sunday) d = d.AddDays(-1);
            return d;
        }
        var y = utc.Year;
        if (utc >= LastSunday(y, 10)) return $"B{y % 100:00}";
        if (utc >= LastSunday(y, 3)) return $"A{y % 100:00}";
        return $"B{(y - 1) % 100:00}";        // January to March belongs to the winter season that began last year
    }

    static string Previous(string season) =>
        season[0] == 'B' ? $"A{int.Parse(season[1..]):00}" : $"B{(int.Parse(season[1..]) + 99) % 100:00}";

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        if (!Enabled) { log.LogInformation("EiBi refresh is off (Eibi:Enabled=false)"); return; }
        await Task.Delay(TimeSpan.FromSeconds(20), ct).ContinueWith(_ => { });
        DateTime tried = DateTime.MinValue;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var age = File.Exists(CsvFile) ? DateTime.UtcNow - File.GetLastWriteTimeUtc(CsvFile) : TimeSpan.MaxValue;
                if (age >= Every && DateTime.UtcNow - tried >= TimeSpan.FromMinutes(30)) { tried = DateTime.UtcNow; await RefreshAsync(ct); }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
            catch (Exception e) { log.LogWarning(e, "EiBi refresh failed"); }
            await Task.Delay(TimeSpan.FromMinutes(5), ct).ContinueWith(_ => { });
        }
    }

    async Task RefreshAsync(CancellationToken ct)
    {
        var current = SeasonFor(DateTime.UtcNow);
        foreach (var season in new[] { current, Previous(current) })
        {
            var url = $"{Base}sked-{season.ToLowerInvariant()}.csv";
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.UserAgent.ParseAdd("Radiance-eibi/1.0");
            using var res = await Http.SendAsync(req, ct);
            if (!res.IsSuccessStatusCode) { log.LogInformation("EiBi {Season}: {Url} answered {Status}", season, url, (int)res.StatusCode); continue; }

            var bytes = await res.Content.ReadAsByteArrayAsync(ct);
            var text = Encoding.Latin1.GetString(bytes).Replace("\r\n", "\n");       // the file is ISO-8859-1
            // A page that changed shape, or a half-written file, must not replace a good one.
            if (!text.StartsWith("kHz:", StringComparison.Ordinal) || text.Count(c => c == '\n') < 2000)
            { log.LogWarning("EiBi {Season}: the file does not look right, keeping the old one", season); continue; }

            Directory.CreateDirectory(Dir);
            var tmp = CsvFile + ".tmp";
            await File.WriteAllTextAsync(tmp, text, new UTF8Encoding(false), ct);
            File.Move(tmp, CsvFile, overwrite: true);
            await File.WriteAllTextAsync(MetaFile,
                JsonSerializer.Serialize(new { season, fetched = DateTime.UtcNow.ToString("yyyy-MM-dd") }), ct);
            log.LogInformation("EiBi {Season}: saved {Lines} lines", season, text.Count(c => c == '\n'));
            return;
        }
    }
}
