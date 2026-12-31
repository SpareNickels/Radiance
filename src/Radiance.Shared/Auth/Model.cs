namespace Radiance.Shared.Auth;

public static class Roles
{
    public const string Owner = "owner";    // retunes hardware and changes settings
    public const string Viewer = "viewer";  // listens and watches (and may retune the radio if given CanTune)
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
    /// <summary>A viewer who may also retune the shared radio (move its span). Owners always may; this is for viewers only.</summary>
    public bool CanTune { get; set; }
    /// <summary>Empty for someone who signs in with Google only.</summary>
    public string? PasswordHash { get; set; }
    public bool Disabled { get; set; }
    /// <summary>Changes whenever the password, role or access changes, which ends that person's open sessions.</summary>
    public string Stamp { get; set; } = Guid.NewGuid().ToString("N");
    public DateTime CreatedUtc { get; set; } = DateTime.UtcNow;
    /// <summary>Not kept in users.json: the server records sign-ins in its own file (see <see cref="SeenEntry"/>) and this is filled in from it.</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public DateTime? LastLoginUtc { get; set; }
    /// <summary>"password", "google" (a person from an allowed domain) or "manager".</summary>
    public string? AddedBy { get; set; }
}

/// <summary>Sign-in options. Written only by the manager (tray or command line); the server reads them.</summary>
public sealed class AuthSettings
{
    /// <summary>Anyone who can reach this Radiance may listen and watch as a viewer without signing in. Off unless turned on.</summary>
    public bool AllowGuests { get; set; }
    /// <summary>Where people reach this Radiance from outside (behind a tunnel or proxy), such as https://radio.example.com. Used in shared links.</summary>
    public string? PublicAddress { get; set; }
    public bool GoogleEnabled { get; set; }
    public string? GoogleClientId { get; set; }
    /// <summary>Protected with the data-protection key, never stored as plain text.</summary>
    public string? GoogleClientSecret { get; set; }
    /// <summary>Anyone with a verified Google address on one of these domains may sign in as a viewer.</summary>
    public List<string> AllowedDomains { get; set; } = [];
}

/// <summary>What the server notes about a sign-in. The server's own file: the manager only reads it.</summary>
public sealed class SeenEntry
{
    public string? Name { get; set; }
    public string? Email { get; set; }
    public DateTime LastLoginUtc { get; set; }
    /// <summary>True for someone who joined through an allowed Google domain and has no entry of their own.</summary>
    public bool Member { get; set; }
}

public sealed class AuthException(string message) : Exception(message);
