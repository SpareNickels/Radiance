using System.Text.Json;

namespace Radiance.Shared.Settings;

/// <summary>
/// How this server shares its radio, chosen by whoever runs it. Kept in <c>server-settings.json</c> in the data folder: the
/// tray's server window writes it (or a person with a text editor) and the running server picks changes up.
/// </summary>
public record ServerSettings
{
    /// <summary>The controls free themselves after being left alone this long.</summary>
    public int IdleMinutes { get; init; } = 5;

    /// <summary>The longest an operator keeps the controls in one go. 0 is no limit. Owners are never limited.</summary>
    public int MaxTurnMinutes { get; init; }

    /// <summary>How long the holder has to answer a request.</summary>
    public int AnswerSeconds { get; init; } = 30;

    /// <summary>Only owners may pick up controls that nobody holds. Operators are given them by an owner.</summary>
    public bool OnlyOwnersTakeFree { get; init; }

    /// <summary>Demodulators one person may have at once. 0 is no limit. Owners are never limited.</summary>
    public int MaxDemodsPerPerson { get; init; } = 4;

    /// <summary>Do not tell guests where the radio is.</summary>
    public bool LocationNeedsSignIn { get; init; }

    /// <summary>The person at the server computer signs in like anyone else, instead of counting as the owner.</summary>
    public bool RequireSignInHere { get; init; }

    public ServerSettings Tidy() => this with
    {
        IdleMinutes = Math.Clamp(IdleMinutes, 1, 24 * 60),
        MaxTurnMinutes = Math.Clamp(MaxTurnMinutes, 0, 24 * 60),
        AnswerSeconds = Math.Clamp(AnswerSeconds, 10, 300),
        MaxDemodsPerPerson = Math.Clamp(MaxDemodsPerPerson, 0, 32),
    };
}

/// <summary>Reads and writes the settings file, reading it again only when it has changed.</summary>
public sealed class ServerSettingsFile(string dataDir)
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = true };
    private readonly string _path = Path.Combine(dataDir, "server-settings.json");
    private readonly object _lock = new();
    private ServerSettings _current = new();
    private DateTime _read = DateTime.MinValue;

    public ServerSettings Current
    {
        get
        {
            lock (_lock)
            {
                var written = File.Exists(_path) ? File.GetLastWriteTimeUtc(_path) : DateTime.MinValue;
                if (written == _read) return _current;
                try
                {
                    _current = written == DateTime.MinValue ? new() : (JsonSerializer.Deserialize<ServerSettings>(File.ReadAllText(_path), Json) ?? new()).Tidy();
                    _read = written;
                }
                catch (Exception ex) when (ex is JsonException or IOException) { }   // half written or mistyped: keep what we had
                return _current;
            }
        }
    }

    public void Save(ServerSettings settings)
    {
        lock (_lock)
        {
            Directory.CreateDirectory(dataDir);
            File.WriteAllText(_path + ".tmp", JsonSerializer.Serialize(settings.Tidy(), Json));
            File.Move(_path + ".tmp", _path, overwrite: true);
            _read = DateTime.MinValue;
        }
    }
}

/// <summary>A note the server leaves when someone asks for the controls from an owner, for the tray to show.</summary>
public record ControlRequestNote(string Name, string Device, DateTimeOffset At)
{
    public const string FileName = "control-request.json";
}
