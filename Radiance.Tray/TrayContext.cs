using System.Diagnostics;
using Microsoft.Win32;
using Velopack;

namespace Radiance.Tray;

/// <summary>The whole app: a tray icon with a menu, the server it keeps running, and the update and uninstall flows.</summary>
sealed class TrayContext : ApplicationContext
{
    readonly AppSettings settings = AppSettings.Load();
    readonly ServerHost server = new();
    readonly Updater updater;
    readonly NotifyIcon icon;
    readonly Control ui = new();                    // to hop back onto the UI thread
    readonly System.Windows.Forms.Timer updateTimer = new() { Interval = 6 * 60 * 60 * 1000 };
    readonly ToolStripMenuItem status = new() { Enabled = false };
    readonly ToolStripMenuItem update = new() { Visible = false, Font = new Font(Ui.Font, FontStyle.Bold) };
    readonly ToolStripMenuItem uninstall = new("Uninstall…");
    readonly bool background;
    UpdateInfo? pending;
    string? notified;
    Action? balloonClick;

    public TrayContext(bool background, EventWaitHandle openSignal)
    {
        this.background = background;
        updater = new Updater(settings);
        _ = ui.Handle;

        var menu = new ContextMenuStrip { Font = Ui.Font };
        var open = new ToolStripMenuItem("Open Radiance", null, (_, _) => OpenUi()) { Font = new Font(Ui.Font, FontStyle.Bold) };
        menu.Items.AddRange([
            status, new ToolStripSeparator(),
            open,
            new ToolStripMenuItem("Open in the browser", null, (_, _) => OpenIn("browser")),
            new ToolStripMenuItem("Copy address", null, (_, _) => { try { Clipboard.SetText(settings.UrlFor(server.Port)); } catch { } }),
            new ToolStripSeparator(),
            new ToolStripMenuItem("Restart server", null, async (_, _) => await StartServerAsync(false)),
            new ToolStripMenuItem("View server log", null, (_, _) => ShowLog()),
            new ToolStripSeparator(),
            update,
            new ToolStripMenuItem("Check for updates…", null, (_, _) => ShowSettings(1, true)),
            new ToolStripMenuItem("Settings…", null, (_, _) => ShowSettings()),
            new ToolStripMenuItem($"Radiance {updater.Version}") { Enabled = false },
            new ToolStripSeparator(),
            uninstall,
            new ToolStripMenuItem("Quit Radiance", null, (_, _) => Quit()),
        ]);
        update.Click += (_, _) => ShowSettings(1, false);
        uninstall.Click += (_, _) => Uninstall();
        uninstall.Visible = updater.Installed;

        icon = new NotifyIcon { Icon = Program.TrayIcon, Text = "Radiance", ContextMenuStrip = menu, Visible = true };
        icon.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) OpenUi(); };
        icon.BalloonTipClicked += (_, _) => { var a = balloonClick; balloonClick = null; a?.Invoke(); };

        server.Changed += () => { if (ui.IsHandleCreated) ui.BeginInvoke(Refresh); };
        // A second launch of the app asks this one to show its window instead of starting another server.
        new Thread(() => { while (openSignal.WaitOne()) { if (ui.IsHandleCreated) ui.BeginInvoke(OpenUi); } }) { IsBackground = true }.Start();

        updateTimer.Tick += async (_, _) => await CheckQuietlyAsync();
        updateTimer.Start();
        var first = new System.Windows.Forms.Timer { Interval = 20_000 };
        first.Tick += async (_, _) => { first.Stop(); first.Dispose(); await CheckQuietlyAsync(); };
        first.Start();

        ApplyAutostart();
        Refresh();
        _ = StartServerAsync(!background);
        SayIfUpdated();
    }

    // ── The server ────────────────────────────────────────────────────────────

    async Task StartServerAsync(bool openWhenReady)
    {
        int port;
        try { port = ServerHost.PickPort(settings.Port); }
        catch (Exception e) { Balloon("Radiance could not start", e.Message); return; }
        if (port != settings.Port)
            Balloon("Port " + settings.Port + " is busy", $"Radiance is using {port} this time. Layouts saved under the usual address will not appear here. Pick another port in Settings if this keeps happening.");
        await server.StartAsync(port);
        if (server.State == ServerState.Running && window is { IsDisposed: false }) window.NavigateTo(settings.UrlFor(port));
        if (server.State == ServerState.Running && openWhenReady) OpenUi();
        else if (server.State == ServerState.Failed) Balloon("Radiance stopped", server.Problem ?? "The server did not start.", ShowLog);
    }

    void OpenUi()
    {
        if (server.State == ServerState.Running) OpenIn(settings.OpenMode);
        else if (server.State == ServerState.Starting) Balloon("Radiance is starting", "It will open in a moment.");
        else Balloon("Radiance is not running", server.Problem ?? "Choose Restart server from the tray menu.", ShowLog);
    }

    AppWindow? window;

    void OpenIn(string mode)
    {
        var url = settings.UrlFor(server.Port);
        if (mode == "window") { ShowWindow(url); return; }
        if (mode == "app" && Opener.OpenApp(url)) return;
        Opener.OpenInBrowser(url);
    }

    /// <summary>Shows Radiance's own window, or brings it forward if it is already open.</summary>
    void ShowWindow(string url)
    {
        if (window is { IsDisposed: false })
        {
            window.NavigateTo(url);
            if (window.WindowState == FormWindowState.Minimized) window.WindowState = FormWindowState.Normal;
            window.Activate();
            return;
        }
        var w = new AppWindow(settings, url);
        w.Unavailable += why =>
        {
            // No WebView2 here: still open Radiance, in an app-style window or a tab, and say why once.
            Balloon("Radiance could not open its own window", why + " Opening it in a browser instead.");
            if (!Opener.OpenApp(url)) Opener.OpenInBrowser(url);
        };
        w.FormClosed += (_, _) => { if (ReferenceEquals(window, w)) window = null; w.Dispose(); };
        window = w;
        w.Show();
        w.Activate();
    }

    void Refresh()
    {
        var text = server.State switch
        {
            ServerState.Running => "Running at " + settings.Host + ":" + server.Port,
            ServerState.Starting => "Starting…",
            ServerState.Failed => "Problem: " + (server.Problem ?? "stopped"),
            _ => "Stopped",
        };
        status.Text = text.Length > 70 ? text[..70] + "…" : text;
        icon.Text = ("Radiance — " + (server.State == ServerState.Running ? "running" : server.State.ToString().ToLowerInvariant()));
    }

    static void ShowLog()
    {
        try { if (File.Exists(AppPaths.ServerLog)) Process.Start(new ProcessStartInfo(AppPaths.ServerLog) { UseShellExecute = true }); } catch { }
    }

    void Balloon(string title, string text, Action? click = null)
    {
        balloonClick = click;
        icon.ShowBalloonTip(6000, title, text, ToolTipIcon.Info);
    }

    // ── Settings ──────────────────────────────────────────────────────────────

    void ShowSettings(int tab = 0, bool checkNow = false)
    {
        int port = settings.Port; bool alias = settings.UseAlias;
        using var people = server.State == ServerState.Running ? new PeopleClient(server.Port, server.ControlKey) : null;
        using var f = new SettingsForm(settings, updater, pending, Found, () => { window?.Close(); server.Stop(); icon.Visible = false; }, Uninstall, people, tab, checkNow);
        if (f.ShowDialog() != DialogResult.OK) return;
        settings.Save(); ApplyAutostart();
        if (settings.Port != port) _ = StartServerAsync(true);
        else if (settings.UseAlias != alias) { Refresh(); OpenUi(); }
        else Refresh();
    }

    /// <summary>The settings window found out whether a newer version exists: keep the menu in step.</summary>
    void Found(UpdateInfo? info)
    {
        pending = info;
        update.Visible = info is not null;
        if (info is not null) update.Text = $"Update to {info.TargetFullRelease.Version}…";
        PublishPending();
    }

    /// <summary>Leaves a note in the data folder for the server to read, so the web page can show "update available". Removed when there is none.</summary>
    void PublishPending()
    {
        try
        {
            if (pending is null) { File.Delete(AppPaths.UpdateNote); return; }
            Directory.CreateDirectory(Path.GetDirectoryName(AppPaths.UpdateNote)!);
            File.WriteAllText(AppPaths.UpdateNote, System.Text.Json.JsonSerializer.Serialize(new { version = pending.TargetFullRelease.Version.ToString() }));
        }
        catch { /* the badge is a nicety */ }
    }

    /// <summary>"Start with Windows" is a per-user Run entry, so it needs no administrator rights.</summary>
    void ApplyAutostart()
    {
        try
        {
            using var k = Registry.CurrentUser.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Run", true);
            if (k is null) return;
            if (settings.StartWithWindows && Environment.ProcessPath is { } exe) k.SetValue("Radiance", $"\"{exe}\" --startup");
            else k.DeleteValue("Radiance", false);
        }
        catch { /* not worth stopping for */ }
    }

    // ── Updates ───────────────────────────────────────────────────────────────

    void SayIfUpdated()
    {
        var v = updater.Version;
        if (settings.LastVersion.Length > 0 && settings.LastVersion != v) Balloon("Radiance was updated", "You now have " + v + ".");
        if (settings.LastVersion != v) { settings.LastVersion = v; settings.Save(); }
    }

    async Task CheckQuietlyAsync()
    {
        if (!settings.CheckForUpdates || !updater.Installed) return;
        try
        {
            var info = await updater.CheckAsync();
            if (info is null) return;
            pending = info; update.Text = $"Update to {info.TargetFullRelease.Version}…"; update.Visible = true; PublishPending();
            var v = info.TargetFullRelease.Version.ToString();
            if (notified != v) { notified = v; Balloon("Radiance " + v + " is available", "Click to see what is new and update.", () => ShowSettings(1, false)); }
        }
        catch { /* offline or no feed: try again later */ }
    }

    // ── Leaving ───────────────────────────────────────────────────────────────

    void Uninstall()
    {
        using var f = new UninstallForm();
        if (f.ShowDialog() != DialogResult.OK) return;
        try { if (f.DeleteData) { Directory.CreateDirectory(AppPaths.Data); File.WriteAllText(AppPaths.DeleteMarker, "delete"); } }
        catch { }
        window?.Close();
        server.Stop();
        try { Process.Start(new ProcessStartInfo(Updater.UpdateExe, "--uninstall") { UseShellExecute = false }); }
        catch { Opener.OpenInBrowser("ms-settings:appsfeatures"); }       // Windows' own list, if our uninstaller cannot be found
        Quit();
    }

    void Quit()
    {
        window?.Close();
        server.Stop();
        icon.Visible = false;
        ExitThread();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { icon.Dispose(); server.Dispose(); updateTimer.Dispose(); ui.Dispose(); }
        base.Dispose(disposing);
    }
}
