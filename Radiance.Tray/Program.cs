using System.Reflection;
using Velopack;

namespace Radiance.Tray;

static class Program
{
    public static Icon AppIcon { get; private set; } = SystemIcons.Application;
    public static Icon TrayIcon { get; private set; } = SystemIcons.Application;

    [STAThread]
    static void Main(string[] args)
    {
        // Velopack handles being run by its installer and updater (install, update, uninstall) and exits when that is all it was for.
        VelopackApp.Build()
            .OnBeforeUninstallFastCallback(_ =>
            {
                // The uninstall dialog leaves a note when the user also wants their settings removed.
                try { if (File.Exists(AppPaths.DeleteMarker)) Directory.Delete(AppPaths.Data, true); } catch { }
            })
            .Run();

        using var one = new Mutex(true, @"Local\Radiance.Tray", out var first);
        var open = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\Radiance.Tray.Open");
        if (!first) { open.Set(); return; }                       // already running: ask it to show its window

        ApplicationConfiguration.Initialize();
        try
        {
            using var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("Radiance.Tray.Radiance.ico")!;
            AppIcon = new Icon(s);
            s.Position = 0;
            TrayIcon = new Icon(s, SystemInformation.SmallIconSize);
        }
        catch { /* the stock icon will do */ }

        Application.Run(new TrayContext(args.Contains("--startup"), open));
    }
}
