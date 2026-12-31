namespace Radiance.Shared.Auth;

/// <summary>What a valid username, password, email and domain look like. One place, so the tray and the command line agree.</summary>
public static class AuthRules
{
    static readonly HashSet<string> PublicDomains = new(StringComparer.OrdinalIgnoreCase)
        { "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "aol.com" };

    public static string Norm(string? s) => (s ?? "").Trim().ToLowerInvariant();

    public static void ValidateName(string name)
    {
        if (name.Length is < 3 or > 80) throw new AuthException("A username needs 3 to 80 characters.");
        if (name.Any(c => !(char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or '-' or '@' or '+')))
            throw new AuthException("A username can use letters, numbers and . _ - @ +");
    }

    public static void CheckPassword(string? p)
    {
        if (p is null || p.Length < Passwords.MinLength) throw new AuthException($"A password needs at least {Passwords.MinLength} characters.");
        if (p.Length > Passwords.MaxLength) throw new AuthException("That password is too long.");
    }

    public static string? CleanEmail(string? e)
    {
        e = e?.Trim();
        if (string.IsNullOrEmpty(e)) return null;
        var at = e.IndexOf('@');
        if (at < 1 || at != e.LastIndexOf('@') || !e[(at + 1)..].Contains('.') || e.Any(char.IsWhiteSpace)) throw new AuthException($"“{e}” is not an email address.");
        return e;
    }

    /// <summary>The scheme, name and port of a public address, or null for an empty one. A bare name is taken to be https.</summary>
    public static string? CleanPublicAddress(string text)
    {
        var t = text.Trim();
        if (t.Length == 0) return null;
        if (!t.Contains("://")) t = "https://" + t;
        if (!Uri.TryCreate(t, UriKind.Absolute, out var u) || u.Scheme is not ("http" or "https") || u.UserInfo.Length > 0 || u.PathAndQuery != "/" || u.Fragment.Length > 0)
            throw new AuthException("Enter an address such as https://radio.example.com, with nothing after the name.");
        return u.GetLeftPart(UriPartial.Authority);
    }

    public static List<string> CleanDomains(IEnumerable<string> domains)
    {
        var clean = domains.Select(d => d.Trim().TrimStart('@').ToLowerInvariant()).Where(d => d.Length > 0).Distinct().ToList();
        foreach (var d in clean)
        {
            if (!d.Contains('.') || d.Any(ch => !(char.IsAsciiLetterOrDigit(ch) || ch is '.' or '-'))) throw new AuthException($"“{d}” is not a domain name.");
            if (PublicDomains.Contains(d)) throw new AuthException($"{d} is a public mail service: anyone could sign in. List individual addresses instead.");
        }
        return clean;
    }
}
