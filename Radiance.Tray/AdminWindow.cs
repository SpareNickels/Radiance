using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Radiance.Tray;

/// <summary>
/// Radiance's server settings, in the same look as the rest of the app: the web app's own page, but loaded straight from the install
/// folder by WebView2 under a private name, never from the server. It cannot be opened from a browser, and the server has no part in
/// it. Everything it does, it asks this tray to do over the window's message channel: change who may sign in (the tray writes the
/// files the server reads), the port, start with Windows, updates, uninstall. The channel exists only in this window.
/// </summary>
sealed class AdminWindow : Form
{
    /// <summary>The private name the page is served under. Nothing on the network answers to it.</summary>
    public const string Host = "radiance-admin.example";

    static readonly Color Back = Color.FromArgb(10, 13, 15);
    static readonly JsonSerializerOptions Camel = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    readonly WebView2 view = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Back };
    readonly Func<string, JsonElement, Action<object>, Task<object?>> commands;
    string url;

    public static string PageUrl(string tab, bool check = false) => $"https://{Host}/index.html?tab={tab}{(check ? "&check=1" : "")}";
    public static string PageFolder => Path.Combine(AppPaths.ServerDir, "wwwroot");

    /// <summary>Raised when the window cannot be used (no WebView2 runtime, no page files), so the caller can show the basic settings window.</summary>
    public event Action<string>? Unavailable;

    public AdminWindow(string url, Func<string, JsonElement, Action<object>, Task<object?>> commands)
    {
        this.url = url; this.commands = commands;
        Text = "Radiance server"; Icon = Program.AppIcon; BackColor = Back; StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(760, 780); MinimumSize = new Size(520, 480);
        Controls.Add(view);
        Shown += async (_, _) => await InitAsync();
    }

    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); DarkTitle.Apply(Handle); }

    public void NavigateTo(string newUrl)
    {
        url = newUrl;
        if (view.CoreWebView2 is not null) view.CoreWebView2.Navigate(url);
    }

    static bool IsOurPage(string? source) => Uri.TryCreate(source, UriKind.Absolute, out var u) && u.Scheme == "https" && u.Host == Host;

    async Task InitAsync()
    {
        try
        {
            if (!File.Exists(Path.Combine(PageFolder, "index.html"))) throw new FileNotFoundException("The page files were not found in " + PageFolder + ".");
            await view.EnsureCoreWebView2Async(await WebViewHost.EnvironmentAsync());
        }
        catch (Exception e)
        {
            TrayLog.Write("The server window could not open: " + e);
            Unavailable?.Invoke(e is WebView2RuntimeNotFoundException ? "The Microsoft WebView2 runtime is not installed." : e.Message);
            Close();
            return;
        }
        var core = view.CoreWebView2;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;

        core.SetVirtualHostNameToFolderMapping(Host, PageFolder, CoreWebView2HostResourceAccessKind.Deny);
        core.NewWindowRequested += (_, e) => { e.Handled = true; Opener.OpenInBrowser(e.Uri); };
        core.NavigationStarting += (_, e) => { if (!IsOurPage(e.Uri)) { e.Cancel = true; Opener.OpenInBrowser(e.Uri); } };
        core.WebMessageReceived += async (_, e) => await HandleAsync(e);
        core.Navigate(url);
    }

    void Post(object message) { try { if (view.CoreWebView2 is { } c) c.PostWebMessageAsJson(JsonSerializer.Serialize(message, Camel)); } catch { } }

    async Task HandleAsync(CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsOurPage(e.Source)) return;          // only our own page may ask the tray for anything
        string? id = null;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            id = root.GetProperty("id").GetString();
            var cmd = root.GetProperty("cmd").GetString() ?? "";
            var args = root.TryGetProperty("args", out var a) ? a.Clone() : default;
            var data = await commands(cmd, args, ev => BeginInvoke(() => Post(ev)));
            Post(new { id, ok = true, data });
        }
        catch (Exception ex) { Post(new { id, ok = false, error = ex.Message }); }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) view.Dispose();
        base.Dispose(disposing);
    }
}
