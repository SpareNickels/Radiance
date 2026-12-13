using Microsoft.AspNetCore.DataProtection;
using Radiance.Server.Services;
using System.Collections.Concurrent;
using System.Text.Json;

namespace Radiance.Server.Auth;

public static class Roles
{
    public const string Owner = "owner";    // retunes hardware, changes settings, manages users
    public const string Viewer = "viewer";  // listens and watches
    public static bool Valid(string? r) => r is Owner or Viewer;
}

public sealed class User
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Username { get; set; } = "";
    public string DisplayName { get; set; } = "";
    /// <summary>The Google address allowed to sign in as this user. Empty means password only.</summary>
    public string? Email { get; set; }
    public string Role { get; set; } = Roles.Viewer;
    /// <summary>Empty for someone who signs in with Google only.</summary>
    public string? PasswordHash { get; set; }
    public bool Disabled { get; set; }
    /// <summary>Changes whenever the password, role or access changes, which ends that person's open sessions.</summary>
    public string Stamp { get; set; } = Guid.NewGuid().ToString("N");
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;
    public DateTime? LastLoginUtc { get; set; }
    /// <summary>"password", "google" (added by an allowed domain) or "owner" (added by an owner).</summary>
    public string? AddedBy { get; set; }
}

public sealed class AuthSettings
{
    /// <summary>Whether people other than the owner at this computer may manage users. Off unless the owner turns it on.</summary>
    public bool RemoteAdmin { get; set; }
    /// <summary>Anyone who can reach this Radiance may listen and watch as a viewer without signing in. Off unless the owner turns it on.</summary>
    public bool AllowGuests { get; set; }
    public bool GoogleEnabled { get; set; }
    public string? GoogleClientId { get; set; }
    /// <summary>Protected with the server's data-protection key, never stored as plain text.</summary>
    public string? GoogleClientSecret { get; set; }
    /// <summary>Anyone with a verified Google address on one of these domains may sign in as a viewer.</summary>
    public List<string> AllowedDomains { get; set; } = [];
}

public sealed class AuthException(string message) : Exception(message);

/// <summary>People who may sign in, and the sign-in options, in two small files in the server's data folder.</summary>
public sealed class UserStore
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    static readonly HashSet<string> PublicDomains = new(StringComparer.OrdinalIgnoreCase)
        { "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "aol.com" };

    readonly string _dir, _usersFile, _settingsFile;
    readonly IDataProtector _secrets;
    readonly ILogger<UserStore> _log;
    readonly object _gate = new();
    readonly ConcurrentDictionary<string, (int Fails, DateTime Until)> _throttle = new();
    List<User> _users;
    AuthSettings _settings;

    public event Action? SettingsChanged;

    public UserStore(IConfiguration config, IHostEnvironment env, IDataProtectionProvider dp, ILogger<UserStore> log)
    {
        _log = log;
        _dir = Path.Combine(DataFolder.Resolve(config, env), "auth");
        Directory.CreateDirectory(_dir);
        _usersFile = Path.Combine(_dir, "users.json");
        _settingsFile = Path.Combine(_dir, "settings.json");
        _secrets = dp.CreateProtector("Radiance.Auth.GoogleClientSecret");
        _users = Load<List<User>>(_usersFile) ?? [];
        _settings = Load<AuthSettings>(_settingsFile) ?? new();
    }

    T? Load<T>(string file)
    {
        try { return File.Exists(file) ? JsonSerializer.Deserialize<T>(File.ReadAllText(file), Json) : default; }
        catch (Exception e) { _log.LogError(e, "Could not read {File}; starting without it", file); return default; }
    }

    void Save<T>(string file, T value)
    {
        var tmp = file + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(value, Json));
        File.Move(tmp, file, overwrite: true);
    }

    // ── Reading ──────────────────────────────────────────────────────────────

    public IReadOnlyList<User> All() { lock (_gate) return _users.OrderBy(u => u.Username).ToList(); }
    public bool HasUsers() { lock (_gate) return _users.Any(u => !u.Disabled); }
    public User? ById(string? id) { lock (_gate) return _users.FirstOrDefault(u => u.Id == id); }
    public User? ByUsername(string? name) { lock (_gate) return _users.FirstOrDefault(u => string.Equals(u.Username, Norm(name), StringComparison.Ordinal)); }
    public User? ByEmail(string? email) { lock (_gate) return string.IsNullOrWhiteSpace(email) ? null : _users.FirstOrDefault(u => string.Equals(u.Email, email.Trim(), StringComparison.OrdinalIgnoreCase)); }
    public AuthSettings Settings { get { lock (_gate) return _settings; } }
    public string? GoogleSecret() { lock (_gate) return Unprotect(_settings.GoogleClientSecret); }
    public bool GoogleReady() { lock (_gate) return _settings is { GoogleEnabled: true, GoogleClientId.Length: > 0, GoogleClientSecret.Length: > 0 }; }

    string? Unprotect(string? s)
    {
        if (string.IsNullOrEmpty(s)) return null;
        try { return _secrets.Unprotect(s); } catch { return null; }
    }

    // ── Signing in ───────────────────────────────────────────────────────────

    /// <summary>Checks a password. Five wrong tries in a row lock that name for a minute, whoever is trying.</summary>
    public (User? User, string? Problem) CheckPassword(string? username, string? password)
    {
        var name = Norm(username);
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

    public void RecordLogin(User u) { lock (_gate) { u.LastLoginUtc = DateTime.UtcNow; Save(_usersFile, _users); } }

    // ── Changing users ───────────────────────────────────────────────────────

    public static string Norm(string? s) => (s ?? "").Trim().ToLowerInvariant();

    public User Create(string? username, string? displayName, string? email, string? role, string? password, string addedBy)
    {
        var name = Norm(username);
        ValidateName(name);
        if (!Roles.Valid(role)) throw new AuthException("Choose a role: owner or viewer.");
        email = CleanEmail(email);
        if (string.IsNullOrEmpty(password) && email is null) throw new AuthException("Give a password, a Google address, or both.");
        if (!string.IsNullOrEmpty(password)) CheckPasswordRules(password);
        lock (_gate)
        {
            if (_users.Any(u => u.Username == name)) throw new AuthException("That username is already taken.");
            if (email is not null && _users.Any(u => string.Equals(u.Email, email, StringComparison.OrdinalIgnoreCase)))
                throw new AuthException("That Google address already belongs to another user.");
            var user = new User
            {
                Username = name, DisplayName = (displayName ?? "").Trim() is { Length: > 0 } d ? d : name, Email = email, Role = role!,
                PasswordHash = string.IsNullOrEmpty(password) ? null : Passwords.Hash(password), AddedBy = addedBy,
            };
            _users.Add(user);
            Save(_usersFile, _users);
            return user;
        }
    }

    /// <summary>Change a user. Anything left null stays as it was; an empty email removes Google access.</summary>
    public User Update(string id, string? displayName, string? email, string? role, string? newPassword, bool? disabled, string actingUserId)
    {
        lock (_gate)
        {
            var u = _users.FirstOrDefault(x => x.Id == id) ?? throw new AuthException("That user no longer exists.");
            var stamp = false;
            if (displayName is not null) u.DisplayName = displayName.Trim() is { Length: > 0 } d ? d : u.Username;
            if (email is not null)
            {
                var e = CleanEmail(email);
                if (e is not null && _users.Any(x => x.Id != id && string.Equals(x.Email, e, StringComparison.OrdinalIgnoreCase)))
                    throw new AuthException("That Google address already belongs to another user.");
                if (!string.Equals(u.Email, e, StringComparison.OrdinalIgnoreCase)) { u.Email = e; stamp = true; }
                if (e is null && u.PasswordHash is null) throw new AuthException("This user would have no way to sign in. Give them a password first.");
            }
            if (role is not null && role != u.Role)
            {
                if (!Roles.Valid(role)) throw new AuthException("Choose a role: owner or viewer.");
                if (id == actingUserId) throw new AuthException("You cannot change your own role.");
                u.Role = role; stamp = true;
            }
            if (!string.IsNullOrEmpty(newPassword)) { CheckPasswordRules(newPassword); u.PasswordHash = Passwords.Hash(newPassword); stamp = true; }
            if (disabled is { } dis && dis != u.Disabled)
            {
                if (id == actingUserId && dis) throw new AuthException("You cannot disable your own account.");
                u.Disabled = dis; stamp = true;
            }
            if (stamp) u.Stamp = Guid.NewGuid().ToString("N");
            Save(_usersFile, _users);
            return u;
        }
    }

    public void Delete(string id, string actingUserId)
    {
        lock (_gate)
        {
            if (id == actingUserId) throw new AuthException("You cannot delete your own account.");
            if (_users.RemoveAll(u => u.Id == id) == 0) throw new AuthException("That user no longer exists.");
            Save(_usersFile, _users);
        }
    }

    /// <summary>Someone changing their own password. Needs the current one, and ends their other sessions.</summary>
    public User ChangeOwnPassword(string id, string? current, string? next)
    {
        lock (_gate)
        {
            var u = _users.FirstOrDefault(x => x.Id == id) ?? throw new AuthException("That user no longer exists.");
            if (u.PasswordHash is not null && !Passwords.Verify(current ?? "", u.PasswordHash)) throw new AuthException("The current password is not right.");
            CheckPasswordRules(next);
            u.PasswordHash = Passwords.Hash(next!);
            u.Stamp = Guid.NewGuid().ToString("N");
            Save(_usersFile, _users);
            return u;
        }
    }

    /// <summary>A Google sign-in from an allowed domain creates a viewer the first time, so the owner can see and remove them.</summary>
    public User AddFromDomain(string email, string? name)
    {
        lock (_gate)
        {
            var u = new User { Username = Norm(email), DisplayName = string.IsNullOrWhiteSpace(name) ? email : name.Trim(), Email = email.Trim(), Role = Roles.Viewer, AddedBy = "google" };
            if (_users.Any(x => x.Username == u.Username)) throw new AuthException("That address is already in use.");
            _users.Add(u);
            Save(_usersFile, _users);
            return u;
        }
    }

    // ── Sign-in options ──────────────────────────────────────────────────────

    public AuthSettings UpdateSettings(bool? remoteAdmin, bool? googleEnabled, string? clientId, string? clientSecret, IEnumerable<string>? domains, bool? allowGuests = null)
    {
        lock (_gate)
        {
            if (remoteAdmin is { } ra) _settings.RemoteAdmin = ra;
            if (allowGuests is { } ag) _settings.AllowGuests = ag;
            if (clientId is not null) _settings.GoogleClientId = clientId.Trim() is { Length: > 0 } c ? c : null;
            if (!string.IsNullOrEmpty(clientSecret)) _settings.GoogleClientSecret = _secrets.Protect(clientSecret.Trim());
            if (domains is not null)
            {
                var clean = domains.Select(d => d.Trim().TrimStart('@').ToLowerInvariant()).Where(d => d.Length > 0).Distinct().ToList();
                foreach (var d in clean)
                {
                    if (!d.Contains('.') || d.Any(ch => !(char.IsAsciiLetterOrDigit(ch) || ch is '.' or '-'))) throw new AuthException($"“{d}” is not a domain name.");
                    if (PublicDomains.Contains(d)) throw new AuthException($"{d} is a public mail service: anyone could sign in. List individual addresses instead.");
                }
                _settings.AllowedDomains = clean;
            }
            if (googleEnabled is { } ge)
            {
                if (ge && (string.IsNullOrEmpty(_settings.GoogleClientId) || string.IsNullOrEmpty(_settings.GoogleClientSecret)))
                    throw new AuthException("Add the client ID and secret from Google first.");
                _settings.GoogleEnabled = ge;
            }
            Save(_settingsFile, _settings);
        }
        SettingsChanged?.Invoke();
        return _settings;
    }

    // ── Rules ────────────────────────────────────────────────────────────────

    static void ValidateName(string name)
    {
        if (name.Length is < 3 or > 80) throw new AuthException("A username needs 3 to 80 characters.");
        if (name.Any(c => !(char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or '-' or '@' or '+')))
            throw new AuthException("A username can use letters, numbers and . _ - @ +");
    }

    static void CheckPasswordRules(string? p)
    {
        if (p is null || p.Length < Passwords.MinLength) throw new AuthException($"A password needs at least {Passwords.MinLength} characters.");
        if (p.Length > Passwords.MaxLength) throw new AuthException("That password is too long.");
    }

    static string? CleanEmail(string? e)
    {
        e = e?.Trim();
        if (string.IsNullOrEmpty(e)) return null;
        var at = e.IndexOf('@');
        if (at < 1 || at != e.LastIndexOf('@') || !e[(at + 1)..].Contains('.') || e.Any(char.IsWhiteSpace)) throw new AuthException($"“{e}” is not an email address.");
        return e;
    }
}
