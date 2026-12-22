namespace Radiance.Server.Services;

/// <summary>Who is asking for a demodulator change. <paramref name="Id"/> is the account, or one connection for a guest.</summary>
public record DemodCaller(string Id, string Name, bool IsOwner);
