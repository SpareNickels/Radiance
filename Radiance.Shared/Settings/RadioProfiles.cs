using System.Text.Json;
using System.Text.RegularExpressions;

namespace Radiance.Shared.Settings;

/// <summary>
/// What the owner has said about each radio, kept by device id (which carries the serial number) in a small file in the data
/// folder. The tray's server window writes it and the running server picks changes up. With no path it only lasts until the
/// program stops.
/// </summary>
public sealed partial class RadioProfiles(string? path = null)
{
    private readonly object _lock = new();
    private Dictionary<string, RadioProfile> _all = new();
    private DateTime _read = DateTime.MinValue;

    private void Read()
    {
        if (path is null) return;
        var written = File.Exists(path) ? File.GetLastWriteTimeUtc(path) : DateTime.MinValue;
        if (written == _read) return;
        try
        {
            _all = written == DateTime.MinValue ? new() : JsonSerializer.Deserialize<Dictionary<string, RadioProfile>>(File.ReadAllText(path)) ?? new();
            _read = written;
        }
        catch (Exception ex) when (ex is JsonException or IOException) { }   // half written or damaged: keep what we had
    }

    /// <summary>The same object until the file changes, so a caller can tell that it has.</summary>
    public RadioProfile? Get(string deviceId)
    {
        lock (_lock) { Read(); return _all.GetValueOrDefault(deviceId); }
    }

    public void Save(string deviceId, RadioProfile profile)
    {
        lock (_lock)
        {
            Read();
            _all[deviceId] = profile;
            if (path is null) return;
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
            File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(_all, new JsonSerializerOptions { WriteIndented = true }));
            File.Move(path + ".tmp", path, overwrite: true);
            _read = File.GetLastWriteTimeUtc(path);
        }
    }

    [GeneratedRegex("^[A-R]{2}[0-9]{2}([a-x]{2})?$")]
    private static partial Regex Grid();

    private static string? Text(string? value, int most) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim() is var v && v.Length <= most ? v
            : throw new ArgumentException($"Keep it to {most} characters.");

    private static readonly string[] Modes = ["AM", "USB", "LSB", "CW", "NFM", "WFM"];

    /// <summary>Keeps what this radio can do; a setting it no longer has is dropped.</summary>
    private static RadioStartup? Checked(RadioStartup? s, RadioCapabilities caps)
    {
        if (s is null) return null;
        if (s.FrequencyHz is { } hz && !(hz >= caps.MinHz && hz <= caps.MaxHz))
            throw new ArgumentException($"This radio tunes from {caps.MinHz / 1e6:0.###} to {caps.MaxHz / 1e6:0.###} MHz.");

        var gains = new Dictionary<string, double>();
        foreach (var g in caps.Gains)
            if (s.Gains?.TryGetValue(g.Id, out var v) == true) gains[g.Id] = Math.Clamp(v, g.Min, g.Max);

        var options = new Dictionary<string, string>();
        foreach (var o in caps.Options)
            if (s.Options?.TryGetValue(o.Id, out var v) == true
                && (o.Kind == OptionKind.Toggle ? v is "on" or "off" : o.Choices?.Contains(v) == true))
                options[o.Id] = v;

        return new RadioStartup(
            s.FrequencyHz, Modes.Contains(s.Mode) ? s.Mode : null,
            s.SampleRateHz is { } rate && caps.SampleRates.Contains(rate) ? rate : null,
            caps.HasAgc ? s.Agc : null, gains, options);
    }

    /// <summary>The profile tidied and checked against what the radio can do. Throws with a plain message.</summary>
    public static RadioProfile Checked(RadioProfile p, RadioCapabilities caps)
    {
        var grid = Text(p.Grid, 6);
        if (grid is not null)
        {
            // Maidenhead is written as two capitals, two digits and two small letters, however it was typed.
            grid = grid.Length > 4 ? grid[..4].ToUpperInvariant() + grid[4..].ToLowerInvariant() : grid.ToUpperInvariant();
            if (!Grid().IsMatch(grid)) throw new ArgumentException("A grid square looks like FN30 or FN30as.");
        }

        var choices = new List<ChoiceProfile>();
        foreach (var option in caps.Options.Where(o => o.Kind == OptionKind.Choice))
        {
            var mine = (p.Choices ?? []).Where(c => c.Option == option.Id && (option.Choices ?? []).Contains(c.Choice))
                .DistinctBy(c => c.Choice).Select(c => c with { Label = Text(c.Label, 30) })
                .Where(c => c.Label is not null || c.Hidden || c.NoPower).ToList();
            if (mine.Count(c => c.Hidden) >= (option.Choices?.Length ?? 0))
                throw new ArgumentException($"Leave at least one {option.Label.ToLowerInvariant()} to choose.");
            choices.AddRange(mine);
        }
        return new RadioProfile(Text(p.Name, 40), Text(p.Place, 60), grid, [.. choices], Checked(p.Startup, caps));
    }
}
