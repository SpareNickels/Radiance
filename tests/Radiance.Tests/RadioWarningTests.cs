using Microsoft.Extensions.Logging.Abstractions;
using Radiance.Server.Radios;
using Radiance.Server.Services;
using Radiance.Shared;

namespace Radiance.Tests;

public class RadioWarningTests
{
    /// <summary>The simulated radio, with a way to make it complain.</summary>
    sealed class Noisy : IRadioBackend
    {
        private readonly SimulatedBackend _inner = new();
        public Source? Open_;
        public string Id => _inner.Id;
        public IReadOnlyList<DeviceInfo> List() => _inner.List();
        public IRadioSource Open(string deviceId) => Open_ = new Source(_inner.Open(deviceId));

        public sealed class Source(IRadioSource radio) : IRadioSource
        {
            public event Action<RadioNotice>? Notice;
            public void Say(bool on) => Notice?.Invoke(new("Too strong.", Warning: on));
            public RadioCapabilities Capabilities => radio.Capabilities;
            public void Start(RadioConfig config, IqSink sink) => radio.Start(config, sink);
            public void Stop() => radio.Stop();
            public void SetCenter(double hz) => radio.SetCenter(hz);
            public void SetSampleRate(double hz) => radio.SetSampleRate(hz);
            public void SetAgc(bool enabled) => radio.SetAgc(enabled);
            public void SetGain(string stage, double value) => radio.SetGain(stage, value);
            public void SetOption(string id, string value) => radio.SetOption(id, value);
            public void Dispose() => radio.Dispose();
        }
    }

    [Fact]
    public async Task A_warning_shows_at_once_and_lingers_after_it_has_passed()
    {
        var backend = new Noisy();
        using var radio = new RadioService(new RadioServiceTests.Ctx(), NullLogger<RadioService>.Instance, [backend]);
        radio.Connect(new ConnectCmd("", 100_000_000, 2_000_000));

        backend.Open_!.Say(true);
        await Until(() => radio.GetState().Warning == "Too strong.");
        backend.Open_.Say(false);
        Assert.Equal("Too strong.", radio.GetState().Warning);
        await Until(() => radio.GetState().Warning is null);

        radio.Disconnect();
    }

    private static async Task Until(Func<bool> done)
    {
        for (var i = 0; i < 100 && !done(); i++) await Task.Delay(100);
        Assert.True(done());
    }
}
