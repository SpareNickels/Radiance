using Radiance.Shared.Auth;

namespace Radiance.Server.Auth;

/// <summary>
/// <c>Radiance.Server users …</c>: manage people and sign-in from a terminal, for a machine with no tray (Linux, Docker, a service).
/// It edits the same files as the tray's server window; the running server notices within a couple of seconds. It never talks to
/// the server, and the server has no way to be told to change who may sign in.
/// </summary>
public static class AuthCli
{
    const string Help = """
        Radiance.Server users <command> [--data <folder>]

          list                                   Show everyone who may sign in
          add <name> [--role owner|operator|listener] [--email <google address>] [--password <pw>]
          passwd <name> [--password <pw>]        Set a new password (asked for if not given)
          role <name> owner|operator|listener
          email <name> <address>                 Set the Google address ("" removes it)
          disable <name> | enable <name> | remove <name>
          guests on|off                          Let anyone who can reach Radiance listen and watch
          address <https://radio.example.com>    The public address, used in shared links ("" removes it)
          google on|off                          Turn Google sign-in on or off
          google set <client id> [--secret <s>]  Set the Google client (secret is asked for if not given)
          domains <a.com,b.org>                  Allow everyone at these Google domains as listeners ("" for none)

        The data folder is --data, else the Catalog__DataDir setting, else "catalog-data" in the current folder.
        """;

    public static int Run(string[] args)
    {
        try { return Execute(args); }
        catch (AuthException e) { Console.Error.WriteLine(e.Message); return 1; }
    }

    static int Execute(string[] args)
    {
        var rest = new List<string>(args);
        string? Opt(string name)
        {
            var i = rest.IndexOf("--" + name);
            if (i < 0) return null;
            var v = i + 1 < rest.Count ? rest[i + 1] : throw new AuthException($"--{name} needs a value.");
            rest.RemoveRange(i, 2);
            return v;
        }
        var data = Opt("data") ?? Environment.GetEnvironmentVariable("Catalog__DataDir") ?? Path.Combine(Directory.GetCurrentDirectory(), "catalog-data");
        var role = Opt("role"); var email = Opt("email"); var password = Opt("password"); var secret = Opt("secret");
        if (rest.Count == 0 || rest[0] is "help" or "-h" or "--help") { Console.WriteLine(Help); return 0; }

        var m = new AuthManager(data);
        string Arg(int i, string what) => i < rest.Count ? rest[i] : throw new AuthException($"Missing {what}.\n\n" + Help);

        switch (rest[0])
        {
            case "list":
                foreach (var u in m.Users())
                    Console.WriteLine($"{u.Username,-24} {(u.Role == Roles.Owner ? "owner" : u.CanTune ? "operator" : "listener"),-8} {(u.Disabled ? "disabled" : "active"),-9} {(u.PasswordHash is not null ? "password" : ""),-9} {u.Email}");
                foreach (var g in m.Members()) Console.WriteLine($"{g.Email,-24} listener domain    (joined through an allowed Google domain)");
                var s = m.Settings();
                Console.WriteLine($"\nGuests: {(s.AllowGuests ? "allowed" : "off")}   Google: {(s.GoogleEnabled ? "on" : "off")}   Domains: {(s.AllowedDomains.Count == 0 ? "none" : string.Join(", ", s.AllowedDomains))}   Address: {s.PublicAddress ?? "not set"}");
                return 0;
            case "add":
                password ??= email is null ? Ask("Password: ") : null;
                var (asRole, operates) = Level(role ?? "listener");
                m.Create(Arg(1, "username"), null, email, asRole, password, operates);
                Console.WriteLine("Added."); return 0;
            case "passwd":
                m.Update(m.ByUsername(Arg(1, "username")).Id, null, null, null, password ?? Ask("New password: "), null);
                Console.WriteLine("Password changed. Their open sessions end."); return 0;
            case "role":
                var (newRole, canOperate) = Level(Arg(2, "owner, operator or listener"));
                m.Update(m.ByUsername(Arg(1, "username")).Id, null, null, newRole, null, null, canOperate); Console.WriteLine("Done. Their open sessions end."); return 0;
            case "tune":
                m.Update(m.ByUsername(Arg(1, "username")).Id, null, null, null, null, null, Arg(2, "on|off") == "on");
                Console.WriteLine("Done. Their open sessions end."); return 0;
            case "email":
                m.Update(m.ByUsername(Arg(1, "username")).Id, null, Arg(2, "address"), null, null, null); Console.WriteLine("Done."); return 0;
            case "disable": case "enable":
                m.Update(m.ByUsername(Arg(1, "username")).Id, null, null, null, null, rest[0] == "disable"); Console.WriteLine("Done."); return 0;
            case "remove":
                m.Delete(m.ByUsername(Arg(1, "username")).Id); Console.WriteLine("Removed."); return 0;
            case "guests":
                m.UpdateSettings(Arg(1, "on or off") == "on", null, null, null, null); Console.WriteLine("Done."); return 0;
            case "address":
                m.UpdateSettings(null, null, null, null, null, Arg(1, "address")); Console.WriteLine("Done."); return 0;
            case "domains":
                m.UpdateSettings(null, null, null, null, Arg(1, "domain list").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)); Console.WriteLine("Done."); return 0;
            case "google" when Arg(1, "on, off or set") == "set":
                m.UpdateSettings(null, null, Arg(2, "client id"), secret ?? Ask("Client secret: "), null); Console.WriteLine("Saved. Turn it on with: google on"); return 0;
            case "google":
                m.UpdateSettings(null, Arg(1, "on or off") == "on", null, null, null); Console.WriteLine("Done."); return 0;
            default: throw new AuthException($"Unknown command “{rest[0]}”.\n\n" + Help);
        }
    }

    /// <summary>The three names people see, as the role and permission stored. "viewer" is the old name for a listener.</summary>
    static (string Role, bool Operates) Level(string name) => name.ToLowerInvariant() switch
    {
        "owner" => (Roles.Owner, false),
        "operator" => (Roles.Viewer, true),
        "listener" or "viewer" => (Roles.Viewer, false),
        _ => throw new AuthException("Choose a role: owner, operator or listener."),
    };

    /// <summary>Reads a line without echoing it, so a password does not land in the terminal or its history.</summary>
    static string Ask(string prompt)
    {
        Console.Error.Write(prompt);
        if (Console.IsInputRedirected) return Console.ReadLine() ?? "";
        var sb = new System.Text.StringBuilder();
        for (var k = Console.ReadKey(true); k.Key != ConsoleKey.Enter; k = Console.ReadKey(true))
        {
            if (k.Key == ConsoleKey.Backspace) { if (sb.Length > 0) sb.Length--; }
            else if (!char.IsControl(k.KeyChar)) sb.Append(k.KeyChar);
        }
        Console.Error.WriteLine();
        return sb.ToString();
    }
}
