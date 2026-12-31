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
    readonly System.Windows.Forms.Timer requestTimer = new() { Interval = 1000 };
    readonly ToolStripMenuItem status = new() { Enabled = false };
    readonly ToolStripMenuItem update = new() { Visible = false, Font = new Font(Ui.Font, FontStyle.Bold) };
    readonly ToolStripMenuItem check = new("Check for updates…");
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
            check,
            new ToolStripMenuItem("Settings…", null, (_, _) => ShowAdmin("general")),
            new ToolStripMenuItem($"Radiance {updater.Version}") { Enabled = false },
            new ToolStripSeparator(),
            new ToolStripMenuItem("Quit Radiance", null, (_, _) => Quit()),
        ]);
        update.Click += (_, _) => ShowAdmin("updates");
        check.Click += (_, _) => ShowAdmin("updates", true);

        icon = new NotifyIcon { Icon = Program.TrayIcon, Text = "Radiance", ContextMenuStrip = menu, Visible = true };
        icon.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) OpenUi(); };
        icon.BalloonTipClicked += (_, _) => { var a = balloonClick; balloonClick = null; a?.Invoke(); };

        server.Changed += () => { if (ui.IsHandleCreated) ui.BeginInvoke(Refresh); };
        // A second launch of the app asks this one to show its window instead of starting another server.
        new Thread(() => { while (openSignal.WaitOne()) { if (ui.IsHandleCreated) ui.BeginInvoke(OpenUi); } }) { IsBackground = true }.Start();

        updateTimer.Tick += async (_, _) => await CheckQuietlyAsync();
        updateTimer.Start();
        requestTimer.Tick += (_, _) => { CheckForRequest(); CheckForOpen(); };
        requestTimer.Start();
        var first = new System.Windows.Forms.Timer { Interval = 20_000 };
        first.Tick += async (_, _) => { first.Stop(); first.Dispose(); await CheckQuietlyAsync(); };
        first.Start();

        ApplyAutostart();
        Refresh();
        // Opens the sign-in database before the server starts, so an older install's people and options are brought in first.
        try { people.Settings(); } catch (Exception e) { TrayLog.Write("The sign-in database could not be opened: " + e.Message); }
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

    LogForm? logForm;
    void ShowLog()
    {
        if (logForm is { IsDisposed: false }) { logForm.WindowState = FormWindowState.Normal; logForm.Activate(); return; }
        logForm = new LogForm(server);
        logForm.Show();
    }

    void Balloon(string title, string text, Action? click = null)
    {
        balloonClick = click;
        icon.ShowBalloonTip(6000, title, text, ToolTipIcon.Info);
    }

    // ── Settings ──────────────────────────────────────────────────────────────

    AdminWindow? admin;
    readonly Radiance.Shared.Auth.AuthManager people = new(Path.Combine(AppPaths.Data, "server"));

    /// <summary>
    /// The server settings window: the web app's own page, loaded from the install folder and opened only from here. It works
    /// whether or not the server is running. If it cannot be shown (no WebView2) the basic Windows settings window is used.
    /// </summary>
    void ShowAdmin(string tab, bool check = false)
    {
        if (admin is { IsDisposed: false })
        {
            admin.NavigateTo(AdminWindow.PageUrl(tab, check));
            if (admin.WindowState == FormWindowState.Minimized) admin.WindowState = FormWindowState.Normal;
            admin.Activate();
            return;
        }
        var w = new AdminWindow(AdminWindow.PageUrl(tab, check), AdminCommand);
        w.Unavailable += why => { Balloon("Radiance could not open its server settings", why + " Using the basic settings window instead."); ShowClassicSettings(tab == "updates" ? 1 : 0, check); };
        w.FormClosed += (_, _) => { if (ReferenceEquals(admin, w)) admin = null; w.Dispose(); };
        admin = w;
        w.Show();
        w.Activate();
    }

    // ── How the radio is shared ───────────────────────────────────────────────

    readonly Radiance.Shared.Settings.ServerSettingsFile sharing = new(Path.Combine(AppPaths.Data, "server"));
    static readonly System.Text.Json.JsonSerializerOptions Web = new(System.Text.Json.JsonSerializerDefaults.Web);

    object SaveSharing(System.Text.Json.JsonElement args)
    {
        var next = System.Text.Json.JsonSerializer.Deserialize<Radiance.Shared.Settings.ServerSettings>(args, Web)
            ?? throw new InvalidOperationException("Nothing to save.");
        // Turning this on with no owner who can sign in would leave nobody able to run the radio.
        if (next.RequireSignInHere && !sharing.Current.RequireSignInHere && !AnOwnerCanSignIn())
            throw new InvalidOperationException("Add an owner with a password or a Google address first, under People & sign-in.");
        sharing.Save(next);
        return sharing.Current;
    }

    bool AnOwnerCanSignIn()
    {
        var google = people.Settings().GoogleEnabled;
        return people.Users().Any(u => u.Role == "owner" && !u.Disabled && (u.PasswordHash is not null || (google && !string.IsNullOrEmpty(u.Email))));
    }

    DateTime requestSeen = DateTime.UtcNow, openSeen = DateTime.UtcNow;

    // ── The radios ────────────────────────────────────────────────────────────

    readonly Radiance.Shared.Settings.RadioProfiles radioProfiles = new(Path.Combine(AppPaths.Data, "server", "radio-profiles.json"));
    readonly Radiance.Shared.Settings.KnownRadios knownRadios = new(Path.Combine(AppPaths.Data, "server", "known-radios.json"));

    object RadioList() => knownRadios.List().Select(r => new { r.Id, r.Capabilities, profile = radioProfiles.Get(r.Id) }).ToArray();

    object SaveRadio(System.Text.Json.JsonElement args)
    {
        var known = knownRadios.List().FirstOrDefault(r => r.Id == Str(args, "id"))
            ?? throw new InvalidOperationException("That radio is not known here any more. Connect it in Radiance again.");
        var profile = System.Text.Json.JsonSerializer.Deserialize<Radiance.Shared.RadioProfile>(args.GetProperty("profile"), Web)
            ?? throw new InvalidOperationException("Nothing to save.");
        radioProfiles.Save(known.Id, Radiance.Shared.Settings.RadioProfiles.Checked(profile, known.Capabilities));
        return RadioList();
    }

    /// <summary>A page on this computer asked for the server window.</summary>
    void CheckForOpen()
    {
        try
        {
            var path = Path.Combine(AppPaths.Data, "server", Radiance.Shared.Settings.OpenWindowNote.FileName);
            var written = File.Exists(path) ? File.GetLastWriteTimeUtc(path) : DateTime.MinValue;
            if (written <= openSeen) return;
            openSeen = written;
            var note = System.Text.Json.JsonSerializer.Deserialize<Radiance.Shared.Settings.OpenWindowNote>(File.ReadAllText(path));
            if (note is null || DateTimeOffset.UtcNow - note.At > TimeSpan.FromSeconds(30)) return;
            ShowAdmin(note.Tab == "radio" ? "radio" : "general");
            // The browser has the focus and Windows will not let another program take it, but it may be put on top.
            if (admin is { IsDisposed: false } w) { w.TopMost = true; w.TopMost = false; }
        }
        catch { /* half written: the next look will read it */ }
    }

    /// <summary>The server leaves a note when someone asks an owner for the controls: show it as a Windows notification.</summary>
    void CheckForRequest()
    {
        try
        {
            var path = Path.Combine(AppPaths.Data, "server", Radiance.Shared.Settings.ControlRequestNote.FileName);
            var written = File.Exists(path) ? File.GetLastWriteTimeUtc(path) : DateTime.MinValue;
            if (written <= requestSeen) return;
            requestSeen = written;
            var note = System.Text.Json.JsonSerializer.Deserialize<Radiance.Shared.Settings.ControlRequestNote>(File.ReadAllText(path));
            if (note is null || DateTimeOffset.UtcNow - note.At > TimeSpan.FromSeconds(30)) return;
            Balloon(note.Name + " is asking for the radio controls", "From " + note.Device + ". Click to open Radiance and answer.", OpenUi);
        }
        catch { /* half written: the next look will read it */ }
    }

    // What the admin page may ask of the tray, by name. Anything else is refused.
    async Task<object?> AdminCommand(string cmd, System.Text.Json.JsonElement args, Action<object> emit)
    {
        switch (cmd)
        {
            case "state": return AdminState();
            case "save":
            {
                int oldPort = settings.Port; bool oldAlias = settings.UseAlias;
                if (args.TryGetProperty("port", out var p) && p.TryGetInt32(out var np)) settings.Port = Math.Clamp(np, 1024, 65000);
                if (args.TryGetProperty("openMode", out var m) && m.GetString() is "window" or "app" or "browser") settings.OpenMode = m.GetString()!;
                if (args.TryGetProperty("useAlias", out var al)) settings.UseAlias = al.GetBoolean();
                if (args.TryGetProperty("startWithWindows", out var sw)) settings.StartWithWindows = sw.GetBoolean();
                if (args.TryGetProperty("checkForUpdates", out var cu)) settings.CheckForUpdates = cu.GetBoolean();
                if (args.TryGetProperty("prerelease", out var pr)) settings.Prerelease = pr.GetBoolean();
                settings.Save(); ApplyAutostart();
                if (settings.Port != oldPort) _ = StartServerAsync(false);
                else if (settings.UseAlias != oldAlias) { Refresh(); OpenUi(); }
                else Refresh();
                return AdminState();
            }
            case "check":
            {
                if (!updater.Installed) throw new InvalidOperationException("This copy was not installed with the installer, so it cannot update itself.");
                var info = await updater.CheckAsync();
                Found(info);
                return AdminState();
            }
            case "update":
            {
                if (pending is not { } info) throw new InvalidOperationException("There is no update to install. Check for updates first.");
                await updater.DownloadAsync(info, pct => emit(new { @event = "progress", value = Math.Clamp(pct, 0, 100) }));
                window?.Close(); server.Stop(); icon.Visible = false;
                updater.ApplyAndRestart(info);
                return null;
            }
            // People and sign-in: this tray writes the files, and the server reads them (within a couple of seconds).
            case "people": return PeopleState();
            case "personAdd":
                people.Create(Str(args, "username"), Str(args, "displayName"), Str(args, "email"), Str(args, "role"), Str(args, "password"), Bool(args, "canTune") ?? false);
                return PeopleState();
            case "personEdit":
                people.Update(Str(args, "id") ?? "", Str(args, "displayName"), Str(args, "email"), Str(args, "role"), Str(args, "password"),
                    args.TryGetProperty("disabled", out var dis) && dis.ValueKind is System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False ? dis.GetBoolean() : null, Bool(args, "canTune"));
                return PeopleState();
            case "personRemove": people.Delete(Str(args, "id") ?? ""); return PeopleState();
            case "authSave":
                people.UpdateSettings(Bool(args, "allowGuests"), Bool(args, "googleEnabled"), Str(args, "googleClientId"), Str(args, "googleClientSecret"),
                    args.TryGetProperty("allowedDomains", out var dm) && dm.ValueKind == System.Text.Json.JsonValueKind.Array ? dm.EnumerateArray().Select(x => x.GetString() ?? "").ToList() : null, Str(args, "publicAddress"));
                return PeopleState();
            case "sharing": return sharing.Current;
            case "sharingSave": return SaveSharing(args);
            case "radios": return RadioList();
            case "radioSave": return SaveRadio(args);
            case "restartServer": _ = StartServerAsync(false); return null;
            case "openData": try { Directory.CreateDirectory(AppPaths.Data); Process.Start(new ProcessStartInfo(AppPaths.Data) { UseShellExecute = true }); } catch { } return null;
            case "openLog": ShowLog(); return null;
            case "uninstall": BeginInvoke(Uninstall); return null;
            default: throw new InvalidOperationException("Unknown request: " + cmd);
        }
    }

    static string? Str(System.Text.Json.JsonElement a, string name) =>
        a.ValueKind == System.Text.Json.JsonValueKind.Object && a.TryGetProperty(name, out var v) && v.ValueKind == System.Text.Json.JsonValueKind.String ? v.GetString() : null;
    static bool? Bool(System.Text.Json.JsonElement a, string name) =>
        a.ValueKind == System.Text.Json.JsonValueKind.Object && a.TryGetProperty(name, out var v) && v.ValueKind is System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False ? v.GetBoolean() : null;

    object PeopleState()
    {
        var s = people.Settings();
        return new
        {
            users = people.Users().Select(u => new { u.Id, u.Username, u.DisplayName, u.Email, u.Role, u.CanTune, u.Disabled, hasPassword = u.PasswordHash is not null, u.LastLoginUtc, u.AddedBy }),
            members = people.Members().Select(m => new { m.Email, m.Name, m.LastLoginUtc }),
            settings = new { s.PublicAddress, s.AllowGuests, s.GoogleEnabled, s.GoogleClientId, googleHasSecret = !string.IsNullOrEmpty(s.GoogleClientSecret), s.AllowedDomains },
        };
    }

    void BeginInvoke(Action a) { if (ui.IsHandleCreated) ui.BeginInvoke(a); }

    object AdminState() => new
    {
        port = settings.Port, openMode = settings.OpenMode, useAlias = settings.UseAlias, startWithWindows = settings.StartWithWindows,
        checkForUpdates = settings.CheckForUpdates, prerelease = settings.Prerelease, updateSource = settings.UpdateSource,
        version = updater.Version, installed = updater.Installed, dataPath = AppPaths.Data,
        address = settings.UrlFor(server.Port), serverPort = server.Port,
        pending = pending is null ? null : new { version = pending.TargetFullRelease.Version.ToString(), notes = pending.TargetFullRelease.NotesMarkdown ?? "" },
    };

    void ShowClassicSettings(int tab = 0, bool checkNow = false)
    {
        int port = settings.Port; bool alias = settings.UseAlias;
        using var f = new SettingsForm(settings, updater, pending, Found, () => { window?.Close(); server.Stop(); icon.Visible = false; }, Uninstall, tab, checkNow);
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
        update.Visible = info is not null; check.Visible = info is null;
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
            pending = info; update.Text = $"Update to {info.TargetFullRelease.Version}…"; update.Visible = true; check.Visible = false; PublishPending();
            var v = info.TargetFullRelease.Version.ToString();
            if (notified != v) { notified = v; Balloon("Radiance " + v + " is available", "Click to see what is new and update.", () => ShowAdmin("updates")); }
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
        window?.Close(); admin?.Close();
        server.Stop();
        icon.Visible = false;
        ExitThread();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { icon.Dispose(); server.Dispose(); updateTimer.Dispose(); requestTimer.Dispose(); ui.Dispose(); }
        base.Dispose(disposing);
    }
}
