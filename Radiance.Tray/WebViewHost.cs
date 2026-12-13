using Microsoft.Web.WebView2.Core;

namespace Radiance.Tray;

/// <summary>
/// One WebView2 environment for every window of this app. WebView2 allows only one set of options per user-data folder in a process,
/// so a second window created with different options (the Radiance window wants audio to start without a click) fails to open.
/// Both windows get the environment from here.
/// </summary>
static class WebViewHost
{
    static Task<CoreWebView2Environment>? env;

    public static Task<CoreWebView2Environment> EnvironmentAsync()
    {
        if (env is { IsFaulted: false }) return env;
        var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
        return env = CoreWebView2Environment.CreateAsync(null, Path.Combine(AppPaths.Data, "webview"), options);
    }
}
