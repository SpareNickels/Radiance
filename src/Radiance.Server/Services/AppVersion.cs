using System.Reflection;

namespace Radiance.Server.Services;

/// <summary>The running version, as stamped on the build.</summary>
public static class AppVersion
{
    public static readonly string Current =
        (typeof(AppVersion).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "dev").Split('+')[0];
}
