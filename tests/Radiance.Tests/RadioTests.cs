using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging.Abstractions;
using Radiance.Server.Hubs;
using Radiance.Server.Native;
using Radiance.Server.Radios;
using Radiance.Server.Services;
using Radiance.Shared;

namespace Radiance.Tests;

public class RadioCapabilityTests
{
    [Theory]
    [InlineData(1)]
    [InlineData(255)]
    [InlineData(6)]
    [InlineData(2)]
    [InlineData(3)]
    [InlineData(4)]
    [InlineData(7)]
    public void Every_sdrplay_model_describes_itself_soundly(int model)
    {
        var caps = SdrPlaySource.Describe(new SdrPlayDevice { SerNo = "X", HwVer = (SdrPlayHwVer)model });
        Assert.Empty(RadioCapabilitiesCheck.Problems(caps));
    }

    [Fact]
    public void The_lna_range_matches_the_model_and_not_one_fixed_number()
    {
        int Max(SdrPlayHwVer v) => (int)SdrPlaySource.Describe(new SdrPlayDevice { HwVer = v }).Gains.First(g => g.Id == "lna").Max;
        Assert.Equal(8, Max(SdrPlayHwVer.RSP2));
        Assert.Equal(9, Max(SdrPlayHwVer.RSP1A));
        Assert.Equal(27, Max(SdrPlayHwVer.RSPdx));
    }

    [Fact]
    public void Options_that_power_the_antenna_start_off_and_are_marked_as_such()
    {
        var caps = SdrPlaySource.Describe(new SdrPlayDevice { HwVer = SdrPlayHwVer.RSPdx });
        var biasT = caps.Options.Single(o => o.Id == "bias-t");
        Assert.True(biasT.Caution);
        Assert.Equal("off", biasT.Default);
    }

    [Fact]
    public void The_simulated_radio_describes_itself_soundly()
    {
        using var src = new SimulatedBackend().Open("simulated:sim-1");
        Assert.Empty(RadioCapabilitiesCheck.Problems(src.Capabilities));
    }
}

public class RadioServiceTests
{
    sealed class NoClient : IRadioClient
    {
        public Task Controls(ControlState state) => Task.CompletedTask;
        public Task DemodDropped(string id, double hz) => Task.CompletedTask;
        public Task DeviceList(DeviceInfo[] d) => Task.CompletedTask;
        public Task RadioDrivers(DriverStatus[] drivers) => Task.CompletedTask;
        public Task DeviceState(DeviceState s) => Task.CompletedTask;
        public Task WaterfallLine(WaterfallLine l) => Task.CompletedTask;
        public Task Metrics(string id, SignalMetrics m) => Task.CompletedTask;
        public Task Presence(PresenceEntry[] p) => Task.CompletedTask;
        public Task Removed() => Task.CompletedTask;
    }
    sealed class Clients : IHubClients<IRadioClient>
    {
        static readonly IRadioClient C = new NoClient();
        public IRadioClient All => C;
        public IRadioClient AllExcept(IReadOnlyList<string> e) => C;
        public IRadioClient Client(string id) => C;
        public IRadioClient Group(string g) => C;
        public IRadioClient GroupExcept(string g, IReadOnlyList<string> e) => C;
        public IRadioClient Groups(IReadOnlyList<string> g) => C;
        public IRadioClient User(string u) => C;
        public IRadioClient Users(IReadOnlyList<string> u) => C;
        IRadioClient IHubClients<IRadioClient>.Clients(IReadOnlyList<string> ids) => C;
    }
    internal sealed class Ctx : IHubContext<RadioHub, IRadioClient>
    {
        public IHubClients<IRadioClient> Clients { get; } = new Clients();
        public IGroupManager Groups => throw new NotSupportedException();
    }

    [Fact]
    public async Task Presence_shows_who_is_listening_and_can_end_a_connection()
    {
        var presence = new PresenceService(new Ctx());
        var closed = new TaskCompletionSource();
        presence.Join(new PresenceEntry("c1", "pat", "viewer", false, false, false, "iPhone, Safari", DateTimeOffset.UtcNow, []), () => closed.SetResult());

        presence.Listening("c1", "d1", true);
        presence.Listening("c1", "d1", true);
        presence.Listening("c1", "d1", false);
        Assert.Equal(["d1"], presence.List().Single().Listening);   // still playing it once
        presence.Listening("c1", "d1", false);
        Assert.Empty(presence.List().Single().Listening);

        Assert.False(await presence.Remove("nobody"));
        Assert.True(await presence.Remove("c1"));
        Assert.Equal(closed.Task, await Task.WhenAny(closed.Task, Task.Delay(5000)));
        presence.Leave("c1");
        presence.Listening("c1", "d1", false);                     // a stream that ends after its connection is ignored
        Assert.Empty(presence.List());
    }

    [Theory]
    [InlineData("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1", "iPhone, Safari")]
    [InlineData("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0", "Windows, Edge")]
    [InlineData("", "Unknown device")]
    public void A_device_is_named_from_what_its_browser_says(string userAgent, string expected) =>
        Assert.Equal(expected, PresenceService.DeviceName(userAgent));

    static RadioService Service() => new(new Ctx(), NullLogger<RadioService>.Instance, [new SimulatedBackend()]);

    static readonly Action Allowed = () => { };
    static readonly Action Refused = () => throw new HubException("not allowed");

    static CreateDemodCmd Demod(double hz) => new("", hz, DemodMode.AM, -5000, 5000);

    [Fact]
    public async Task A_simulated_radio_runs_the_whole_pipeline_and_the_state_describes_it()
    {
        using var radio = Service();
        var lines = new TaskCompletionSource<int>();
        radio.WaterfallLineReady += (_, seq) => lines.TrySetResult(seq);

        Assert.Single(radio.ListDevices());
        radio.Connect(new ConnectCmd("", 100_000_000, 2_000_000));

        var st = radio.GetState();
        Assert.True(st.Connected);
        Assert.Equal("simulated", st.Backend);
        Assert.NotNull(st.Capabilities);
        Assert.Equal(5, st.Gains["level"]);
        Assert.Equal("on", st.Options["carriers"]);
        Assert.Contains(radio.ListDevices(), d => d.InUse);
        Assert.Equal(lines.Task, await Task.WhenAny(lines.Task, Task.Delay(5000)));
    }

    [Fact]
    public void Settings_are_checked_against_what_the_radio_says_it_can_do()
    {
        using var radio = Service();
        radio.Connect(new ConnectCmd("simulated:sim-1", 100_000_000, 2_000_000));
        Assert.Throws<ArgumentOutOfRangeException>(() => radio.SetSampleRate(3_333_333));
        Assert.Throws<ArgumentException>(() => radio.SetGainStage("nonsense", 1));
        Assert.Throws<ArgumentException>(() => radio.SetOption("carriers", "maybe"));
        Assert.Throws<ArgumentOutOfRangeException>(() => radio.SetHwCenter(5));

        radio.SetGainStage("level", 99);                    // clamped into the stage's range
        Assert.Equal(10, radio.GetState().Gains["level"]);
        radio.SetOption("carriers", "off");
        Assert.Equal("off", radio.GetState().Options["carriers"]);
    }

    [Fact]
    public void A_listener_cannot_move_the_span_but_someone_who_may_retune_can()
    {
        using var radio = Service();
        radio.Connect(new ConnectCmd("", 100_000_000, 2_000_000));

        radio.CreateDemod(Demod(100_200_000), Refused);                  // inside the span: fine for anyone
        Assert.Equal(100_000_000, radio.GetState().HwCenterHz);

        radio.CreateDemod(Demod(100_960_000), Refused);                            // near the edge, but still on screen
        Assert.Equal(100_000_000, radio.GetState().HwCenterHz);

        Assert.Throws<HubException>(() => radio.CreateDemod(Demod(145_000_000), Refused));
        Assert.Equal(100_000_000, radio.GetState().HwCenterHz);                   // and the span did not move

        radio.CreateDemod(Demod(145_000_000), Allowed);
        Assert.Equal(145_000_000, radio.GetState().HwCenterHz);
    }

    [Theory]
    [InlineData(250_000)]
    [InlineData(2_048_000)]
    [InlineData(2_400_000)]
    public void Every_kind_of_rtl_span_gives_audio(double rate)
    {
        using var radio = new RadioService(new Ctx(), NullLogger<RadioService>.Instance, [new RtlSdrBackend(new RtlSdrTests.FakeApi(), NullLogger.Instance)]);
        using var heard = new ManualResetEventSlim();
        radio.AudioReady += (_, pcm) => { if (pcm.Length > 0) heard.Set(); };
        radio.Connect(new ConnectCmd("", 100_000_000, rate));
        Assert.Equal(rate, radio.GetState().SampleRateHz);
        radio.SetAudioEnabled(radio.CreateDemod(Demod(100_010_000), Refused), true);
        Assert.True(heard.Wait(5000));
        radio.Disconnect();
    }

    [Fact]
    public void A_channel_the_radio_moves_away_from_is_removed_after_a_moment()
    {
        using var radio = Service();
        radio.Connect(new ConnectCmd("", 100_000_000, 2_000_000));
        var id = radio.CreateDemod(Demod(100_200_000), Refused);
        var t = DateTimeOffset.UnixEpoch;

        radio.SetHwCenter(145_000_000);
        Assert.Empty(radio.DropUncovered(t));
        radio.SetHwCenter(100_000_000);                       // swept past and back
        Assert.Empty(radio.DropUncovered(t.AddSeconds(5)));

        radio.SetHwCenter(145_000_000);
        Assert.Empty(radio.DropUncovered(t.AddSeconds(6)));
        Assert.Equal(id, Assert.Single(radio.DropUncovered(t.AddSeconds(10))).Id);
        Assert.Empty(radio.GetState().Demods);
    }

    [Fact]
    public void A_channel_can_be_changed_only_by_its_maker_or_an_owner()
    {
        using var radio = Service();
        radio.Connect(new ConnectCmd("", 100_000_000, 2_000_000));
        var pat = new DemodCaller("pat", "pat", false);
        var guest = new DemodCaller("guest:abc", "Guest", false);
        var owner = new DemodCaller("local", "This computer", true);

        var id = radio.CreateDemod(Demod(100_200_000), Refused, pat);
        Assert.Equal("pat", radio.GetState().Demods.Single().MadeBy);

        var move = new UpdateDemodCmd(id, 100_300_000, DemodMode.AM, -5000, 5000);
        Assert.Throws<HubException>(() => radio.UpdateDemod(move, Refused, guest));
        Assert.Throws<HubException>(() => radio.SetSquelch(id, -50, true, guest));
        Assert.Throws<HubException>(() => radio.DestroyDemod(id, guest));
        Assert.Equal(100_200_000, radio.GetState().Demods.Single().FrequencyHz);

        radio.UpdateDemod(move, Refused, pat);
        radio.DestroyDemod(id, owner);
        Assert.Empty(radio.GetState().Demods);
    }

    [Fact]
    public void A_departing_guest_takes_only_their_own_channels()
    {
        using var radio = Service();
        radio.Connect(new ConnectCmd("", 100_000_000, 2_000_000));
        radio.CreateDemod(Demod(100_100_000), Refused, new DemodCaller("guest:abc", "Guest", false));
        radio.CreateDemod(Demod(100_200_000), Refused, new DemodCaller("pat", "pat", false));

        Assert.True(radio.DestroyDemodsOf("guest:abc"));
        Assert.Equal("pat", radio.GetState().Demods.Single().MadeById);
    }

    [Fact]
    public void Settings_survive_a_reconnect()
    {
        using var radio = Service();
        radio.Connect(new ConnectCmd("", 0, 0));
        radio.SetGainStage("level", 8);
        radio.Disconnect();
        Assert.False(radio.GetState().Connected);
        radio.Connect(new ConnectCmd("", 0, 0));
        Assert.Equal(8, radio.GetState().Gains["level"]);
    }

    [Fact]
    public void Nothing_works_without_a_radio_and_a_bad_id_is_refused_plainly()
    {
        using var radio = Service();
        Assert.Throws<InvalidOperationException>(() => radio.SetHwCenter(100_000_000));
        Assert.Throws<InvalidOperationException>(() => radio.Connect(new ConnectCmd("rtl:nothing", 0, 0)));
    }
}
