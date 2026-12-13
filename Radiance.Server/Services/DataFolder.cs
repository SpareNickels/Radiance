namespace Radiance.Server.Services;

/// <summary>Where the server keeps what it must remember between runs: catalogs, the update note, users and sign-in keys.</summary>
public static class DataFolder
{
    /// <summary>The tray app points this at its own data folder; a bare `dotnet run` uses catalog-data next to the code.</summary>
    public static string Resolve(IConfiguration config, IHostEnvironment env) =>
        config["Catalog:DataDir"] is { Length: > 0 } d ? d : Path.Combine(env.ContentRootPath, "catalog-data");
}
