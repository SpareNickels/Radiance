using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Radiance.Tray;

/// <summary>
/// Radiance in a window of its own: the Microsoft Edge engine (WebView2) inside a plain window, with no tabs or address bar.
/// Closing it closes the page (so audio stops); the server and tray carry on. It keeps its own saved layouts, separate from any browser.
/// </summary>
sealed class AppWindow : Form
{
    static readonly Color Back = Color.FromArgb(10, 13, 15);
    readonly WebView2 view = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Back };
    readonly AppSettings settings;
    string url;

    /// <summary>Raised when the window cannot be used (no WebView2 runtime, say) so the caller can open the page another way.</summary>
    public event Action<string>? Unavailable;

    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); DarkTitle.Apply(Handle); }

    public AppWindow(AppSettings settings, string url)
    {
        this.settings = settings; this.url = url;
        Text = "Radiance"; Icon = Program.AppIcon; BackColor = Back;
        Controls.Add(view);
        RestoreSavedBounds();
        Shown += async (_, _) => await InitAsync();
        FormClosing += (_, _) => SaveBounds();
    }

    public void NavigateTo(string newUrl)
    {
        if (newUrl == url) return;
        url = newUrl;
        if (view.CoreWebView2 is not null) view.CoreWebView2.Navigate(url);
    }

    async Task InitAsync()
    {
        try
        {
            await view.EnsureCoreWebView2Async(await WebViewHost.EnvironmentAsync());
        }
        catch (Exception e)
        {
            TrayLog.Write("The Radiance window could not open: " + e);
            Unavailable?.Invoke(e is WebView2RuntimeNotFoundException ? "The Microsoft WebView2 runtime is not installed." : e.Message);
            Close();
            return;
        }

        var core = view.CoreWebView2;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.IsZoomControlEnabled = true;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;

        // Links to other sites open in the real browser, so this window only ever shows Radiance.
        core.NewWindowRequested += (_, e) => { e.Handled = true; Opener.OpenInBrowser(e.Uri); };
        core.NavigationStarting += (_, e) =>
        {
            if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && !IsOurs(u)) { e.Cancel = true; Opener.OpenInBrowser(e.Uri); }
        };
        core.Settings.AreDevToolsEnabled = false;
        // This is an app window, not a browser: keep only the editing commands in the right-click menu (no "open in browser tab",
        // "view source", "inspect", "save as" and the like), and no menu at all where there is nothing to edit.
        core.ContextMenuRequested += (_, e) =>
        {
            var keep = new HashSet<string> { "cut", "copy", "paste", "pasteAsPlainText", "selectAll", "undo", "redo" };
            for (var i = e.MenuItems.Count - 1; i >= 0; i--)
                if (e.MenuItems[i].Kind != CoreWebView2ContextMenuItemKind.Separator && !keep.Contains(e.MenuItems[i].Name)) e.MenuItems.RemoveAt(i);
            while (e.MenuItems.Count > 0 && e.MenuItems[0].Kind == CoreWebView2ContextMenuItemKind.Separator) e.MenuItems.RemoveAt(0);
            while (e.MenuItems.Count > 0 && e.MenuItems[^1].Kind == CoreWebView2ContextMenuItemKind.Separator) e.MenuItems.RemoveAt(e.MenuItems.Count - 1);
            if (e.MenuItems.Count == 0) e.Handled = true;
        };

        // The page shows how far it is zoomed (Ctrl + scroll) and can put it back to 100%.
        view.ZoomFactorChanged += (_, _) => PostZoom();
        core.NavigationCompleted += (_, _) => PostZoom();
        core.WebMessageReceived += (_, e) => HandleMessage(e);
        core.DocumentTitleChanged += (_, _) => { };                 // the window keeps the name "Radiance"
        core.Navigate(url);
    }

    void Post(object message) { try { if (view.CoreWebView2 is { } c) c.PostWebMessageAsJson(System.Text.Json.JsonSerializer.Serialize(message)); } catch { } }
    void PostZoom() => Post(new { @event = "zoom", value = view.ZoomFactor });

    void HandleMessage(CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!Uri.TryCreate(e.Source, UriKind.Absolute, out var src) || !IsOurs(src)) return;
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(e.WebMessageAsJson);
            var id = doc.RootElement.GetProperty("id").GetString();
            switch (doc.RootElement.GetProperty("cmd").GetString())
            {
                case "zoom": Post(new { id, ok = true, data = view.ZoomFactor }); break;
                case "resetZoom": view.ZoomFactor = 1.0; Post(new { id, ok = true, data = 1.0 }); PostZoom(); break;
                case "setZoom":
                    view.ZoomFactor = Math.Clamp(doc.RootElement.GetProperty("args").GetProperty("value").GetDouble(), 0.25, 5.0);
                    Post(new { id, ok = true, data = view.ZoomFactor }); PostZoom(); break;
                default: Post(new { id, ok = false, error = "Not available here." }); break;
            }
        }
        catch { }
    }

    static bool IsOurs(Uri u) => u.Scheme is "about" or "data" or "blob" || u.Host is "localhost" or "127.0.0.1" || u.Host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase);

    // ── Where the window sits ────────────────────────────────────────────────

    void RestoreSavedBounds()
    {
        var b = settings.Window;
        if (b is { W: > 300, H: > 200 } && Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(new Rectangle(b.X, b.Y, b.W, b.H))))
        {
            StartPosition = FormStartPosition.Manual;
            Bounds = new Rectangle(b.X, b.Y, b.W, b.H);
            if (b.Maximized) WindowState = FormWindowState.Maximized;
        }
        else
        {
            var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1600, 900);
            Size = new Size(Math.Min(1500, area.Width - 80), Math.Min(950, area.Height - 80));
            StartPosition = FormStartPosition.CenterScreen;
        }
    }

    void SaveBounds()
    {
        var r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds_();
        settings.Window = new WindowBounds { X = r.X, Y = r.Y, W = r.Width, H = r.Height, Maximized = WindowState == FormWindowState.Maximized };
        try { settings.Save(); } catch { }
    }

    Rectangle RestoreBounds_() => base.RestoreBounds;

    protected override void Dispose(bool disposing)
    {
        if (disposing) view.Dispose();
        base.Dispose(disposing);
    }
}
