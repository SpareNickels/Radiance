using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using System.Security.Claims;

namespace Radiance.Server.Auth;

public static class AuthEndpoints
{
    record LoginBody(string? Username, string? Password);
    record PasswordBody(string? Current, string? New);
    record NewUser(string? Username, string? DisplayName, string? Email, string? Role, string? Password);
    record EditUser(string? DisplayName, string? Email, string? Role, string? Password, bool? Disabled);
    record SettingsBody(bool? RemoteAdmin, bool? AllowGuests, bool? GoogleEnabled, string? GoogleClientId, string? GoogleClientSecret, string[]? AllowedDomains);

    public static void MapRadianceAuth(this WebApplication app)
    {
        var api = app.MapGroup("/api/auth");

        // ── Who am I, and how can I sign in? Open to everyone, because the login screen needs it. ──
        api.MapGet("/me", (HttpContext ctx, UserStore store) =>
        {
            var local = LocalRequest.Is(ctx);
            var signedIn = ctx.User.Identity?.IsAuthenticated == true;
            return Results.Ok(new
            {
                local,
                signedIn,
                guest = signedIn && Id(ctx) == AuthSetup.GuestId,
                user = signedIn ? new { id = Id(ctx), name = ctx.User.Identity!.Name, role = Role(ctx) } : null,
                canManage = signedIn && CanManage(ctx, store) && !TrayManaged(ctx),
                managedByTray = TrayManaged(ctx),
                // A server nobody has been added to cannot be signed in to from elsewhere: setting up happens at the computer.
                needsSetup = !signedIn && !store.HasUsers(),
                google = store.GoogleReady(),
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

        // Changing your own password. Someone at this computer is not a user, so has none to change.
        api.MapPost("/password", async (HttpContext ctx, UserStore store, PasswordBody body) =>
        {
            if (LocalRequest.Is(ctx) && Id(ctx) == "local") return Results.BadRequest(new { error = "You are using Radiance at this computer, which needs no password." });
            if (Id(ctx) == AuthSetup.GuestId) return Results.BadRequest(new { error = "Guests have no password. Sign in first." });
            return await Guard(async () =>
            {
                var u = store.ChangeOwnPassword(Id(ctx), body.Current, body.New);
                await ctx.SignInAsync(AuthSetup.Session, AuthSetup.PrincipalFor(u), new AuthenticationProperties { IsPersistent = true });
                return Results.Ok(new { ok = true });
            });
        });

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
            if (!store.GoogleReady() || email is null || p?.FindFirstValue("email_verified") != "true")
                return Results.Redirect("/?signin=denied");

            var user = store.ByEmail(email);
            if (user is null)
            {
                var domain = email[(email.LastIndexOf('@') + 1)..].ToLowerInvariant();
                if (!store.Settings.AllowedDomains.Contains(domain)) return Results.Redirect("/?signin=denied");
                user = store.AddFromDomain(email, p!.FindFirstValue(ClaimTypes.Name));
            }
            if (user.Disabled) return Results.Redirect("/?signin=denied");
            store.RecordLogin(user);
            await ctx.SignInAsync(AuthSetup.Session, AuthSetup.PrincipalFor(user), new AuthenticationProperties { IsPersistent = true });
            return Results.Redirect("/");
        }).AllowAnonymous();

        // ── Managing people and sign-in options: owners only, and only at this computer unless the owner allowed more ──
        var admin = app.MapGroup("/api").AddEndpointFilter(async (c, next) =>
        {
            var ctx = c.HttpContext;
            // With the Windows tray in charge, only the tray (which holds the key) may manage people and sign-in options.
            if (ControlKey.Required(ctx)) return ControlKey.Valid(ctx) ? await next(c)
                : Results.Json(new { error = "People and sign-in are managed from the Radiance icon in the tray, on the computer that runs Radiance." }, statusCode: 403);
            return CanManage(ctx, ctx.RequestServices.GetRequiredService<UserStore>())
                ? await next(c)
                : Results.Json(new { error = "Managing users is done by an owner at the computer that runs Radiance." }, statusCode: 403);
        });

        admin.MapGet("/users", (UserStore store) => Results.Ok(store.All().Select(Dto)));

        admin.MapPost("/users", (HttpContext ctx, UserStore store, NewUser b) => Guard(() =>
            Task.FromResult(Results.Ok(Dto(store.Create(b.Username, b.DisplayName, b.Email, b.Role, b.Password, "owner"))))));

        admin.MapPut("/users/{id}", (HttpContext ctx, UserStore store, string id, EditUser b) => Guard(() =>
            Task.FromResult(Results.Ok(Dto(store.Update(id, b.DisplayName, b.Email, b.Role, b.Password, b.Disabled, Id(ctx)))))));

        admin.MapDelete("/users/{id}", (HttpContext ctx, UserStore store, string id) => Guard(() =>
        { store.Delete(id, Id(ctx)); return Task.FromResult(Results.Ok(new { ok = true })); }));

        admin.MapGet("/auth/settings", (UserStore store) => Results.Ok(SettingsDto(store)));

        admin.MapPut("/auth/settings", (UserStore store, SettingsBody b) => Guard(() =>
        {
            store.UpdateSettings(b.RemoteAdmin, b.GoogleEnabled, b.GoogleClientId, b.GoogleClientSecret, b.AllowedDomains, b.AllowGuests);
            return Task.FromResult(Results.Ok(SettingsDto(store)));
        }));
    }

    static string Id(HttpContext c) => c.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "";
    static string Role(HttpContext c) => c.User.FindFirstValue(ClaimTypes.Role) ?? Roles.Viewer;
    static bool TrayManaged(HttpContext c) => ControlKey.Required(c);
    static bool CanManage(HttpContext c, UserStore s) => c.User.IsInRole(Roles.Owner) && (LocalRequest.Is(c) || s.Settings.RemoteAdmin);

    static async Task<IResult> Guard(Func<Task<IResult>> run)
    {
        try { return await run(); }
        catch (AuthException e) { return Results.BadRequest(new { error = e.Message }); }
    }

    static object Dto(User u) => new
    {
        u.Id, u.Username, u.DisplayName, u.Email, u.Role, u.Disabled, u.CreatedUtc, u.LastLoginUtc, u.AddedBy,
        hasPassword = u.PasswordHash is not null,
    };

    static object SettingsDto(UserStore s) => new
    {
        s.Settings.RemoteAdmin,
        allowGuests = s.Settings.AllowGuests,
        googleEnabled = s.Settings.GoogleEnabled,
        googleClientId = s.Settings.GoogleClientId,
        googleHasSecret = !string.IsNullOrEmpty(s.Settings.GoogleClientSecret),   // the secret itself is never sent back
        allowedDomains = s.Settings.AllowedDomains,
    };
}
