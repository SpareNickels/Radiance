using System.Diagnostics;
using Microsoft.Win32;

namespace Radiance.Tray;

/// <summary>Opening addresses in a browser, or in an Edge or Chrome window that looks like an app.</summary>
static class Opener
{
    /// <summary>Opens the address in an Edge or Chrome app-mode window. False if neither is installed.</summary>
    public static bool OpenApp(string url)
    {
        if (Browser() is not { } exe) return false;
        try { Process.Start(new ProcessStartInfo(exe, $"--app={url}") { UseShellExecute = false }); return true; }
        catch { return false; }
    }

    public static void OpenInBrowser(string url)
    {
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
    }

    /// <summary>Edge comes with Windows 10 and 11, so it is tried first; Chrome is the other that has an app mode.</summary>
    static string? Browser()
    {
        foreach (var name in new[] { "msedge.exe", "chrome.exe" })
        {
            foreach (var hive in new[] { Registry.LocalMachine, Registry.CurrentUser })
            {
                using var k = hive.OpenSubKey($@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{name}");
                if (k?.GetValue(null) is string p && File.Exists(p)) return p;
            }
        }
        foreach (var p in new[]
        {
            @"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe", @"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe",
            @"%ProgramFiles%\Google\Chrome\Application\chrome.exe", @"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe",
        })
        {
            var e = Environment.ExpandEnvironmentVariables(p);
            if (File.Exists(e)) return e;
        }
        return null;
    }
}
