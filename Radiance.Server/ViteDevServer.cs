using System.Diagnostics;

namespace Radiance.Server;

/// <summary>
/// Development only: starts the Vite dev server as a child process so a single F5 /
/// `dotnet run` brings up the whole app. The public port is owned by this server,
/// which reverse-proxies non-API requests to Vite (see Program.cs).
/// Config: Frontend:AutoStart (default true), Frontend:Dir, Frontend:Port.
/// </summary>
sealed class ViteDevServer(IConfiguration config, IWebHostEnvironment env, ILogger<ViteDevServer> log)
    : IHostedService
{
    Process? _proc;

    public static int PortOf(IConfiguration c) => c.GetValue("Frontend:Port", 4401);

    public Task StartAsync(CancellationToken ct)
    {
        if (!config.GetValue("Frontend:AutoStart", true)) return Task.CompletedTask;

        var dir = Path.GetFullPath(config["Frontend:Dir"]
                  ?? Path.Combine(env.ContentRootPath, "..", "radiance-ui"));
        if (!Directory.Exists(dir))
        {
            log.LogWarning("Frontend dir not found ({Dir}); not starting Vite.", dir);
            return Task.CompletedTask;
        }

        var port = PortOf(config);
        var psi = new ProcessStartInfo
        {
            FileName = OperatingSystem.IsWindows() ? "cmd.exe" : "npm",
            WorkingDirectory = dir,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        var viteArgs = $"run dev -- --port {port} --strictPort --host 127.0.0.1";
        if (OperatingSystem.IsWindows()) { psi.ArgumentList.Add("/c"); psi.ArgumentList.Add($"npm {viteArgs}"); }
        else foreach (var a in viteArgs.Split(' ')) psi.ArgumentList.Add(a);

        _proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
        _proc.OutputDataReceived += (_, e) => { if (e.Data is { Length: > 0 }) Console.WriteLine($"[vite] {e.Data}"); };
        _proc.ErrorDataReceived  += (_, e) => { if (e.Data is { Length: > 0 }) Console.Error.WriteLine($"[vite] {e.Data}"); };
        _proc.Start();
        _proc.BeginOutputReadLine();
        _proc.BeginErrorReadLine();
        log.LogInformation("Started Vite dev server in {Dir} on 127.0.0.1:{Port}", dir, port);
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken ct)
    {
        try { if (_proc is { HasExited: false }) _proc.Kill(entireProcessTree: true); }
        catch (Exception e) { log.LogWarning(e, "Failed to stop Vite"); }
        return Task.CompletedTask;
    }
}
