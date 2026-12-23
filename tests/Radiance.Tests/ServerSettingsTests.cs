using Radiance.Server.Services;
using Radiance.Shared;
using Radiance.Shared.Settings;

namespace Radiance.Tests;

public class ServerSettingsTests
{
    sealed class Clock : TimeProvider
    {
        private DateTimeOffset _now = new(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => _now;
        public void Pass(double seconds) => _now = _now.AddSeconds(seconds);
    }

    readonly Clock _clock = new();
    ServerSettings _rules = new();

    ControlDesk Desk()
    {
        var desk = new ControlDesk(_clock, () => _rules);
        foreach (var (who, level) in new[] { ("owner", ControlLevel.Owner), ("ford", ControlLevel.Operator), ("arthur", ControlLevel.Operator) })
            desk.Join(who, new ControlSeat($"{who}|device", who, who, "Test", level, false));
        return desk;
    }

    [Fact]
    public void The_file_is_read_again_after_it_is_saved_and_silly_numbers_are_pulled_into_range()
    {
        var dir = Directory.CreateTempSubdirectory().FullName;
        try
        {
            var file = new ServerSettingsFile(dir);
            Assert.Equal(new ServerSettings(), file.Current);
            file.Save(new ServerSettings { IdleMinutes = 0, AnswerSeconds = 9999, OnlyOwnersTakeFree = true });
            var read = new ServerSettingsFile(dir).Current;
            Assert.Equal((1, 300, true), (read.IdleMinutes, read.AnswerSeconds, read.OnlyOwnersTakeFree));
            Assert.Equal(read, file.Current);
        }
        finally { Directory.Delete(dir, true); }
    }

    [Fact]
    public void Idle_time_follows_the_setting()
    {
        _rules = new() { IdleMinutes = 1 };
        var desk = Desk();
        Assert.Null(desk.Move("ford"));
        _clock.Pass(61);
        Assert.Equal("", desk.For("owner").HolderName);
    }

    [Fact]
    public void Only_owners_take_free_controls_when_set_but_can_still_hand_them_over()
    {
        _rules = new() { OnlyOwnersTakeFree = true };
        var desk = Desk();
        Assert.NotNull(desk.Move("ford"));
        Assert.False(desk.For("ford").CanTake);
        Assert.Throws<InvalidOperationException>(() => desk.Take("ford"));
        desk.Give("owner", "ford", null);
        Assert.Null(desk.Move("ford"));
    }

    [Fact]
    public void A_turn_that_runs_out_leaves_the_controls_to_others_for_a_minute()
    {
        _rules = new() { MaxTurnMinutes = 10, IdleMinutes = 60 };
        var desk = Desk();
        Assert.Null(desk.Move("ford"));
        _clock.Pass(10 * 60 + 1);
        Assert.NotNull(desk.Move("ford"));
        Assert.Null(desk.Move("arthur"));
        desk.Release("arthur");
        _clock.Pass(60);
        Assert.Null(desk.Move("ford"));
    }

    [Fact]
    public void Owners_and_handed_over_turns_are_not_cut_short()
    {
        _rules = new() { MaxTurnMinutes = 1, IdleMinutes = 60 };
        var desk = Desk();
        desk.Take("owner");
        _clock.Pass(120);
        Assert.Equal("owner", desk.For("ford").HolderName);
        desk.Give("owner", "ford", null);
        _clock.Pass(120);
        Assert.Equal("ford", desk.For("owner").HolderName);
    }

    [Fact]
    public void Guests_get_the_name_but_not_where_the_radio_is()
    {
        var state = new DeviceState(true, "simulated", "Simulated radio", "sim-1", 100e6, 2e6, false, [], [], null, [], new RadioProfile("Balcony", "Brooklyn", "FN30", []));
        var seen = StateBroadcast.WithoutLocation(state).Profile!;
        Assert.Equal(("Balcony", null, null), (seen.Name, seen.Place, seen.Grid));
    }
}
