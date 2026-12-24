using Velopack;

namespace Radiance.Tray;

static class Ui
{
    public static readonly Font Font = new("Segoe UI", 9.5f);
    public static Form Base(string title, int w, int h) => new()
    {
        Text = title, Font = Font, ClientSize = new Size(w, h), StartPosition = FormStartPosition.CenterScreen,
        FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false, ShowInTaskbar = true,
        Icon = Program.AppIcon,
    };
    public static Label Text(string s, int x, int y, int w, int h) => new() { Text = s, Left = x, Top = y, Width = w, Height = h, AutoSize = false };
}

/// <summary>
/// Radiance's own settings: the address and how it opens, starting with Windows, the version and updates, and where its data lives.
/// Everything is applied with Save, except the update check and the update itself, which act at once.
/// </summary>
sealed class SettingsForm : Form
{
    readonly AppSettings s;
    readonly Action<UpdateInfo?> onFound;
    readonly Action beforeRestart;
    Updater? checker;
    UpdateInfo? found;

    readonly NumericUpDown port;
    readonly RadioButton own, appWin, tab;
    readonly CheckBox alias, start, auto, pre;
    readonly Label status = new() { Left = 16, Top = 44, Width = 480, Height = 22 };
    readonly Button check = new() { Text = "Check for updates", Left = 16, Top = 74, Width = 140 };
    readonly Button go = new() { Text = "Update and restart", Left = 166, Top = 74, Width = 150, Visible = false };
    readonly ProgressBar bar = new() { Left = 16, Top = 108, Width = 480, Height = 14, Visible = false };
    readonly MarkdownBox notes = new() { Left = 16, Top = 128, Width = 480, Height = 150, Visible = false };

    public SettingsForm(AppSettings s, Updater updater, UpdateInfo? pending, Action<UpdateInfo?> onFound, Action beforeRestart,
                        Action uninstall, int startTab = 0, bool checkNow = false)
    {
        this.s = s; this.onFound = onFound; this.beforeRestart = beforeRestart;
        Font = Ui.Font; Text = "Radiance settings"; ClientSize = new Size(540, 470); StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false; Icon = Program.AppIcon;
        var installed = updater.Installed;

        var tabs = new TabControl { Left = 10, Top = 10, Width = 520, Height = 408 };
        var general = new TabPage("General"); var updates = new TabPage("Updates"); var data = new TabPage("Data");
        tabs.TabPages.AddRange([general, updates, data]);

        // General
        port = new NumericUpDown { Left = 136, Top = 18, Width = 80, Minimum = 1024, Maximum = 65000, Value = Math.Clamp(s.Port, 1024, 65000) };
        own = new RadioButton { Text = "In its own window", Left = 136, Top = 54, Width = 350, Checked = s.OpenMode == "window" };
        appWin = new RadioButton { Text = "In an Edge or Chrome app window", Left = 136, Top = 78, Width = 350, Checked = s.OpenMode == "app" };
        tab = new RadioButton { Text = "In a browser tab", Left = 136, Top = 102, Width = 350, Checked = s.OpenMode == "browser" };
        alias = new CheckBox { Text = "Use the address radiance.localhost", Left = 136, Top = 136, Width = 350, Checked = s.UseAlias };
        var note = new Label
        {
            Left = 16, Top = 170, Width = 480, Height = 64, ForeColor = SystemColors.GrayText,
            Text = "Saved layouts belong to an address and to where Radiance opens (its own window and each browser keep theirs). Changing the port or address starts fresh there.",
        };
        start = new CheckBox { Text = "Start Radiance when I sign in to Windows", Left = 16, Top = 248, Width = 480, Checked = s.StartWithWindows };
        var peopleNote = Ui.Text("This is the basic settings window. People and sign-in are managed in the Radiance server window (it needs the Microsoft WebView2 runtime), or from a terminal with: Radiance.Server users", 16, 290, 480, 60);
        peopleNote.ForeColor = SystemColors.GrayText;
        general.Controls.AddRange([peopleNote, Ui.Text("Port", 16, 20, 110, 22), port, Ui.Text("Open Radiance", 16, 56, 110, 22), own, appWin, tab, alias, note, start]);

        // Updates
        var version = new Label { Left = 16, Top = 16, Width = 480, Height = 24, Text = "Radiance " + updater.Version, Font = new Font(Ui.Font, FontStyle.Bold) };
        auto = new CheckBox { Text = "Check for updates automatically (about every six hours)", Left = 16, Top = 290, Width = 480, Checked = s.CheckForUpdates, Enabled = installed };
        pre = new CheckBox { Text = "Include pre-release versions", Left = 36, Top = 316, Width = 460, Checked = s.Prerelease, Enabled = installed };
        var custom = new Label { Left = 16, Top = 344, Width = 480, Height = 22, ForeColor = SystemColors.GrayText, Visible = s.UpdateSource.Length > 0, Text = "Updates come from a custom location: " + s.UpdateSource };
        updates.Controls.AddRange([version, status, check, go, bar, notes, auto, pre, custom]);
        check.Enabled = installed;
        if (!installed) status.Text = "This copy was not installed with the installer, so it cannot update itself.";
        check.Click += async (_, _) => await CheckAsync();
        go.Click += async (_, _) => await UpdateAsync();
        if (pending is not null) Show(pending, updater.Version);
        if (checkNow && installed) Shown += async (_, _) => await CheckAsync();
        pre.CheckedChanged += (_, _) => { checker = null; };

        // Data
        data.Controls.Add(Ui.Text("Your settings, downloaded catalogs and logs are kept here. Updating and uninstalling leave them alone unless you ask.", 16, 16, 480, 40));
        var path = new TextBox { Left = 16, Top = 62, Width = 480, ReadOnly = true, Text = AppPaths.Data };
        var openData = new Button { Text = "Open this folder", Left = 16, Top = 94, Width = 140 };
        var openLog = new Button { Text = "Open server log", Left = 166, Top = 94, Width = 140 };
        var unins = new Button { Text = "Uninstall Radiance…", Left = 16, Top = 160, Width = 160, Enabled = installed };
        openData.Click += (_, _) => { try { Directory.CreateDirectory(AppPaths.Data); System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(AppPaths.Data) { UseShellExecute = true }); } catch { } };
        openLog.Click += (_, _) => { try { if (File.Exists(AppPaths.ServerLog)) System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(AppPaths.ServerLog) { UseShellExecute = true }); } catch { } };
        unins.Click += (_, _) => { DialogResult = DialogResult.Cancel; BeginInvoke(uninstall); Close(); };
        data.Controls.AddRange([path, openData, openLog, unins]);

        var ok = new Button { Text = "Save", Left = 360, Top = 430, Width = 80, DialogResult = DialogResult.OK };
        var cancel = new Button { Text = "Close", Left = 450, Top = 430, Width = 80, DialogResult = DialogResult.Cancel };
        Controls.AddRange([tabs, ok, cancel]);
        AcceptButton = ok; CancelButton = cancel;
        tabs.SelectedIndex = Math.Clamp(startTab, 0, tabs.TabCount - 1);

        FormClosing += (_, _) =>
        {
            if (DialogResult != DialogResult.OK) return;
            s.Port = int.TryParse(port.Text, out var typed) ? Math.Clamp(typed, 1024, 65000) : (int)port.Value; s.OpenMode = own.Checked ? "window" : appWin.Checked ? "app" : "browser"; s.UseAlias = alias.Checked;
            s.StartWithWindows = start.Checked; s.CheckForUpdates = auto.Checked; s.Prerelease = pre.Checked;
        };
    }

    /// <summary>Uses what the boxes say now, so ticking "pre-release" and checking works before anything is saved.</summary>
    Updater Checker() => checker ??= new Updater(new AppSettings { Prerelease = pre.Checked, UpdateSource = s.UpdateSource });

    async Task CheckAsync()
    {
        check.Enabled = go.Enabled = false; status.Text = "Checking…";
        try { Show(await Checker().CheckAsync(), Checker().Version); }
        catch (Exception e) { status.Text = "Could not check for updates: " + e.Message; }
        check.Enabled = go.Enabled = true;
    }

    void Show(UpdateInfo? info, string current)
    {
        found = info; onFound(info);
        go.Visible = notes.Visible = info is not null;
        if (info is null) { status.Text = $"You have the latest version ({current})."; return; }
        var next = info.TargetFullRelease;
        status.Text = $"Radiance {next.Version} is available.";
        go.Text = $"Update to {next.Version} and restart";
        go.Width = 200;
        notes.SetMarkdown(string.IsNullOrWhiteSpace(next.NotesMarkdown) ? "No release notes." : next.NotesMarkdown);
    }

    async Task UpdateAsync()
    {
        if (found is null) return;
        var u = Checker();
        check.Enabled = go.Enabled = false; bar.Visible = true; status.Text = "Downloading…";
        try
        {
            await u.DownloadAsync(found, p => { if (IsHandleCreated) BeginInvoke(() => bar.Value = Math.Clamp(p, 0, 100)); });
            status.Text = "Restarting…";
            beforeRestart();
            u.ApplyAndRestart(found);
        }
        catch (Exception e)
        {
            status.Text = "The update did not work: " + e.Message; check.Enabled = go.Enabled = true; bar.Visible = false;
        }
    }
}

/// <summary>
/// Shows the small Markdown the release notes are written in (## and ### headings, "- " bullets, **bold**, *italic* and `code`)
/// as formatted text, instead of a wall of symbols.
/// </summary>
sealed class MarkdownBox : RichTextBox
{
    static readonly System.Text.RegularExpressions.Regex Spans = new(@"(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)");

    public MarkdownBox()
    {
        ReadOnly = true; BorderStyle = BorderStyle.FixedSingle; BackColor = SystemColors.Window; DetectUrls = false;
        ScrollBars = RichTextBoxScrollBars.Vertical; Font = Ui.Font; TabStop = false;
    }

    void Write(string text, FontStyle style = FontStyle.Regular, float? size = null, string? family = null)
    {
        Select(TextLength, 0);
        SelectionFont = new Font(family ?? Font.FontFamily.Name, size ?? Font.Size, style);
        SelectedText = text;
    }

    void Inline(string text, FontStyle baseStyle = FontStyle.Regular, float? size = null)
    {
        foreach (var part in Spans.Split(text))
        {
            if (part.Length == 0) continue;
            if (part.StartsWith("**") && part.EndsWith("**") && part.Length > 4) Write(part[2..^2], baseStyle | FontStyle.Bold, size);
            else if (part.StartsWith('`') && part.EndsWith('`') && part.Length > 2) Write(part[1..^1], baseStyle, size ?? Font.Size, "Consolas");
            else if (part.StartsWith('*') && part.EndsWith('*') && part.Length > 2) Write(part[1..^1], baseStyle | FontStyle.Italic, size);
            else Write(part, baseStyle, size);
        }
    }

    public void SetMarkdown(string markdown)
    {
        Clear();
        var first = true;
        foreach (var raw in markdown.Replace("\r\n", "\n").Split('\n'))
        {
            var line = raw.TrimEnd();
            if (line.Length == 0) continue;
            if (!first) Write("\n");
            first = false;
            Select(TextLength, 0); SelectionBullet = false; SelectionIndent = 0; SelectionHangingIndent = 0;
            if (line.StartsWith("### ")) { Write("\n"); Inline(line[4..], FontStyle.Bold, Font.Size + 0.5f); }
            else if (line.StartsWith("## ")) { Inline(line[3..], FontStyle.Bold, Font.Size + 2.5f); }
            else if (line.StartsWith("- "))
            {
                Select(TextLength, 0); SelectionBullet = true; SelectionIndent = 14; SelectionHangingIndent = 0; BulletIndent = 12;
                Inline(line[2..]);
            }
            else { Write("\n"); Inline(line); }
        }
        Select(0, 0); ScrollToCaret();
    }
}

/// <summary>Asks how thoroughly to uninstall. The program always goes; the user's settings go only if they say so.</summary>
sealed class UninstallForm : Form
{
    public bool DeleteData => deleteData.Checked;
    readonly CheckBox deleteData;

    public UninstallForm()
    {
        Font = Ui.Font; Text = "Uninstall Radiance"; ClientSize = new Size(480, 300); StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false; Icon = Program.AppIcon;
        var msg = new Label
        {
            Left = 20, Top = 16, Width = 440, Height = 120,
            Text = "This removes the Radiance program from this computer.\n\nYour settings and downloaded catalogs stay in\n" + AppPaths.Data + "\nso a later install picks up where you left off.",
        };
        deleteData = new CheckBox { Text = "Also delete my settings and downloaded data", Left = 20, Top = 142, Width = 440 };
        var browser = new Label
        {
            Left = 20, Top = 176, Width = 440, Height = 70, ForeColor = SystemColors.GrayText,
            Text = "Layouts saved in the Radiance window go with \"delete my data\". Layouts saved in a browser stay in that browser: clear its site data for this address to remove them.",
        };
        var ok = new Button { Text = "Uninstall", Left = 290, Top = 258, Width = 90, DialogResult = DialogResult.OK };
        var cancel = new Button { Text = "Cancel", Left = 390, Top = 258, Width = 70, DialogResult = DialogResult.Cancel };
        Controls.AddRange([msg, deleteData, browser, ok, cancel]);
        AcceptButton = cancel; CancelButton = cancel;
    }
}
