using System.Reflection;
using Velopack;
using Velopack.Sources;

namespace Radiance.Tray;

/// <summary>Looks for, downloads and applies updates with Velopack. Only an installed copy can update; a development run says so.</summary>
sealed class Updater(AppSettings settings)
{
    public const string Repo = "https://github.com/SpareNickels/Radiance";

    UpdateManager Manager()
    {
        var src = Environment.GetEnvironmentVariable("RADIANCE_UPDATE_SOURCE") is { Length: > 0 } e ? e : settings.UpdateSource;
        return src.Length > 0 ? new UpdateManager(src) : new UpdateManager(new GithubSource(Repo, null, settings.Prerelease));
    }

    public bool Installed => Manager().IsInstalled;

    public string Version
    {
        get
        {
            var m = Manager();
            if (m.IsInstalled && m.CurrentVersion is { } v) return v.ToString();
            var info = Assembly.GetEntryAssembly()?.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "dev";
            return info.Split('+')[0];
        }
    }

    /// <summary>The newer release, or null if this is the latest. Throws if the source cannot be reached.</summary>
    public Task<UpdateInfo?> CheckAsync() => Manager().CheckForUpdatesAsync();

    public Task DownloadAsync(UpdateInfo info, Action<int> progress) => Manager().DownloadUpdatesAsync(info, progress);

    public void ApplyAndRestart(UpdateInfo info) => Manager().ApplyUpdatesAndRestart(info.TargetFullRelease);

    /// <summary>The Velopack root of this install: Update.exe sits here, with the app in "current" beneath it.</summary>
    public static string Root => Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, ".."));
    public static string UpdateExe => Path.Combine(Root, "Update.exe");
}
