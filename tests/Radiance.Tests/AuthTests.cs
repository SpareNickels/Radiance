using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Radiance.Server.Auth;
using System.Net;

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

public class UserStoreTests : IDisposable
{
    readonly string _dir = Path.Combine(Path.GetTempPath(), "radiance-auth-" + Guid.NewGuid().ToString("N"));

    UserStore Open() => new(
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Catalog:DataDir"] = _dir }).Build(),
        new FakeEnv(), new EphemeralDataProtectionProvider(), NullLogger<UserStore>.Instance);

    public void Dispose() { try { Directory.Delete(_dir, true); } catch { /* temp folder */ } }

    sealed class FakeEnv : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = "Test";
        public string ApplicationName { get; set; } = "Test";
        public string ContentRootPath { get; set; } = Path.GetTempPath();
        public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider { get; set; } = null!;
    }

    [Fact]
    public void People_are_saved_and_found_again_after_a_restart()
    {
        Open().Create("Mike", "Mike", null, Roles.Owner, "correct horse", "owner");
        var again = Open();
        Assert.Equal("mike", again.ByUsername("MIKE")!.Username);
        Assert.NotNull(again.CheckPassword("mike", "correct horse").User);
    }

    [Theory]
    [InlineData("ab", "longenough1", "A username needs")]
    [InlineData("has space", "longenough1", "A username can use")]
    [InlineData("okname", "short", "at least 8")]
    public void Bad_names_and_passwords_are_refused_in_plain_words(string name, string pw, string expect)
    {
        var e = Assert.Throws<AuthException>(() => Open().Create(name, null, null, Roles.Viewer, pw, "owner"));
        Assert.Contains(expect, e.Message);
    }

    [Fact]
    public void A_person_needs_a_password_or_a_google_address_and_names_are_unique()
    {
        var s = Open();
        Assert.Throws<AuthException>(() => s.Create("nobody", null, null, Roles.Viewer, null, "owner"));
        s.Create("google.only", null, "g@club.example", Roles.Viewer, null, "owner");
        Assert.Throws<AuthException>(() => s.Create("google.only", null, null, Roles.Viewer, "longenough1", "owner"));
        Assert.Throws<AuthException>(() => s.Create("another", null, "G@CLUB.EXAMPLE", Roles.Viewer, null, "owner"));
        Assert.Equal("google.only", s.ByEmail("G@club.example")!.Username);
    }

    [Fact]
    public void A_google_only_person_has_no_password_to_guess()
    {
        var s = Open();
        s.Create("gonly", null, "g@club.example", Roles.Viewer, null, "owner");
        Assert.Null(s.CheckPassword("gonly", "anything at all").User);
    }

    [Fact]
    public void Five_wrong_tries_lock_the_name_even_against_the_right_password()
    {
        var s = Open();
        s.Create("locked", null, null, Roles.Viewer, "longenough1", "owner");
        for (var i = 0; i < 5; i++) Assert.Null(s.CheckPassword("locked", "wrong").User);
        var (user, problem) = s.CheckPassword("locked", "longenough1");
        Assert.Null(user);
        Assert.Contains("Too many", problem);
    }

    [Fact]
    public void Changing_a_password_role_or_access_ends_open_sessions_by_changing_the_stamp()
    {
        var s = Open();
        var u = s.Create("someone", null, null, Roles.Viewer, "longenough1", "owner");
        var stamp = u.Stamp;
        s.Update(u.Id, null, null, null, "another-longer-1", null, "other");
        Assert.NotEqual(stamp, s.ById(u.Id)!.Stamp);
        stamp = s.ById(u.Id)!.Stamp;
        s.Update(u.Id, "New Name", null, null, null, null, "other");     // a name change is not an access change
        Assert.Equal(stamp, s.ById(u.Id)!.Stamp);
        s.Update(u.Id, null, null, null, null, true, "other");
        Assert.NotEqual(stamp, s.ById(u.Id)!.Stamp);
        Assert.Null(s.CheckPassword("someone", "another-longer-1").User);   // disabled
    }

    [Fact]
    public void Nobody_can_lock_themselves_out()
    {
        var s = Open();
        var me = s.Create("owner1", null, null, Roles.Owner, "longenough1", "owner");
        Assert.Throws<AuthException>(() => s.Update(me.Id, null, null, Roles.Viewer, null, null, me.Id));
        Assert.Throws<AuthException>(() => s.Update(me.Id, null, null, null, null, true, me.Id));
        Assert.Throws<AuthException>(() => s.Delete(me.Id, me.Id));
        var g = s.Create("gonly", null, "g@x.example", Roles.Viewer, null, "owner");
        Assert.Throws<AuthException>(() => s.Update(g.Id, null, "", null, null, null, "x"));   // would leave no way to sign in
    }

    [Fact]
    public void Guests_are_off_until_turned_on_and_the_choice_is_kept()
    {
        var s = Open();
        Assert.False(s.Settings.AllowGuests);
        s.UpdateSettings(null, null, null, null, null, allowGuests: true);
        Assert.True(Open().Settings.AllowGuests);          // a fresh store reads it back from disk
        s.UpdateSettings(true, null, null, null, null);    // other changes leave it alone
        Assert.True(s.Settings.AllowGuests);
    }

    [Fact]
    public void Google_settings_need_a_client_first_and_refuse_public_mail_domains()
    {
        var s = Open();
        Assert.Throws<AuthException>(() => s.UpdateSettings(null, true, null, null, null));
        Assert.Throws<AuthException>(() => s.UpdateSettings(null, null, null, null, ["gmail.com"]));
        Assert.Throws<AuthException>(() => s.UpdateSettings(null, null, null, null, ["not a domain"]));
        s.UpdateSettings(null, true, " id.apps.googleusercontent.com ", "GOCSPX-secret", ["@Club.Example"]);
        Assert.True(s.GoogleReady());
        Assert.Equal("id.apps.googleusercontent.com", s.Settings.GoogleClientId);
        Assert.Equal(["club.example"], s.Settings.AllowedDomains);
        Assert.Equal("GOCSPX-secret", s.GoogleSecret());
    }

    [Fact]
    public void The_google_secret_is_not_written_to_disk_as_plain_text()
    {
        var s = Open();
        s.UpdateSettings(null, null, "id", "GOCSPX-plain-secret", null);
        Assert.DoesNotContain("GOCSPX-plain-secret", File.ReadAllText(Path.Combine(_dir, "auth", "settings.json")));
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

public class ControlKeyTests
{
    static HttpContext Ctx(string? configured, string? sent, string ip = "127.0.0.1")
    {
        var cfg = new ConfigurationBuilder().AddInMemoryCollection(configured is null ? [] : new Dictionary<string, string?> { ["Control:Key"] = configured }).Build();
        var c = new DefaultHttpContext { RequestServices = new ServiceCollection().AddSingleton<IConfiguration>(cfg).BuildServiceProvider() };
        c.Connection.RemoteIpAddress = IPAddress.Parse(ip);
        c.Request.Host = new HostString("127.0.0.1:4747");
        if (sent is not null) c.Request.Headers[ControlKey.Header] = sent;
        LocalRequest.Mark(c);
        return c;
    }

    const string Key = "0123456789abcdef0123";

    [Fact] public void No_key_set_means_the_web_page_manages_people() => Assert.False(ControlKey.Required(Ctx(null, null)));
    [Fact] public void A_short_key_is_ignored() => Assert.False(ControlKey.Required(Ctx("short", "short")));
    [Fact] public void The_right_key_from_this_computer_is_accepted() { var c = Ctx(Key, Key); Assert.True(ControlKey.Required(c)); Assert.True(ControlKey.Valid(c)); }
    [Fact] public void A_wrong_or_missing_key_is_refused() { Assert.False(ControlKey.Valid(Ctx(Key, "nope"))); Assert.False(ControlKey.Valid(Ctx(Key, null))); }
    [Fact] public void The_right_key_from_another_computer_is_refused() => Assert.False(ControlKey.Valid(Ctx(Key, Key, "192.168.1.9")));
}
