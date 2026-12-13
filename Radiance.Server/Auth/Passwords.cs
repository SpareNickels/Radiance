using System.Security.Cryptography;

namespace Radiance.Server.Auth;

/// <summary>Salted PBKDF2 password hashes in one self-describing string: <c>v1.iterations.salt.hash</c>.</summary>
public static class Passwords
{
    const int Iterations = 600_000;   // OWASP's figure for PBKDF2-HMAC-SHA256
    const int SaltBytes = 16, HashBytes = 32;
    public const int MinLength = 8, MaxLength = 200;

    public static string Hash(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(SaltBytes);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, Iterations, HashAlgorithmName.SHA256, HashBytes);
        return $"v1.{Iterations}.{Convert.ToBase64String(salt)}.{Convert.ToBase64String(hash)}";
    }

    public static bool Verify(string password, string stored)
    {
        var p = stored.Split('.');
        if (p.Length != 4 || p[0] != "v1" || !int.TryParse(p[1], out var iter) || iter < 1000) return false;
        try
        {
            var salt = Convert.FromBase64String(p[2]);
            var want = Convert.FromBase64String(p[3]);
            var got = Rfc2898DeriveBytes.Pbkdf2(password, salt, iter, HashAlgorithmName.SHA256, want.Length);
            return CryptographicOperations.FixedTimeEquals(got, want);
        }
        catch (FormatException) { return false; }
    }

    /// <summary>Spent on unknown usernames so a wrong name takes as long as a wrong password.</summary>
    public static readonly string Decoy = Hash("decoy-" + Guid.NewGuid());
}
