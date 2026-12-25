using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.DependencyInjection;
using System.Text.Json;

namespace Radiance.Shared.Auth;

/// <summary>
/// Where the sign-in files live and how they are read and written. People and sign-in options are
/// kept in auth.db, written only by the manager; the server writes only seen.json. A write to a small file goes to a temporary
/// file and is renamed into place, so a reader never sees half a file.
/// </summary>
public sealed class AuthFiles
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    public string Dir { get; }
    /// <summary>People and sign-in options (SQLite). Written only by a manager; the server opens it read-only.</summary>
    public string Db => Path.Combine(Dir, "auth.db");
    /// <summary>When each person last signed in. The server's own file; the manager only reads it.</summary>
    public string Seen => Path.Combine(Dir, "seen.json");
    // The first version kept people in these two files; they are imported into the database once.
    public string LegacyUsers => Path.Combine(Dir, "users.json");
    public string LegacySettings => Path.Combine(Dir, "settings.json");
    public string Keys => Path.Combine(Dir, "keys");

    public AuthFiles(string dataDir)
    {
        Dir = Path.Combine(dataDir, "auth");
        Directory.CreateDirectory(Dir);
    }

    /// <summary>The file's content, or null if there is none yet. A file that cannot be read throws, so a manager never overwrites one it could not understand.</summary>
    public T? Load<T>(string file) where T : class
    {
        if (!File.Exists(file)) return null;
        try { return JsonSerializer.Deserialize<T>(File.ReadAllText(file), Json); }
        catch (Exception e) when (e is JsonException or IOException) { throw new AuthException($"Could not read {Path.GetFileName(file)}: {e.Message}"); }
    }

    public void Save<T>(string file, T value)
    {
        var tmp = file + "." + Environment.ProcessId + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(value, Json));
        File.Move(tmp, file, overwrite: true);
    }

    /// <summary>Seals and opens the Google client secret. Both the server and the manager use the same key folder and name.</summary>
    public static IDataProtector Protector(IDataProtectionProvider p) => p.CreateProtector("Radiance.Auth.GoogleClientSecret");

    public static IDataProtectionProvider Provider(string keysDir)
    {
        var services = new ServiceCollection();
        services.AddDataProtection().SetApplicationName("Radiance").PersistKeysToFileSystem(new DirectoryInfo(keysDir));
        return services.BuildServiceProvider().GetRequiredService<IDataProtectionProvider>();
    }
}
