using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;

namespace Radiance.Tray;

enum ServerState { Stopped, Starting, Running, Failed }

/// <summary>
/// Runs Radiance.Server.exe as a child process on this computer only (127.0.0.1), and ties its life to ours: a job object
/// kills it if the tray ever dies, so no orphan server is left holding the port.
/// </summary>
sealed class ServerHost : IDisposable
{
    Process? proc;
    readonly nint job = JobObject.Create();
    StreamWriter? log;

    public ServerState State { get; private set; } = ServerState.Stopped;
    public int Port { get; private set; }
    public string? Problem { get; private set; }
    public event Action? Changed;

    // The latest lines the server printed, kept in memory so a log window can show them live (and what came before it opened).
    const int Keep = 5000;
    readonly Queue<string> recent = new();
    long total;
    /// <summary>Raised on a background thread for every new line. Use <see cref="Snapshot"/> to catch up.</summary>
    public event Action? LineAdded;

    /// <summary>The kept lines, oldest first, and the running count of all lines ever seen (to tell which are new).</summary>
    public (string[] Lines, long Total) Snapshot() { lock (recent) return (recent.ToArray(), total); }

    void Keeping(string s)
    {
        lock (recent) { recent.Enqueue(s); total++; while (recent.Count > Keep) recent.Dequeue(); }
        LineAdded?.Invoke();
    }

    void Set(ServerState s, string? problem = null) { State = s; Problem = problem; Changed?.Invoke(); }

    /// <summary>True if something is already listening on the port (or we cannot tell).</summary>
    public static bool IsFree(int port)
    {
        try { var l = new TcpListener(IPAddress.Loopback, port); l.Start(); l.Stop(); return true; }
        catch { return false; }
    }

    /// <summary>The wanted port if it is free, else the next free one above it.</summary>
    public static int PickPort(int wanted)
    {
        for (var p = wanted; p < wanted + 50 && p < 65535; p++) if (IsFree(p)) return p;
        throw new InvalidOperationException($"No free port found from {wanted}.");
    }

    public async Task StartAsync(int port, CancellationToken ct = default)
    {
        Stop();
        Port = port;
        if (!File.Exists(AppPaths.ServerExe)) { Set(ServerState.Failed, $"Radiance.Server.exe was not found in {AppPaths.ServerDir}."); return; }
        Set(ServerState.Starting);
        Keeping($"── starting the server on port {port} · {DateTime.Now:HH:mm:ss} ──");

        Directory.CreateDirectory(AppPaths.Logs);
        try { if (File.Exists(AppPaths.ServerLog)) File.Move(AppPaths.ServerLog, AppPaths.ServerLog + ".1", true); } catch { /* keep going */ }
        log = new StreamWriter(new FileStream(AppPaths.ServerLog, FileMode.Create, FileAccess.Write, FileShare.ReadWrite)) { AutoFlush = true };

        var psi = new ProcessStartInfo(AppPaths.ServerExe)
        {
            WorkingDirectory = AppPaths.ServerDir, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
        };
        psi.ArgumentList.Add("--urls"); psi.ArgumentList.Add($"http://127.0.0.1:{port}");
        psi.Environment["ASPNETCORE_ENVIRONMENT"] = "Production";
        psi.Environment["Catalog__DataDir"] = Path.Combine(AppPaths.Data, "server");
        psi.Environment["Radiance__Tray"] = "true";     // so pages on this computer may ask for the server window

        var p = new Process { StartInfo = psi, EnableRaisingEvents = true };
        void Line(string? s) { if (s is null) return; Keeping(s); lock (this) { try { log?.WriteLine(s); } catch { } } }
        p.OutputDataReceived += (_, e) => Line(e.Data);
        p.ErrorDataReceived += (_, e) => Line(e.Data);
        p.Exited += (_, _) =>
        {
            if (!ReferenceEquals(proc, p)) return;                          // we stopped it ourselves
            Set(ServerState.Failed, $"The server stopped unexpectedly (exit code {SafeExit(p)}).");
        };
        try { p.Start(); }
        catch (Exception e) { Set(ServerState.Failed, e.Message); return; }
        proc = p;
        JobObject.Add(job, p);
        p.BeginOutputReadLine(); p.BeginErrorReadLine();

        // Ready when /health answers.
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(2) };
        var deadline = DateTime.UtcNow.AddSeconds(45);
        while (DateTime.UtcNow < deadline && !ct.IsCancellationRequested)
        {
            if (!ReferenceEquals(proc, p) || p.HasExited) return;
            try { if ((await http.GetAsync($"http://127.0.0.1:{port}/health", ct)).IsSuccessStatusCode) { Set(ServerState.Running); return; } }
            catch { /* not up yet */ }
            await Task.Delay(300, ct).ContinueWith(_ => { });
        }
        if (ReferenceEquals(proc, p) && State == ServerState.Starting) Set(ServerState.Failed, "The server did not start in time.");
    }

    static int SafeExit(Process p) { try { return p.ExitCode; } catch { return -1; } }

    public void Stop()
    {
        var p = proc; proc = null;
        if (p is not null)
        {
            try { if (!p.HasExited) { p.Kill(true); p.WaitForExit(5000); } } catch { }
            p.Dispose();
        }
        lock (this) { log?.Dispose(); log = null; }
        if (State != ServerState.Stopped) Set(ServerState.Stopped);
    }

    public void Dispose() { Stop(); }

    // Windows job object that kills its processes when our handle closes.
    static class JobObject
    {
        [StructLayout(LayoutKind.Sequential)] struct Basic { public long PerProcess, PerJob; public uint Flags; public nuint MinWs, MaxWs; public uint ActiveLimit; public nuint Affinity; public uint Priority, Scheduling; }
        [StructLayout(LayoutKind.Sequential)] struct Io { public ulong A, B, C, D, E, F; }
        [StructLayout(LayoutKind.Sequential)] struct Extended { public Basic B; public Io I; public nuint ProcMem, JobMem, PeakProc, PeakJob; }
        [DllImport("kernel32.dll")] static extern nint CreateJobObject(nint attrs, string? name);
        [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(nint job, int cls, ref Extended info, int len);
        [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(nint job, nint process);

        public static nint Create()
        {
            var h = CreateJobObject(0, null);
            var info = new Extended { B = new Basic { Flags = 0x2000 } };         // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            SetInformationJobObject(h, 9, ref info, Marshal.SizeOf<Extended>());
            return h;
        }
        public static void Add(nint job, Process p) { try { AssignProcessToJobObject(job, p.Handle); } catch { } }
    }
}
