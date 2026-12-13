using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Radiance.Tray;

/// <summary>Talks to the server we started, with the key only we hold, to manage who may sign in.</summary>
sealed class PeopleClient : IDisposable
{
    readonly HttpClient http;

    public PeopleClient(int port, string key)
    {
        http = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}"), Timeout = TimeSpan.FromSeconds(10) };
        http.DefaultRequestHeaders.Add("X-Radiance-Control", key);
    }

    public sealed record Person(string Id, string Username, string? DisplayName, string? Email, string Role, bool Disabled, bool HasPassword, DateTime? LastLoginUtc);
    public sealed record Sign(bool RemoteAdmin, bool AllowGuests, bool GoogleEnabled, string GoogleClientId, bool GoogleHasSecret, string[] AllowedDomains);

    public async Task<List<Person>> PeopleAsync()
    {
        var a = await Send<JsonArray>(HttpMethod.Get, "/api/users", null);
        return a.Select(n => new Person(
            n!["id"]!.GetValue<string>(), n["username"]!.GetValue<string>(), n["displayName"]?.GetValue<string>(), n["email"]?.GetValue<string>(),
            n["role"]!.GetValue<string>(), n["disabled"]!.GetValue<bool>(), n["hasPassword"]!.GetValue<bool>(),
            n["lastLoginUtc"] is { } t ? t.GetValue<DateTime>() : null)).ToList();
    }

    public Task AddAsync(string username, string? name, string? email, string role, string? password) =>
        Send<JsonNode>(HttpMethod.Post, "/api/users", new { username, displayName = name, email, role, password });

    public Task EditAsync(string id, string? name, string? email, string role, string? password, bool disabled) =>
        Send<JsonNode>(HttpMethod.Put, "/api/users/" + id, new { displayName = name, email, role, password, disabled });

    public Task DeleteAsync(string id) => Send<JsonNode>(HttpMethod.Delete, "/api/users/" + id, null);

    public async Task<Sign> SignInAsync()
    {
        var n = await Send<JsonNode>(HttpMethod.Get, "/api/auth/settings", null);
        return new Sign(n["remoteAdmin"]!.GetValue<bool>(), n["allowGuests"]!.GetValue<bool>(), n["googleEnabled"]!.GetValue<bool>(), n["googleClientId"]?.GetValue<string>() ?? "",
            n["googleHasSecret"]!.GetValue<bool>(), n["allowedDomains"]!.AsArray().Select(d => d!.GetValue<string>()).ToArray());
    }

    /// <summary>Only what is given is changed; a null secret keeps the saved one.</summary>
    public Task SaveSignInAsync(bool remoteAdmin, bool allowGuests, bool googleEnabled, string clientId, string? secret, string[] domains) =>
        Send<JsonNode>(HttpMethod.Put, "/api/auth/settings", new { remoteAdmin, allowGuests, googleEnabled, googleClientId = clientId, googleClientSecret = secret, allowedDomains = domains });

    async Task<T> Send<T>(HttpMethod m, string url, object? body) where T : JsonNode
    {
        using var req = new HttpRequestMessage(m, url);
        if (body is not null) req.Content = JsonContent.Create(body);
        using var res = await http.SendAsync(req);
        var text = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode)
        {
            string? msg = null;
            try { msg = JsonNode.Parse(text)?["error"]?.GetValue<string>(); } catch { }
            throw new InvalidOperationException(msg ?? $"The server answered {(int)res.StatusCode}.");
        }
        return (T)JsonNode.Parse(text)!;
    }

    public void Dispose() => http.Dispose();
}
