using System.Text.Json;
using System.Text.Json.Serialization;

namespace Radiance.Tray;

/// <summary>What the user can choose. Saved as settings.json in the data folder; a missing or damaged file means defaults.</summary>
sealed class AppSettings
{
    public const int DefaultPort = 4747;

    /// <summary>The port to serve on. It is part of the address, and the browser keeps saved layouts per address, so it is kept stable.</summary>
    public int Port { get; set; } = DefaultPort;
    /// <summary>How Radiance opens: "window" (its own window), "app" (an Edge or Chrome app-mode window) or "browser" (a tab).</summary>
    public string OpenMode { get; set; } = "window";
    /// <summary>Use radiance.localhost instead of localhost. Chrome, Edge and Firefox resolve it to this computer with no setup.</summary>
    public bool UseAlias { get; set; } = true;
    public bool StartWithWindows { get; set; }
    public bool CheckForUpdates { get; set; } = true;
    /// <summary>A web address or folder to look for updates in. Empty means the project's GitHub releases.</summary>
    public string UpdateSource { get; set; } = "";
    /// <summary>Include pre-release builds when looking for updates.</summary>
    public bool Prerelease { get; set; }
    /// <summary>The version that last ran, to say "updated to" once after an update.</summary>
    public string LastVersion { get; set; } = "";
    /// <summary>Where the Radiance window was last, so it comes back there.</summary>
    public WindowBounds? Window { get; set; }

    static readonly JsonSerializerOptions Json = new() { WriteIndented = true };

    public static AppSettings Load()
    {
        try { return JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(AppPaths.Settings)) ?? new(); }
        catch { return new(); }
    }

    public void Save()
    {
        Directory.CreateDirectory(AppPaths.Data);
        File.WriteAllText(AppPaths.Settings, JsonSerializer.Serialize(this, Json));
    }

    [JsonIgnore] public string Host => UseAlias ? "radiance.localhost" : "localhost";
    public string UrlFor(int port) => $"http://{Host}:{port}/";
}

sealed class WindowBounds { public int X { get; set; } public int Y { get; set; } public int W { get; set; } public int H { get; set; } public bool Maximized { get; set; } }
