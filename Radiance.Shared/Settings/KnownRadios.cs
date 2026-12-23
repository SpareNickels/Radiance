using System.Text.Json;

namespace Radiance.Shared.Settings;

/// <summary>A radio this server has had connected, with what it can do, so it can be set up while it is not in use.</summary>
public record KnownRadio(string Id, RadioCapabilities Capabilities);

/// <summary>The radios this server has seen, newest first. The server writes it and the tray's server window reads it.</summary>
public sealed class KnownRadios(string? path = null)
{
    private const int Most = 8;
    private readonly object _lock = new();
    private List<KnownRadio> _memory = [];

    public List<KnownRadio> List()
    {
        lock (_lock)
        {
            if (path is null || !File.Exists(path)) return [.. _memory];
            try { return JsonSerializer.Deserialize<List<KnownRadio>>(File.ReadAllText(path)) ?? []; }
            catch (Exception ex) when (ex is JsonException or IOException) { return [.. _memory]; }
        }
    }

    public void Remember(string id, RadioCapabilities capabilities)
    {
        lock (_lock)
        {
            _memory = [new KnownRadio(id, capabilities), .. List().Where(r => r.Id != id).Take(Most - 1)];
            if (path is null) return;
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
                File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(_memory, new JsonSerializerOptions { WriteIndented = true }));
                File.Move(path + ".tmp", path, overwrite: true);
            }
            catch (IOException) { }   // only the server window misses it
        }
    }
}

/// <summary>A note asking the tray to show its server window, left by a page open on the server computer.</summary>
public record OpenWindowNote(string Tab, DateTimeOffset At)
{
    public const string FileName = "open-settings.json";
}
