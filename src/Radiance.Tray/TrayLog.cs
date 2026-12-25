namespace Radiance.Tray;

/// <summary>A small log of what the tray itself had trouble with (the server has its own, server.log), so "it did not open" can be explained.</summary>
static class TrayLog
{
    public static void Write(string message)
    {
        try
        {
            Directory.CreateDirectory(AppPaths.Logs);
            File.AppendAllText(Path.Combine(AppPaths.Logs, "tray.log"), $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {message}{Environment.NewLine}");
        }
        catch { /* a log must never be the thing that fails */ }
    }
}
