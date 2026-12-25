namespace Radiance.Tray;

/// <summary>Where things live. The data folder sits outside the install folder, so updating or reinstalling never touches it.</summary>
static class AppPaths
{
    /// <summary>Settings, downloaded catalogs and logs. Removed on uninstall only when the user asks.</summary>
    public static readonly string Data = Environment.GetEnvironmentVariable("RADIANCE_DATA")
        ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Radiance");
    public static string Settings => Path.Combine(Data, "settings.json");
    public static string Logs => Path.Combine(Data, "logs");
    public static string ServerLog => Path.Combine(Logs, "server.log");
    /// <summary>Tells the server (and so the web page) that an update is waiting: {"version":"..."}. Written only by the tray.</summary>
    public static string UpdateNote => Path.Combine(Data, "server", "update.json");
    public static string DeleteMarker => Path.Combine(Data, ".delete-on-uninstall");

    /// <summary>The folder with Radiance.Server.exe: next to the tray in an install, or set explicitly while developing.</summary>
    public static string ServerDir => Environment.GetEnvironmentVariable("RADIANCE_SERVER_DIR") ?? AppContext.BaseDirectory;
    public static string ServerExe => Path.Combine(ServerDir, "Radiance.Server.exe");
}
