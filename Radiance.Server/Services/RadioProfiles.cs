using Radiance.Shared;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Radiance.Server.Services;

/// <summary>
/// What the owner has said about each radio, kept by device id (which carries the serial number) in a small file beside the
/// server's other data. With no path it only remembers until the server stops.
/// </summary>
public sealed partial class RadioProfiles
{
    private readonly string? _path;
    private readonly Dictionary<string, RadioProfile> _all = new();
    private readonly object _lock = new();

    public RadioProfiles(string? path = null)
    {
        _path = path;
        if (path is null || !File.Exists(path)) return;
        // A damaged file is left where it is and ignored: it is only rewritten when the owner next saves.
        try { _all = JsonSerializer.Deserialize<Dictionary<string, RadioProfile>>(File.ReadAllText(path)) ?? new(); }
        catch (JsonException) { }
    }

    public RadioProfile? Get(string deviceId)
    {
        lock (_lock) return _all.GetValueOrDefault(deviceId);
    }

    public void Save(string deviceId, RadioProfile profile)
    {
        lock (_lock)
        {
            _all[deviceId] = profile;
            if (_path is null) return;
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(_path))!);
            File.WriteAllText(_path + ".tmp", JsonSerializer.Serialize(_all, new JsonSerializerOptions { WriteIndented = true }));
            File.Move(_path + ".tmp", _path, overwrite: true);
        }
    }

    [GeneratedRegex("^[A-R]{2}[0-9]{2}([a-x]{2})?$")]
    private static partial Regex Grid();

    private static string? Text(string? value, int most) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim() is var v && v.Length <= most ? v
            : throw new ArgumentException($"Keep it to {most} characters.");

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
        return new RadioProfile(Text(p.Name, 40), Text(p.Place, 60), grid, [.. choices]);
    }
}
