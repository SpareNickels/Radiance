using System.Net;
using System.Net.Sockets;
using System.Text;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Radiance.Server.Services;

namespace Radiance.Tests;

public class OutsideAppsTests
{
    /// <summary>A stand-in receiver on this computer that answers one request with this status page.</summary>
    private static int Receiver(string status)
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        _ = Task.Run(async () =>
        {
            using var client = await listener.AcceptTcpClientAsync();
            var stream = client.GetStream();
            _ = await stream.ReadAsync(new byte[2048]);
            await stream.WriteAsync(Encoding.ASCII.GetBytes($"HTTP/1.1 200 OK\r\nContent-Length: {status.Length}\r\nConnection: close\r\n\r\n{status}"));
            listener.Stop();
        });
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    private static CatalogService Service(bool allowPrivate) => new(
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Relay:AllowPrivate"] = allowPrivate ? "true" : "false" }).Build(),
        null!, NullLogger<CatalogService>.Instance);

    [Theory]
    [InlineData("status=active\next_api=0\n", 0)]
    [InlineData("status=active\next_api=4\n", 4)]
    [InlineData("status=active\n", null)]
    public async Task The_owners_limit_is_read_from_the_status_page(string status, int? expected) =>
        Assert.Equal(expected, await Service(allowPrivate: true).OutsideAppChannelsAsync("127.0.0.1", Receiver(status), false, default));

    [Fact]
    public async Task Addresses_on_this_network_are_not_asked() =>
        Assert.Null(await Service(allowPrivate: false).OutsideAppChannelsAsync("127.0.0.1", Receiver("ext_api=0\n"), false, default));
}
