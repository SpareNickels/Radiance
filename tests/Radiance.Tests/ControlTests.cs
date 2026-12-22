using Radiance.Server.Services;

namespace Radiance.Tests;

public class ControlDeskTests
{
    sealed class Clock : TimeProvider
    {
        private DateTimeOffset _now = new(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => _now;
        public void Pass(double seconds) => _now = _now.AddSeconds(seconds);
    }

    readonly Clock _clock = new();
    readonly ControlDesk _desk;

    public ControlDeskTests()
    {
        _desk = new ControlDesk(_clock);
        Join("owner", ControlLevel.Owner);
        Join("ford", ControlLevel.Operator);
        Join("arthur", ControlLevel.Operator);
        Join("guest", ControlLevel.Listener);
    }

    void Join(string who, ControlLevel level, string? connection = null) =>
        _desk.Join(connection ?? who, new ControlSeat($"{who}|device", who, who, "Test", level, false));

    string Holder => _desk.For("owner").HolderName;

    [Fact]
    public void Free_controls_go_to_the_first_who_moves_the_radio_but_not_to_a_listener()
    {
        Assert.NotNull(_desk.Move("guest"));
        Assert.Equal("", Holder);
        Assert.Null(_desk.Move("ford"));
        Assert.Equal("ford", Holder);
        Assert.Contains("ford", _desk.Move("arthur"));
        Assert.NotNull(_desk.Move("owner"));        // an owner takes over on purpose, not by tuning
    }

    [Fact]
    public void Owners_can_take_over_and_operators_cannot()
    {
        _desk.Take("ford");
        Assert.Throws<InvalidOperationException>(() => _desk.Take("arthur"));
        Assert.Throws<InvalidOperationException>(() => _desk.Take("guest"));
        _desk.Take("owner");
        Assert.Equal("owner", Holder);
    }

    [Fact]
    public void A_request_is_granted_or_refused_by_the_holder()
    {
        _desk.Take("ford");
        _desk.Request("arthur");
        Assert.Equal("arthur", _desk.For("ford").Ask!.Name);
        _desk.Answer("arthur", true);               // not theirs to answer
        Assert.Equal("ford", Holder);
        _desk.Answer("ford", false);
        Assert.Null(_desk.For("ford").Ask);
        _desk.Request("arthur");
        _desk.Answer("ford", true);
        Assert.Equal("arthur", Holder);
    }

    [Fact]
    public void An_unanswered_request_passes_only_from_a_holder_who_is_away()
    {
        _desk.Take("ford");
        _desk.Request("arthur");
        _clock.Pass(31);
        Assert.Equal("ford", Holder);               // they were here half a minute ago
        Assert.Null(_desk.For("ford").Ask);

        _clock.Pass(40);
        _desk.Request("arthur");
        _clock.Pass(31);
        Assert.Equal("arthur", Holder);
    }

    [Fact]
    public void An_idle_seat_frees_itself_and_activity_keeps_it()
    {
        _desk.Take("ford");
        _clock.Pass(240); _desk.Activity("ford");
        _clock.Pass(240);
        Assert.Equal("ford", Holder);
        _clock.Pass(61);
        Assert.Equal("", Holder);
    }

    [Fact]
    public void A_reload_keeps_the_seat_and_leaving_gives_it_up_after_a_moment()
    {
        _desk.Take("ford");
        _desk.Leave("ford");
        _clock.Pass(10);
        Join("ford", ControlLevel.Operator, "ford-again");
        _clock.Pass(60);
        Assert.Equal("ford", Holder);

        _desk.Leave("ford-again");
        _clock.Pass(31);
        Assert.Equal("", Holder);
    }

    [Fact]
    public void An_owner_can_hand_the_controls_even_to_a_listener_for_a_while()
    {
        Assert.Throws<InvalidOperationException>(() => _desk.Give("ford", "guest", 1));
        _desk.Give("owner", "guest", 2);
        Assert.Null(_desk.Move("guest"));
        _clock.Pass(121);
        Assert.Equal("", Holder);
    }
}
