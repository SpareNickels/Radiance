using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.RateLimiting;
using Radiance.Shared.Auth;
using System.Diagnostics.CodeAnalysis;
using System.Security.Claims;

namespace Radiance.Server.Auth;

/// <summary>
/// Signing in and out, and saying who you are. There is deliberately nothing here that adds, changes or removes a person or an
/// option: that is done by the manager (the tray, or the command line) editing the files this server reads.
/// </summary>
public static class AuthEndpoints
{
    record LoginBody(string? Username, string? Password);

    public static void MapRadianceAuth(this WebApplication app)
    {
        var api = app.MapGroup("/api/auth");

        // ── Who am I, and how can I sign in? Open to everyone, because the login screen needs it. ──
        api.MapGet("/me", (HttpContext ctx, UserStore store, IConfiguration config) =>
        {
            var local = LocalRequest.Is(ctx);
            var signedIn = ctx.User.Identity?.IsAuthenticated == true;
            return Results.Ok(new
            {
                local,
                // The tray runs this server and the page is on its computer, so the server window can be shown from here.
                serverWindow = LocalRequest.SameComputer(ctx) && config.GetValue<bool>("Radiance:Tray"),
                signedIn,
                guest = signedIn && Id(ctx) == AuthSetup.GuestId,
                user = signedIn ? new { id = Id(ctx), name = ctx.User.Identity!.Name, role = Role(ctx), canTune = AuthSetup.CanTune(ctx.User) } : null,
                // A server nobody has been added to cannot be signed in to from elsewhere: setting up happens at the computer.
                needsSetup = !signedIn && !store.HasUsers(),
                google = store.GoogleReady(),
                publicAddress = signedIn ? store.Settings.PublicAddress : null,
            });
        }).AllowAnonymous();

        api.MapPost("/login", async (HttpContext ctx, UserStore store, LoginBody body) =>
        {
            var (user, problem) = store.CheckPassword(body.Username, body.Password);
            if (user is null) return Results.Json(new { error = problem }, statusCode: problem!.StartsWith("Too many") ? 429 : 401);
            store.RecordLogin(user);
            await ctx.SignInAsync(AuthSetup.Session, AuthSetup.PrincipalFor(user), new AuthenticationProperties { IsPersistent = true });
            return Results.Ok(new { ok = true });
        }).AllowAnonymous().RequireRateLimiting(AuthSetup.LoginLimit);

        api.MapPost("/logout", async (HttpContext ctx) =>
        {
            await ctx.SignOutAsync(AuthSetup.Session);
            return Results.Ok(new { ok = true });
        }).AllowAnonymous();

        // ── Google ──
        api.MapGet("/google/start", (HttpContext ctx, UserStore store) =>
            !store.GoogleReady()
                ? Results.Redirect("/?signin=unavailable")
                : Results.Challenge(new AuthenticationProperties { RedirectUri = "/api/auth/google/done" }, [AuthSetup.GoogleScheme])).AllowAnonymous();

        api.MapGet("/google/done", async (HttpContext ctx, UserStore store) =>
        {
            var ext = await ctx.AuthenticateAsync(AuthSetup.External);
            await ctx.SignOutAsync(AuthSetup.External);
            var p = ext.Principal;
            var email = p?.FindFirstValue(ClaimTypes.Email);
            if (!store.GoogleReady() || email is null || !EmailVerified(p))
                return Results.Redirect("/?signin=denied");

            // A person listed by address is who they are; otherwise an allowed domain makes them a viewer.
            var user = store.ByEmail(email) ?? store.Member(email, p.FindFirstValue(ClaimTypes.Name));
            if (user is null || user.Disabled) return Results.Redirect("/?signin=denied");
            store.RecordLogin(user);
            await ctx.SignInAsync(AuthSetup.Session, AuthSetup.PrincipalFor(user), new AuthenticationProperties { IsPersistent = true });
            return Results.Redirect("/");
        }).AllowAnonymous();
    }

    // Google sends a JSON true, which the claim mapping writes as "True", so the case cannot be relied on.
    internal static bool EmailVerified([NotNullWhen(true)] ClaimsPrincipal? p) =>
        string.Equals(p?.FindFirstValue("email_verified"), "true", StringComparison.OrdinalIgnoreCase);

    static string Id(HttpContext c) => c.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "";
    static string Role(HttpContext c) => c.User.FindFirstValue(ClaimTypes.Role) ?? Roles.Viewer;
}
