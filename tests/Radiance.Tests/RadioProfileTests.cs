using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging.Abstractions;
using Radiance.Server.Radios;
using Radiance.Server.Services;
using Radiance.Shared;
using Radiance.Shared.Settings;

namespace Radiance.Tests;

public class RadioProfileTests
{
    // The second stand-in dongle has a choice (direct sampling) and a bias tee, which is all the rules need.
    const string Id = "rtlsdr:00000001#1";

    static RadioService Service(RadioProfiles profiles) => new(new RadioServiceTests.Ctx(), NullLogger<RadioService>.Instance,
        [new RtlSdrBackend(new RtlSdrTests.FakeApi(), NullLogger.Instance)], profiles);

    /// <summary>What the server window does: check against what the radio can do, then write. The server notices.</summary>
    static void Save(RadioService radio, RadioProfiles profiles, RadioProfile profile)
    {
        profiles.Save(Id, RadioProfiles.Checked(profile, radio.GetState().Capabilities!));
        Assert.True(radio.ApplyProfile());
        Assert.False(radio.ApplyProfile());
    }

    static RadioProfile Profile(params ChoiceProfile[] choices) => new(" Shack ", "New York", "fn30AS", choices);

    [Fact]
    public void Power_cannot_reach_what_is_marked_never_to_be_powered()
    {
        var profiles = new RadioProfiles();
        using var radio = Service(profiles);
        radio.Connect(new ConnectCmd(Id, 100_000_000, 2_048_000));
        radio.SetOption("bias-t", "on");
        Save(radio, profiles, Profile(new ChoiceProfile("direct", "Q input", "Long wire", false, true)));
        Assert.Equal("on", radio.GetState().Options["bias-t"]);          // not selected yet

        radio.SetOption("direct", "Q input");
        Assert.Equal("off", radio.GetState().Options["bias-t"]);
        Assert.Throws<InvalidOperationException>(() => radio.SetOption("bias-t", "on"));
        Assert.Equal("Shack", radio.GetState().Profile!.Name);
        Assert.Equal("FN30as", radio.GetState().Profile!.Grid);
        Assert.Equal("Shack", radio.ListDevices().Single(d => d.Id == Id).Label);
    }

    [Fact]
    public void What_is_not_offered_is_left_and_cannot_be_chosen_again()
    {
        var file = Path.Combine(Path.GetTempPath(), $"profiles-{Guid.NewGuid():n}.json");
        try
        {
            var profiles = new RadioProfiles(file);
            using (var radio = Service(profiles))
            {
                radio.Connect(new ConnectCmd(Id, 100_000_000, 2_048_000));
                radio.SetOption("direct", "I input");
                Save(radio, profiles, Profile(new ChoiceProfile("direct", "I input", null, true, false)));
                Assert.Equal("Off", radio.GetState().Options["direct"]);
                Assert.Throws<ArgumentException>(() => radio.SetOption("direct", "I input"));
            }
            // Read back by a later run of the server.
            Assert.Equal("Shack", new RadioProfiles(file).Get(Id)!.Name);
        }
        finally { File.Delete(file); }
    }

    [Fact]
    public void The_radio_starts_as_the_owner_asked_wherever_the_page_was()
    {
        var profiles = new RadioProfiles();
        using var radio = Service(profiles);
        radio.Connect(new ConnectCmd(Id, 100_000_000, 2_048_000));
        var caps = radio.GetState().Capabilities!;
        var start = new RadioStartup(95_500_000, "WFM", 2_400_000, null, new() { ["gone"] = 1 }, new() { ["bias-t"] = "on", ["direct"] = "nonsense" });
        profiles.Save(Id, RadioProfiles.Checked(new RadioProfile(null, null, null, [], start), caps));
        radio.Disconnect();

        radio.Connect(new ConnectCmd(Id, 7_100_000, 1_024_000));
        var state = radio.GetState();
        Assert.Equal((95_500_000d, 2_400_000d), (state.HwCenterHz, state.SampleRateHz));
        Assert.Equal(("on", "Off"), (state.Options["bias-t"], state.Options["direct"]));
        Assert.Equal("WFM", state.Profile!.Startup!.Mode);
    }

    [Fact]
    public void A_profile_that_makes_no_sense_is_refused()
    {
        var known = new KnownRadios();
        using var radio = new RadioService(new RadioServiceTests.Ctx(), NullLogger<RadioService>.Instance,
            [new RtlSdrBackend(new RtlSdrTests.FakeApi(), NullLogger.Instance)], known: known);
        radio.Connect(new ConnectCmd(Id, 100_000_000, 2_048_000));
        var caps = known.List().Single(r => r.Id == Id).Capabilities;    // what the server window works from
        Assert.Throws<ArgumentException>(() => RadioProfiles.Checked(new RadioProfile(null, null, "10001", []), caps));
        Assert.Throws<ArgumentException>(() => RadioProfiles.Checked(Profile(
            [.. new[] { "Off", "I input", "Q input" }.Select(c => new ChoiceProfile("direct", c, null, true, false))]), caps));
    }
}
