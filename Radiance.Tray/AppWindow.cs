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

    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(nint hwnd, int attribute, ref int value, int size);

    /// <summary>
    /// Makes the title bar match the app's dark theme (#0b1215) instead of Windows' default white. The dark-mode switch works on
    /// Windows 10 and 11; the exact caption color is Windows 11 only and is ignored elsewhere.
    /// </summary>
    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        int dark = 1, caption = 0x15120B, text = 0xDCD4C8;              // colors are 0x00BBGGRR
        if (DwmSetWindowAttribute(Handle, 20, ref dark, 4) != 0) DwmSetWindowAttribute(Handle, 19, ref dark, 4);
        DwmSetWindowAttribute(Handle, 35, ref caption, 4);               // title bar
        DwmSetWindowAttribute(Handle, 34, ref caption, 4);               // border
        DwmSetWindowAttribute(Handle, 36, ref text, 4);                  // title text
    }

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
            var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");   // audio should start when asked, as in an app
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(AppPaths.Data, "webview"), options);
            await view.EnsureCoreWebView2Async(env);
        }
        catch (Exception e)
        {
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
        // A way out to the browser from the page itself.
        core.ContextMenuRequested += (_, e) =>
        {
            var item = core.Environment.CreateContextMenuItem("Open this page in the browser", null, CoreWebView2ContextMenuItemKind.Command);
            item.CustomItemSelected += (_, _) => Opener.OpenInBrowser(core.Source);
            e.MenuItems.Insert(0, item);
        };
        core.DocumentTitleChanged += (_, _) => { };                 // the window keeps the name "Radiance"
        core.Navigate(url);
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
