using Microsoft.AspNetCore.DataProtection;
using Radiance.Server.Services;
using Radiance.Shared.Auth;
using System.Collections.Concurrent;

namespace Radiance.Server.Auth;

/// <summary>
/// Who may sign in, read from the database the manager writes (auth.db) and re-read when it changes. The server opens it
/// read-only, so it has no way to add, edit or remove a person or an option. The only thing it writes is seen.json, a separate
/// file recording when each person last signed in.
/// </summary>
public sealed class UserStore : IDisposable
{
    readonly AuthFiles _files;
    readonly IDataProtector _secrets;
    readonly ILogger<UserStore> _log;
    readonly object _gate = new();
    readonly ConcurrentDictionary<string, (int Fails, DateTime Until)> _throttle = new();
    readonly Timer _poll;
    List<User> _users = [];
    AuthSettings _settings = new();
    Dictionary<string, SeenEntry> _seen = [];
    long _revision = -2;

    public event Action? SettingsChanged;

    public UserStore(IConfiguration config, IHostEnvironment env, IDataProtectionProvider dp, ILogger<UserStore> log)
    {
        _log = log;
        _files = new AuthFiles(DataFolder.Resolve(config, env));
        _secrets = AuthFiles.Protector(dp);
        lock (_gate) { try { _seen = _files.Load<Dictionary<string, SeenEntry>>(_files.Seen) ?? []; } catch (Exception e) { _log.LogWarning(e, "seen.json could not be read"); } }
        Reload();
        // A change made by the manager is picked up within a couple of seconds. (Polling the files' times is plainer and more reliable than a watcher.)
        _poll = new Timer(_ => Reload(), null, TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(2));
    }

    /// <summary>Reads the database again if its revision changed. A database that cannot be read is logged and the last good copy is kept.</summary>
    public void Reload()
    {
        AuthDb.Snapshot? snap;
        try
        {
            var rev = AuthDb.CurrentRevision(_files);
            if (rev == _revision) return;
            snap = AuthDb.Read(_files);
        }
        catch (Exception e) { _log.LogError(e, "auth.db could not be read; keeping the people and options already loaded"); return; }

        bool settingsChanged;
        lock (_gate)
        {
            if (snap is null) { _revision = -1; _users = []; settingsChanged = _settings is not { AllowGuests: false, GoogleEnabled: false }; _settings = new(); }
            else
            {
                settingsChanged = !SameSettings(_settings, snap.Settings);
                _users = snap.Users; _settings = snap.Settings; _revision = snap.Revision;
            }
        }
        if (settingsChanged) SettingsChanged?.Invoke();
    }

    static bool SameSettings(AuthSettings a, AuthSettings b) =>
        a.AllowGuests == b.AllowGuests && a.GoogleEnabled == b.GoogleEnabled && a.GoogleClientId == b.GoogleClientId
        && a.GoogleClientSecret == b.GoogleClientSecret && a.AllowedDomains.SequenceEqual(b.AllowedDomains);

    // ── Reading ──────────────────────────────────────────────────────────────

    public bool HasUsers() { lock (_gate) return _users.Any(u => !u.Disabled); }
    public User? ByUsername(string? name) { lock (_gate) return _users.FirstOrDefault(u => string.Equals(u.Username, AuthRules.Norm(name), StringComparison.Ordinal)); }
    public User? ByEmail(string? email) { lock (_gate) return string.IsNullOrWhiteSpace(email) ? null : _users.FirstOrDefault(u => string.Equals(u.Email, email.Trim(), StringComparison.OrdinalIgnoreCase)); }
    public AuthSettings Settings { get { lock (_gate) return _settings; } }
    public bool GoogleReady() { lock (_gate) return _settings is { GoogleEnabled: true, GoogleClientId.Length: > 0, GoogleClientSecret.Length: > 0 }; }

    public string? GoogleSecret()
    {
        string? sealedSecret;
        lock (_gate) sealedSecret = _settings.GoogleClientSecret;
        if (string.IsNullOrEmpty(sealedSecret)) return null;
        try { return _secrets.Unprotect(sealedSecret); } catch { return null; }
    }

    /// <summary>
    /// The person behind a session. A person from an allowed Google domain has no entry of their own: they are a viewer for as long
    /// as the domain stays on the list and no entry for that address says otherwise.
    /// </summary>
    public User? ById(string? id)
    {
        if (string.IsNullOrEmpty(id)) return null;
        if (!id.StartsWith(MemberPrefix, StringComparison.Ordinal)) { lock (_gate) return _users.FirstOrDefault(u => u.Id == id); }
        var email = id[MemberPrefix.Length..];
        return ByEmail(email) is null ? Member(email, null) : null;
    }

    const string MemberPrefix = "g:";

    /// <summary>A viewer for a Google address on an allowed domain, or null if its domain is not allowed.</summary>
    public User? Member(string email, string? name)
    {
        email = email.Trim();
        var domain = email[(email.LastIndexOf('@') + 1)..].ToLowerInvariant();
        lock (_gate)
        {
            if (!GoogleReadyLocked() || !_settings.AllowedDomains.Contains(domain)) return null;
            var shown = name is { Length: > 0 } n ? n : _seen.TryGetValue(MemberPrefix + email.ToLowerInvariant(), out var s) && s.Name is { Length: > 0 } sn ? sn : email;
            return new User { Id = MemberPrefix + email.ToLowerInvariant(), Username = email.ToLowerInvariant(), DisplayName = shown, Email = email, Role = Roles.Viewer, AddedBy = "google", Stamp = "g" };
        }
    }

    bool GoogleReadyLocked() => _settings is { GoogleEnabled: true, GoogleClientId.Length: > 0, GoogleClientSecret.Length: > 0 };

    // ── Signing in ───────────────────────────────────────────────────────────

    /// <summary>Checks a password. Five wrong tries in a row lock that name for a minute, whoever is trying.</summary>
    public (User? User, string? Problem) CheckPassword(string? username, string? password)
    {
        var name = AuthRules.Norm(username);
        if (_throttle.TryGetValue(name, out var t) && t.Until > DateTime.UtcNow)
            return (null, "Too many wrong tries. Wait a minute and try again.");

        var u = ByUsername(name);
        var hash = u is { Disabled: false, PasswordHash: { } h } ? h : Passwords.Decoy;   // an unknown name costs the same time
        var ok = Passwords.Verify(password ?? "", hash) && !ReferenceEquals(hash, Passwords.Decoy);

        if (!ok)
        {
            _throttle.AddOrUpdate(name, _ => (1, DateTime.MinValue),
                (_, v) => v.Fails + 1 >= 5 ? (0, DateTime.UtcNow.AddMinutes(1)) : (v.Fails + 1, v.Until));
            return (null, "That username or password is not right.");
        }
        _throttle.TryRemove(name, out _);
        return (u, null);
    }

    /// <summary>Notes when someone signed in, in the server's own file. Failing to is never a reason to refuse them.</summary>
    public void RecordLogin(User u)
    {
        try
        {
            lock (_gate)
            {
                _seen[u.Id] = new SeenEntry { Name = u.DisplayName, Email = u.Email, LastLoginUtc = DateTime.UtcNow, Member = u.AddedBy == "google" && u.Id.StartsWith(MemberPrefix, StringComparison.Ordinal) };
                _files.Save(_files.Seen, _seen);
            }
        }
        catch (Exception e) { _log.LogWarning(e, "Could not note a sign-in"); }
    }

    public void Dispose() => _poll.Dispose();
}
