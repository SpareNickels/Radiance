using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.Google;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Options;
using Radiance.Server.Services;
using Radiance.Shared.Auth;
using System.Security.Claims;
using System.Threading.RateLimiting;

namespace Radiance.Server.Auth;

public static class AuthSetup
{
    public const string Session = "radiance.session";
    public const string External = "radiance.external";
    public const string GoogleScheme = "google";
    public const string LoginLimit = "login";
    public const string OwnerPolicy = "owner";
    /// <summary>May retune the shared radio: owners, and viewers the owner gave "May retune the radio".</summary>
    public const string TunePolicy = "tune";
    public const string TuneClaim = "can_tune";

    public static bool CanTune(ClaimsPrincipal u) => u.IsInRole(Roles.Owner) || u.HasClaim(TuneClaim, "1");

    public static void AddRadianceAuth(this WebApplicationBuilder builder)
    {
        var services = builder.Services;
        var files = new AuthFiles(DataFolder.Resolve(builder.Configuration, builder.Environment));
        // Keep the keys that seal sessions and the Google secret with the data, so a restart does not sign everyone out.
        services.AddDataProtection().SetApplicationName("Radiance").PersistKeysToFileSystem(new DirectoryInfo(files.Keys));
        services.AddSingleton<UserStore>();

        services.AddAuthentication(Session)
            .AddCookie(Session, o =>
            {
                o.Cookie.Name = "radiance.session";
                o.Cookie.HttpOnly = true;
                o.Cookie.SameSite = SameSiteMode.Lax;
                o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;   // plain http is normal on a home network
                o.ExpireTimeSpan = TimeSpan.FromDays(30);
                o.SlidingExpiration = true;
                // An API, not pages: say 401 or 403 instead of redirecting to a login page.
                o.Events.OnRedirectToLogin = c => { c.Response.StatusCode = 401; return Task.CompletedTask; };
                o.Events.OnRedirectToAccessDenied = c => { c.Response.StatusCode = 403; return Task.CompletedTask; };
                // Deleting someone, disabling them, or changing their password or role ends their open sessions.
                o.Events.OnValidatePrincipal = async c =>
                {
                    var user = c.HttpContext.RequestServices.GetRequiredService<UserStore>().ById(c.Principal?.FindFirstValue(ClaimTypes.NameIdentifier));
                    if (user is null || user.Disabled || user.Stamp != c.Principal?.FindFirstValue("stamp"))
                    {
                        c.RejectPrincipal();
                        await c.HttpContext.SignOutAsync(Session);
                    }
                };
            })
            .AddCookie(External, o => { o.Cookie.Name = "radiance.external"; o.ExpireTimeSpan = TimeSpan.FromMinutes(10); })
            .AddGoogle(GoogleScheme, o =>
            {
                o.SignInScheme = External;
                o.Scope.Add("email"); o.Scope.Add("profile");
                o.ClaimActions.MapJsonKey("email_verified", "email_verified");
                o.Events.OnRemoteFailure = c => { c.Response.Redirect("/?signin=failed"); c.HandleResponse(); return Task.CompletedTask; };
            });

        // The Google client ID and secret are set by the owner while the server runs, so they are read from the store each
        // time the options are built (and rebuilt when they change). Until set, a placeholder keeps the handler valid.
        services.AddOptions<GoogleOptions>(GoogleScheme).Configure<UserStore>((o, store) =>
        {
            o.ClientId = store.Settings.GoogleClientId is { Length: > 0 } id ? id : "not-configured";
            o.ClientSecret = store.GoogleSecret() is { Length: > 0 } s ? s : "not-configured";
        });
        services.AddSingleton<IPostConfigureOptions<GoogleOptions>, GoogleReload>();

        services.AddAuthorizationBuilder()
            // Everything needs a signed-in user unless it says otherwise (the page itself, sign-in, health).
            .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
            .AddPolicy(OwnerPolicy, p => p.RequireRole(Roles.Owner))
            .AddPolicy(TunePolicy, p => p.RequireAssertion(c => CanTune(c.User)));

        services.AddRateLimiter(o =>
        {
            o.RejectionStatusCode = 429;
            o.AddPolicy(LoginLimit, ctx => RateLimitPartition.GetFixedWindowLimiter(
                ctx.Connection.RemoteIpAddress?.ToString() ?? "?",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
        });

        services.Configure<ForwardedHeadersOptions>(o =>
        {
            // Only a proxy on this computer (Tailscale, Cloudflare Tunnel, Caddy) is believed about the real address and scheme.
            o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto | ForwardedHeaders.XForwardedHost;
        });
    }

    /// <summary>First in the pipeline: note whether the request is local, then apply proxy headers, then guard against cross-site use.</summary>
    public static void UseRadianceEdge(this WebApplication app)
    {
        app.Use((ctx, next) => { LocalRequest.Mark(ctx); return next(); });
        app.UseForwardedHeaders();
        app.Use((ctx, next) =>
        {
            var h = ctx.Response.Headers;
            h["X-Content-Type-Options"] = "nosniff";
            h["X-Frame-Options"] = "DENY";
            h["Referrer-Policy"] = "same-origin";
            return next();
        });
        // A page on another site must not be able to act with someone's cookie (writes and socket upgrades name their origin).
        app.Use(async (ctx, next) =>
        {
            var unsafeMethod = !HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method) && !HttpMethods.IsOptions(ctx.Request.Method);
            var upgrade = ctx.Request.Headers.Upgrade.Count > 0;
            if ((unsafeMethod || upgrade) && ctx.Request.Headers.Origin.ToString() is { Length: > 0 } origin && !SameOrigin(origin, ctx.Request))
            {
                ctx.Response.StatusCode = 403;
                await ctx.Response.WriteAsync("Cross-site request refused.");
                return;
            }
            await next();
        });
    }

    static bool SameOrigin(string origin, HttpRequest req)
    {
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var o)) return false;
        var port = req.Host.Port ?? (req.IsHttps ? 443 : 80);
        return string.Equals(o.Host, req.Host.Host, StringComparison.OrdinalIgnoreCase) && o.Port == port;
    }

    /// <summary>After authentication: someone at this computer is the owner without signing in.</summary>
    public static void UseLocalOwner(this WebApplication app) => app.Use((ctx, next) =>
    {
        if (ctx.User.Identity?.IsAuthenticated != true)
        {
            if (LocalRequest.Is(ctx)) ctx.User = LocalOwner;
            else if (ctx.RequestServices.GetRequiredService<UserStore>().Settings.AllowGuests) ctx.User = Guest;   // the owner chose to let anyone in as a viewer
        }
        return next();
    });

    public const string GuestId = "guest";
    public static readonly ClaimsPrincipal Guest = new(new ClaimsIdentity(
        [new Claim(ClaimTypes.NameIdentifier, GuestId), new Claim(ClaimTypes.Name, "Guest"), new Claim(ClaimTypes.Role, Roles.Viewer)],
        "guest", ClaimTypes.Name, ClaimTypes.Role));

    public static readonly ClaimsPrincipal LocalOwner = new(new ClaimsIdentity(
        [new Claim(ClaimTypes.NameIdentifier, "local"), new Claim(ClaimTypes.Name, "This computer"), new Claim(ClaimTypes.Role, Roles.Owner)],
        "local", ClaimTypes.Name, ClaimTypes.Role));

    public static ClaimsPrincipal PrincipalFor(User u) => new(new ClaimsIdentity(
        [new Claim(ClaimTypes.NameIdentifier, u.Id), new Claim(ClaimTypes.Name, u.Username), new Claim(ClaimTypes.Role, u.Role), new Claim("stamp", u.Stamp), .. u.CanTune ? [new Claim(TuneClaim, "1")] : Array.Empty<Claim>()],
        Session, ClaimTypes.Name, ClaimTypes.Role));

    /// <summary>Drops the cached Google options when the owner changes them, so the new ID and secret are used at once.</summary>
    sealed class GoogleReload : IPostConfigureOptions<GoogleOptions>
    {
        public GoogleReload(UserStore store, IOptionsMonitorCache<GoogleOptions> cache) => store.SettingsChanged += () => cache.Clear();
        public void PostConfigure(string? name, GoogleOptions options) { }
    }
}
