using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Radiance.Server.Auth;
using Radiance.Shared.Auth;
using System.Net;
using System.Security.Claims;
using System.Text.Json;

namespace Radiance.Tests;

public class PasswordTests
{
    [Fact]
    public void A_hash_verifies_only_the_right_password()
    {
        var h = Passwords.Hash("correct horse");
        Assert.True(Passwords.Verify("correct horse", h));
        Assert.False(Passwords.Verify("correct horsf", h));
        Assert.False(Passwords.Verify("", h));
    }

    [Fact]
    public void Two_hashes_of_one_password_differ_by_salt_and_a_damaged_hash_never_verifies()
    {
        Assert.NotEqual(Passwords.Hash("same password"), Passwords.Hash("same password"));
        Assert.False(Passwords.Verify("x", "garbage"));
        Assert.False(Passwords.Verify("x", "v1.600000.!!.!!"));
    }
}

/// <summary>The manager writes people and sign-in options to auth.db; the server's store only reads it. Tests use one data folder for both.</summary>
public class AuthFilesTests : IDisposable
{
    readonly string _dir = Path.Combine(Path.GetTempPath(), "radiance-auth-" + Guid.NewGuid().ToString("N"));
    readonly IDataProtectionProvider _dp = new EphemeralDataProtectionProvider();

    AuthManager Manager() => new(_dir, _dp);
    UserStore Server() => new(
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Catalog:DataDir"] = _dir }).Build(),
        new FakeEnv(), _dp, NullLogger<UserStore>.Instance);

    public void Dispose() { try { Directory.Delete(_dir, true); } catch { /* temp folder */ } }

    sealed class FakeEnv : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = "Test";
        public string ApplicationName { get; set; } = "Test";
        public string ContentRootPath { get; set; } = Path.GetTempPath();
        public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider { get; set; } = null!;
    }

    [Fact]
    public void People_the_manager_adds_can_sign_in_on_the_server()
    {
        Manager().Create("Mike", "Mike", null, Roles.Owner, "correct horse");
        var server = Server();
        Assert.Equal("mike", server.ByUsername("MIKE")!.Username);
        Assert.NotNull(server.CheckPassword("mike", "correct horse").User);
        Assert.Null(server.CheckPassword("mike", "wrong password").User);
    }

    [Fact]
    public void The_server_picks_up_a_change_and_ends_the_sessions_it_affects()
    {
        var m = Manager();
        var u = m.Create("sam.s", null, null, Roles.Viewer, "longenough1");
        var server = Server();
        var before = server.ById(u.Id)!.Stamp;

        m.Update(u.Id, null, null, null, "another-password", null);
        Thread.Sleep(30);                                   // file times need to differ
        server.Reload();
        Assert.NotEqual(before, server.ById(u.Id)!.Stamp);  // a password change ends open sessions

        m.Update(u.Id, null, null, null, null, true);
        server.Reload();
        Assert.True(server.ById(u.Id)!.Disabled);
        Assert.Null(server.CheckPassword("sam.s", "another-password").User);

        m.Delete(u.Id);
        server.Reload();
        Assert.Null(server.ById(u.Id));
    }

    [Fact]
    public void A_database_that_cannot_be_read_keeps_the_last_good_people_on_the_server()
    {
        var m = Manager();
        m.Create("kept.user", null, null, Roles.Viewer, "longenough1");
        var server = Server();
        foreach (var f in Directory.GetFiles(Path.Combine(_dir, "auth"), "auth.db*")) File.Delete(f);
        File.WriteAllText(Path.Combine(_dir, "auth", "auth.db"), "this is not a database");
        server.Reload();
        Assert.NotNull(server.ByUsername("kept.user"));
        Assert.ThrowsAny<Exception>(() => m.Create("another", null, null, Roles.Viewer, "longenough1"));
    }

    [Fact]
    public void Retuning_is_a_permission_a_viewer_can_be_given_and_it_ends_their_session_when_it_changes()
    {
        var m = Manager();
        var u = m.Create("kim", "Kim", null, Roles.Viewer, "correct horse");
        Assert.False(Server().ByUsername("kim")!.CanTune);                       // off unless granted
        var stamp = Server().ByUsername("kim")!.Stamp;

        m.Update(u.Id, null, null, null, null, null, canTune: true);
        var kim = Server().ByUsername("kim")!;
        Assert.True(kim.CanTune);
        Assert.NotEqual(stamp, kim.Stamp);
        Assert.True(AuthSetup.CanTune(AuthSetup.PrincipalFor(kim)));
        Assert.False(AuthSetup.CanTune(AuthSetup.Guest));
        Assert.False(AuthSetup.CanTune(AuthSetup.PrincipalFor(new User { Role = Roles.Viewer })));
        Assert.True(AuthSetup.CanTune(AuthSetup.PrincipalFor(new User { Role = Roles.Owner })));   // owners always
    }

    [Fact]
    public void A_database_from_before_the_retune_permission_is_upgraded_in_place()
    {
        Directory.CreateDirectory(_dir);
        var files = new AuthFiles(_dir);
        using (var c = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={files.Db}"))
        {
            c.Open();
            using var cmd = c.CreateCommand();
            cmd.CommandText = """
                CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, email TEXT, role TEXT NOT NULL,
                  password_hash TEXT, disabled INTEGER NOT NULL DEFAULT 0, stamp TEXT NOT NULL, created_utc TEXT NOT NULL, added_by TEXT);
                INSERT INTO users VALUES ('1','old','Old',NULL,'viewer',NULL,0,'s','2026-01-01T00:00:00.0000000Z','manager');
                """;
            cmd.ExecuteNonQuery();
        }
        var users = Manager().Users();
        Assert.Equal("old", Assert.Single(users).Username);
        Assert.False(users[0].CanTune);
    }

    [Fact]
    public void The_server_opens_the_database_read_only_so_it_cannot_change_who_may_sign_in()
    {
        Manager().Create("someone", null, null, Roles.Viewer, "longenough1");
        using var c = AuthDb.OpenRead(new AuthFiles(_dir))!;
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO users (id, username, display_name, role, stamp, created_utc) VALUES ('x','evil','evil','owner','s','2026-01-01T00:00:00Z')";
        Assert.ThrowsAny<Exception>(() => cmd.ExecuteNonQuery());
        cmd.CommandText = "UPDATE users SET role = 'owner'";
        Assert.ThrowsAny<Exception>(() => cmd.ExecuteNonQuery());
    }

    [Fact]
    public async Task The_server_can_read_while_the_manager_is_writing()
    {
        var m = Manager();
        m.Create("first.one", null, null, Roles.Viewer, "longenough1");
        var server = Server();
        var writer = Task.Run(() => { for (var i = 0; i < 25; i++) m.Create($"person{i}", null, $"p{i}@x.example", Roles.Viewer, null); });
        while (!writer.IsCompleted) server.Reload();            // reads at the same time as the writes: neither side may fail
        await writer;
        server.Reload();
        Assert.NotNull(server.ByUsername("person24"));
        Assert.Equal(26, m.Users().Count);
    }

    [Fact]
    public void People_from_the_first_version_files_are_brought_in_once()
    {
        var auth = Path.Combine(_dir, "auth"); Directory.CreateDirectory(auth);
        File.WriteAllText(Path.Combine(auth, "users.json"), """[{"id":"u1","username":"old.timer","displayName":"Old","role":"owner","passwordHash":"v1.1000.AAAA.AAAA","disabled":false,"stamp":"s1","createdUtc":"2026-01-01T00:00:00Z"}]""");
        File.WriteAllText(Path.Combine(auth, "settings.json"), """{"allowGuests":true,"allowedDomains":["club.example"]}""");
        var m = Manager();
        Assert.Equal("old.timer", m.Users().Single().Username);
        Assert.True(m.Settings().AllowGuests);
        Assert.False(File.Exists(Path.Combine(auth, "users.json")));            // set aside, not imported twice
        Assert.True(File.Exists(Path.Combine(auth, "users.json.imported")));
        Assert.Single(Manager().Users());
    }

    [Theory]
    [InlineData("ab", "longenough1", "A username needs")]
    [InlineData("has space", "longenough1", "A username can use")]
    [InlineData("okname", "short", "at least 8")]
    public void Bad_names_and_passwords_are_refused_in_plain_words(string name, string pw, string expect)
    {
        var e = Assert.Throws<AuthException>(() => Manager().Create(name, null, null, Roles.Viewer, pw));
        Assert.Contains(expect, e.Message);
    }

    [Fact]
    public void A_person_needs_a_password_or_a_google_address_and_names_are_unique()
    {
        var m = Manager();
        Assert.Throws<AuthException>(() => m.Create("nobody", null, null, Roles.Viewer, null));
        m.Create("google.only", null, "g@club.example", Roles.Viewer, null);
        Assert.Throws<AuthException>(() => m.Create("google.only", null, null, Roles.Viewer, "longenough1"));
        Assert.Throws<AuthException>(() => m.Create("someone", null, "G@Club.Example", Roles.Viewer, null));   // address already used
    }

    [Fact]
    public void Nobody_is_left_with_no_way_to_sign_in()
    {
        var m = Manager();
        var g = m.Create("gonly", null, "g@x.example", Roles.Viewer, null);
        Assert.Throws<AuthException>(() => m.Update(g.Id, null, "", null, null, null));
    }

    [Fact]
    public void A_google_domain_member_is_a_viewer_who_is_not_a_user_and_a_listed_address_governs()
    {
        var m = Manager();
        m.UpdateSettings(null, true, "id", "secret", ["club.example"]);
        var server = Server();
        var member = server.Member("Pat@Club.Example", "Pat")!;
        Assert.Equal(Roles.Viewer, member.Role);
        Assert.Null(server.Member("someone@other.example", null));                       // domain not allowed
        Assert.NotNull(server.ById(member.Id));                                         // the session stays valid while the domain is allowed

        m.Create("pat.p", null, "pat@club.example", Roles.Viewer, null);                  // now Pat has an entry of their own
        server.Reload();
        Assert.Null(server.ById(member.Id));                                            // the old member session ends; they sign in again as that entry
        m.UpdateSettings(null, null, null, null, []);
        server.Reload();
        Assert.Null(server.Member("pat@club.example", null));
    }

    [Fact]
    public void Guests_are_off_until_turned_on_and_the_choice_is_kept()
    {
        var m = Manager();
        Assert.False(m.Settings().AllowGuests);
        m.UpdateSettings(true, null, null, null, null);
        Assert.True(Manager().Settings().AllowGuests);
        Assert.True(Server().Settings.AllowGuests);
        m.UpdateSettings(null, null, null, null, ["club.example"]);                       // other changes leave it alone
        Assert.True(m.Settings().AllowGuests);
    }

    [Fact]
    public void The_public_address_is_tidied_kept_and_can_be_removed()
    {
        var m = Manager();
        m.UpdateSettings(null, null, null, null, null, " Radio.Example.com/ ");
        Assert.Equal("https://radio.example.com", Server().Settings.PublicAddress);
        m.UpdateSettings(true, null, null, null, null);                                   // other changes leave it alone
        Assert.Equal("https://radio.example.com", m.Settings().PublicAddress);
        foreach (var bad in new[] { "ftp://radio.example.com", "https://radio.example.com/path", "https://me@radio.example.com", "not an address" })
            Assert.Throws<AuthException>(() => m.UpdateSettings(null, null, null, null, null, bad));
        m.UpdateSettings(null, null, null, null, null, "");
        Assert.Null(m.Settings().PublicAddress);
    }

    [Fact]
    public void Google_settings_need_a_client_first_and_refuse_public_mail_domains()
    {
        var m = Manager();
        Assert.Throws<AuthException>(() => m.UpdateSettings(null, true, null, null, null));
        Assert.Throws<AuthException>(() => m.UpdateSettings(null, null, null, null, ["gmail.com"]));
        Assert.Throws<AuthException>(() => m.UpdateSettings(null, null, null, null, ["not a domain"]));
        m.UpdateSettings(null, true, " id.apps.googleusercontent.com ", "GOCSPX-secret", ["@Club.Example"]);
        var server = Server();
        Assert.True(server.GoogleReady());
        Assert.Equal("id.apps.googleusercontent.com", server.Settings.GoogleClientId);
        Assert.Equal(["club.example"], server.Settings.AllowedDomains);
        Assert.Equal("GOCSPX-secret", server.GoogleSecret());      // the server opens what the manager sealed
    }

    [Fact]
    public void The_google_secret_is_not_written_to_disk_as_plain_text()
    {
        Manager().UpdateSettings(null, null, "id", "GOCSPX-plain-secret", null);
        foreach (var f in Directory.GetFiles(Path.Combine(_dir, "auth"), "auth.db*"))
            Assert.DoesNotContain("GOCSPX-plain-secret", System.Text.Encoding.Latin1.GetString(File.ReadAllBytes(f)));
    }

    [Fact]
    public void The_server_records_sign_ins_in_its_own_file_and_the_manager_shows_them()
    {
        var m = Manager();
        var u = m.Create("seen.user", null, null, Roles.Viewer, "longenough1");
        Server().RecordLogin(u);
        Assert.NotNull(m.Users().Single(x => x.Id == u.Id).LastLoginUtc);
        Assert.True(File.Exists(Path.Combine(_dir, "auth", "seen.json")));     // the server's own file, not the database
    }
}

public class GoogleSignInTests
{
    static ClaimsPrincipal With(params Claim[] claims) => new(new ClaimsIdentity(claims));

    [Fact]
    public void A_verified_address_is_accepted_however_the_flag_is_written()
    {
        // What the Google handler makes of the JSON true in Google's reply.
        var fromJson = JsonDocument.Parse("true").RootElement.ToString();
        Assert.True(AuthEndpoints.EmailVerified(With(new Claim("email_verified", fromJson))));
        Assert.True(AuthEndpoints.EmailVerified(With(new Claim("email_verified", "true"))));
    }

    [Fact]
    public void An_unverified_or_unknown_address_is_refused()
    {
        Assert.False(AuthEndpoints.EmailVerified(With(new Claim("email_verified", "False"))));
        Assert.False(AuthEndpoints.EmailVerified(With()));
        Assert.False(AuthEndpoints.EmailVerified(null));
    }
}

public class LocalRequestTests
{
    static HttpContext Ctx(string ip, string host, params (string, string)[] headers)
    {
        var c = new DefaultHttpContext();
        c.Connection.RemoteIpAddress = IPAddress.Parse(ip);
        c.Request.Host = new HostString(host);
        foreach (var (k, v) in headers) c.Request.Headers[k] = v;
        LocalRequest.Mark(c);
        return c;
    }

    [Theory]
    [InlineData("127.0.0.1", "localhost:4747")]
    [InlineData("127.0.0.1", "radiance.localhost:4747")]
    [InlineData("::1", "127.0.0.1:4747")]
    [InlineData("::ffff:127.0.0.1", "localhost")]
    public void Someone_at_this_computer_is_local(string ip, string host) => Assert.True(LocalRequest.Is(Ctx(ip, host)));

    [Theory]
    [InlineData("192.168.1.20", "localhost:4747")]          // another device claiming a local name
    [InlineData("127.0.0.1", "radiance.example.com")]       // DNS rebinding: loopback but a foreign name
    [InlineData("127.0.0.1", "192.168.1.5:4747")]
    public void Anyone_else_is_not(string ip, string host) => Assert.False(LocalRequest.Is(Ctx(ip, host)));

    [Theory]
    [InlineData("X-Forwarded-For")]
    [InlineData("Forwarded")]
    [InlineData("CF-Connecting-IP")]
    [InlineData("Tailscale-User-Login")]
    public void A_tunnel_on_this_computer_is_not_local_even_over_loopback(string header) =>
        Assert.False(LocalRequest.Is(Ctx("127.0.0.1", "localhost:4747", (header, "203.0.113.9"))));
}
