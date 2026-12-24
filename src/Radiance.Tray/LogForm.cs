using System.Diagnostics;

namespace Radiance.Tray;

/// <summary>
/// The server's log, live. Shows what it has printed so far and follows new lines as they arrive; scroll up (or tick Pause)
/// to stop it moving while you read. The same lines are also written to server.log.
/// </summary>
sealed class LogForm : Form
{
    readonly ServerHost server;
    readonly TextBox box = new()
    {
        Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Both, WordWrap = false, Dock = DockStyle.Fill,
        Font = new Font("Consolas", 9.5f), BackColor = Color.FromArgb(18, 22, 26), ForeColor = Color.FromArgb(210, 220, 225), MaxLength = 0,
    };
    readonly CheckBox pause = new() { Text = "Pause", AutoSize = true, Margin = new Padding(8, 8, 8, 0) };
    readonly CheckBox wrap = new() { Text = "Wrap lines", AutoSize = true, Margin = new Padding(8, 8, 8, 0) };
    readonly TextBox filter = new() { Width = 180, PlaceholderText = "Filter lines…", Margin = new Padding(8, 5, 8, 0) };
    readonly System.Windows.Forms.Timer tick = new() { Interval = 250 };
    long shown;          // running count of lines already in the box
    volatile bool dirty;

    public LogForm(ServerHost server)
    {
        this.server = server;
        Text = "Radiance server log"; Font = Ui.Font; Icon = Program.AppIcon; ClientSize = new Size(900, 520);
        StartPosition = FormStartPosition.CenterScreen; ShowInTaskbar = true;

        var bar = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 36, FlowDirection = FlowDirection.LeftToRight, WrapContents = false };
        var copy = new Button { Text = "Copy all", AutoSize = true, Margin = new Padding(8, 4, 0, 0) };
        var clear = new Button { Text = "Clear view", AutoSize = true, Margin = new Padding(8, 4, 0, 0) };
        var file = new Button { Text = "Open log file", AutoSize = true, Margin = new Padding(8, 4, 0, 0) };
        bar.Controls.AddRange([pause, wrap, filter, copy, clear, file]);
        Controls.Add(box); Controls.Add(bar);

        copy.Click += (_, _) => { try { Clipboard.SetText(box.Text); } catch { } };
        clear.Click += (_, _) => { box.Clear(); shown = server.Snapshot().Total; };
        file.Click += (_, _) => { try { if (File.Exists(AppPaths.ServerLog)) Process.Start(new ProcessStartInfo(AppPaths.ServerLog) { UseShellExecute = true }); } catch { } };
        wrap.CheckedChanged += (_, _) => { box.WordWrap = wrap.Checked; box.ScrollBars = wrap.Checked ? ScrollBars.Vertical : ScrollBars.Both; };
        filter.TextChanged += (_, _) => Reload();

        Action onLine = () => dirty = true;
        server.LineAdded += onLine;
        tick.Tick += (_, _) => { if (dirty && !pause.Checked) { dirty = false; Append(); } };
        tick.Start();
        FormClosed += (_, _) => { tick.Stop(); server.LineAdded -= onLine; };
        Load += (_, _) => Reload();
    }

    bool Match(string line) => filter.Text.Length == 0 || line.Contains(filter.Text, StringComparison.OrdinalIgnoreCase);

    /// <summary>Everything kept so far, from the top (first open, or the filter changed).</summary>
    void Reload()
    {
        var (lines, total) = server.Snapshot();
        shown = total;
        box.Text = string.Join(Environment.NewLine, lines.Where(Match)) + (lines.Length > 0 ? Environment.NewLine : "");
        ToEnd();
    }

    /// <summary>Just the lines that arrived since last time, followed only if you were already at the bottom.</summary>
    void Append()
    {
        var (lines, total) = server.Snapshot();
        var fresh = (int)Math.Min(lines.Length, total - shown);
        if (fresh <= 0) { shown = total; return; }
        shown = total;
        var add = lines[^fresh..].Where(Match).ToArray();
        if (add.Length == 0) return;
        var atEnd = AtEnd();
        var top = box.GetCharIndexFromPosition(new Point(0, 0));
        // Stop the box redrawing while it takes the new text, so a busy server doesn't make it flicker.
        box.SuspendLayout();
        box.AppendText(string.Join(Environment.NewLine, add) + Environment.NewLine);
        if (box.TextLength > 2_000_000) { box.Text = box.Text[^1_000_000..]; atEnd = true; }
        box.ResumeLayout();
        // Appending scrolls to the end; if you were reading further up, go back to where you were.
        if (atEnd) ToEnd(); else { box.SelectionStart = top; box.SelectionLength = 0; box.ScrollToCaret(); }
    }

    bool AtEnd()
    {
        // Within a few lines of the bottom counts as "following".
        var last = box.GetLineFromCharIndex(Math.Max(0, box.TextLength - 1));
        var first = box.GetLineFromCharIndex(box.GetCharIndexFromPosition(new Point(0, box.ClientSize.Height - 1)));
        return last - first <= 3;
    }

    void ToEnd() { box.SelectionStart = box.TextLength; box.SelectionLength = 0; box.ScrollToCaret(); }
}
