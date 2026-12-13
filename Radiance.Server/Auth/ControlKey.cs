using System.Security.Cryptography;
using System.Text;

namespace Radiance.Server.Auth;

/// <summary>
/// The Windows tray starts the server with a random key (Control:Key) that only it knows. When one is set, people and sign-in
/// options can be managed only by a request from this computer that carries the key, in the X-Radiance-Control header, so the
/// tray is the one place that can change who may sign in. Without a key (Linux, Docker, development) the web Users tab is used.
/// </summary>
public static class ControlKey
{
    public const string Header = "X-Radiance-Control";

    static string? Key(HttpContext c) => c.RequestServices.GetRequiredService<IConfiguration>()["Control:Key"] is { Length: >= 16 } k ? k : null;

    public static bool Required(HttpContext c) => Key(c) is not null;

    public static bool Valid(HttpContext c)
    {
        var key = Key(c);
        var given = c.Request.Headers[Header].ToString();
        if (key is null || given.Length == 0 || !LocalRequest.Is(c)) return false;
        return CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(key)), SHA256.HashData(Encoding.UTF8.GetBytes(given)));
    }
}
