using Microsoft.AspNetCore.DataProtection;

namespace Radiance.Shared.Auth;

/// <summary>
/// The only writer of people and sign-in options. The tray's server window and the command line both use it; the server never does,
/// it only reads the database this writes (read-only) and reloads it when it changes. Nothing here is reachable over the network.
/// </summary>
public sealed class AuthManager
{
    readonly AuthFiles files;
    readonly Microsoft.AspNetCore.DataProtection.IDataProtector secrets;

    public AuthManager(string dataDir)
    {
        files = new AuthFiles(dataDir);
        secrets = AuthFiles.Protector(AuthFiles.Provider(files.Keys));
    }

    /// <summary>For tests: a protector of the caller's choosing.</summary>
    public AuthManager(string dataDir, IDataProtectionProvider provider)
    {
        files = new AuthFiles(dataDir);
        secrets = AuthFiles.Protector(provider);
    }

    // ── Reading ──────────────────────────────────────────────────────────────

    /// <summary>Everyone who may sign in, with when the server last saw them.</summary>
    public List<User> Users()
    {
        var seen = files.Load<Dictionary<string, SeenEntry>>(files.Seen) ?? [];
        using var c = AuthDb.OpenWrite(files);
        var list = AuthDb.Users(c);
        foreach (var u in list) u.LastLoginUtc = seen.TryGetValue(u.Id, out var s) ? s.LastLoginUtc : null;
        return list;
    }

    /// <summary>People who joined through an allowed Google domain: not users of their own, so shown separately.</summary>
    public List<SeenEntry> Members() =>
        (files.Load<Dictionary<string, SeenEntry>>(files.Seen) ?? []).Values.Where(s => s.Member).OrderBy(s => s.Email).ToList();

    public AuthSettings Settings() { using var c = AuthDb.OpenWrite(files); return AuthDb.Settings(c); }
    public bool HasSecret() => !string.IsNullOrEmpty(Settings().GoogleClientSecret);

    // ── People ───────────────────────────────────────────────────────────────

    public User Create(string? username, string? displayName, string? email, string? role, string? password, bool canTune = false)
    {
        var name = AuthRules.Norm(username);
        AuthRules.ValidateName(name);
        if (!Roles.Valid(role)) throw new AuthException("Choose a role: owner or viewer.");
        email = AuthRules.CleanEmail(email);
        if (string.IsNullOrEmpty(password) && email is null) throw new AuthException("Give a password, a Google address, or both.");
        if (!string.IsNullOrEmpty(password)) AuthRules.CheckPassword(password);
        var hash = string.IsNullOrEmpty(password) ? null : Passwords.Hash(password);   // the slow part, done before the database is held
        return AuthDb.Write(files, c =>
        {
            var users = AuthDb.Users(c);
            if (users.Any(u => u.Username == name)) throw new AuthException("That username is already taken.");
            if (email is not null && users.Any(u => string.Equals(u.Email, email, StringComparison.OrdinalIgnoreCase)))
                throw new AuthException("That Google address already belongs to another user.");
            var user = new User { Username = name, DisplayName = (displayName ?? "").Trim() is { Length: > 0 } d ? d : name, Email = email, Role = role!, CanTune = canTune, PasswordHash = hash, AddedBy = "manager" };
            AuthDb.Insert(c, user);
            return user;
        });
    }

    /// <summary>Change a person. Anything left null stays as it was; an empty email removes Google access.</summary>
    public User Update(string id, string? displayName, string? email, string? role, string? newPassword, bool? disabled, bool? canTune = null)
    {
        string? hash = null;
        if (!string.IsNullOrEmpty(newPassword)) { AuthRules.CheckPassword(newPassword); hash = Passwords.Hash(newPassword); }
        return AuthDb.Write(files, c =>
        {
            var users = AuthDb.Users(c);
            var u = users.FirstOrDefault(x => x.Id == id) ?? throw new AuthException("That person no longer exists.");
            var stamp = false;
            if (displayName is not null) u.DisplayName = displayName.Trim() is { Length: > 0 } d ? d : u.Username;
            if (email is not null)
            {
                var e = AuthRules.CleanEmail(email);
                if (e is not null && users.Any(x => x.Id != id && string.Equals(x.Email, e, StringComparison.OrdinalIgnoreCase)))
                    throw new AuthException("That Google address already belongs to another user.");
                if (e is null && u.PasswordHash is null && !string.IsNullOrEmpty(u.Email) && hash is null)
                    throw new AuthException("This person would have no way to sign in. Give them a password first.");
                if (!string.Equals(u.Email, e, StringComparison.OrdinalIgnoreCase)) { u.Email = e; stamp = true; }
            }
            if (role is not null && role != u.Role)
            {
                if (!Roles.Valid(role)) throw new AuthException("Choose a role: owner or viewer.");
                u.Role = role; stamp = true;
            }
            if (canTune is { } ct && ct != u.CanTune) { u.CanTune = ct; stamp = true; }
            if (hash is not null) { u.PasswordHash = hash; stamp = true; }
            if (disabled is { } dis && dis != u.Disabled) { u.Disabled = dis; stamp = true; }
            if (stamp) u.Stamp = Guid.NewGuid().ToString("N");
            AuthDb.Update(c, u);
            return u;
        });
    }

    public void Delete(string id) => AuthDb.Write(files, c =>
    {
        if (AuthDb.Delete(c, id) == 0) throw new AuthException("That person no longer exists.");
        return 0;
    });

    /// <summary>Finds a person by username (for the command line).</summary>
    public User ByUsername(string? name)
    {
        using var c = AuthDb.OpenWrite(files);
        return AuthDb.Users(c).FirstOrDefault(u => u.Username == AuthRules.Norm(name)) ?? throw new AuthException($"There is no one called “{name}”.");
    }

    // ── Sign-in options ──────────────────────────────────────────────────────

    public AuthSettings UpdateSettings(bool? allowGuests, bool? googleEnabled, string? clientId, string? clientSecret, IEnumerable<string>? domains, string? publicAddress = null)
    {
        var domainList = domains is null ? null : AuthRules.CleanDomains(domains);
        return AuthDb.Write(files, c =>
        {
            var s = AuthDb.Settings(c);
            if (allowGuests is { } ag) s.AllowGuests = ag;
            if (publicAddress is not null) s.PublicAddress = AuthRules.CleanPublicAddress(publicAddress);   // "" removes it
            if (clientId is not null) s.GoogleClientId = clientId.Trim() is { Length: > 0 } id ? id : null;
            if (!string.IsNullOrEmpty(clientSecret)) s.GoogleClientSecret = secrets.Protect(clientSecret.Trim());
            if (domainList is not null) s.AllowedDomains = domainList;
            if (googleEnabled is { } ge)
            {
                if (ge && (string.IsNullOrEmpty(s.GoogleClientId) || string.IsNullOrEmpty(s.GoogleClientSecret)))
                    throw new AuthException("Add the client ID and secret from Google first.");
                s.GoogleEnabled = ge;
            }
            AuthDb.SaveSettings(c, s);
            return s;
        });
    }
}
