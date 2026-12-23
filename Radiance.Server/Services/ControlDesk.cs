using Radiance.Shared;
using Radiance.Shared.Settings;

namespace Radiance.Server.Services;

public enum ControlLevel { Listener, Operator, Owner }

/// <summary>One device of one person. <paramref name="Key"/> stays the same when its page reloads.</summary>
public record ControlSeat(string Key, string Account, string Name, string Device, ControlLevel Level, bool Local);

/// <summary>
/// Who is at the controls: the one device that may move the radio and change its settings, which everyone shares. Operators take
/// them when they are free and ask for them when they are not; owners can take them at any time, or hand them to anyone connected.
/// A seat that is left alone frees itself. This class only decides; <see cref="ControlHost"/> tells the clients.
/// </summary>
public sealed class ControlDesk(TimeProvider clock, Func<ServerSettings>? settings = null)
{
    private ServerSettings Rules => settings?.Invoke() ?? new ServerSettings();
    private TimeSpan IdleFor => TimeSpan.FromMinutes(Rules.IdleMinutes);

    /// <summary>Left alone this long, the controls are free, unless the server says otherwise.</summary>
    public static readonly TimeSpan Idle = TimeSpan.FromMinutes(5);
    /// <summary>How long the holder has to answer a request, unless the server says otherwise.</summary>
    public static readonly TimeSpan AnswerWithin = TimeSpan.FromSeconds(30);
    /// <summary>An unanswered request is granted only if the holder has done nothing for this long.</summary>
    public static readonly TimeSpan Away = TimeSpan.FromSeconds(60);
    /// <summary>A holder whose connection drops keeps the seat this long, for a reload or a patchy network.</summary>
    public static readonly TimeSpan Reconnect = TimeSpan.FromSeconds(30);

    /// <summary>After a turn runs out, how long before the same person can pick the controls up again.</summary>
    public static readonly TimeSpan Rest = TimeSpan.FromSeconds(60);

    private readonly object _lock = new();
    private readonly Dictionary<string, ControlSeat> _connections = new();
    private ControlSeat? _holder;
    private DateTimeOffset _lastActive;
    private DateTimeOffset? _until, _goneAt;
    private bool _limited;
    private (string Account, DateTimeOffset Until)? _rest;
    private (ControlSeat From, DateTimeOffset Expires)? _ask;
    private bool _dirty;

    /// <summary>Something anyone can see has changed. Raised outside the lock.</summary>
    public event Action? Changed;

    private DateTimeOffset Now => clock.GetUtcNow();

    private T Do<T>(Func<T> what)
    {
        bool dirty = false;
        try
        {
            lock (_lock)
            {
                try { Expire(); return what(); }
                finally { dirty = _dirty; _dirty = false; }
            }
        }
        finally { if (dirty) Changed?.Invoke(); }
    }

    private void Do(Action what) => Do(() => { what(); return true; });

    private bool Connected(ControlSeat seat) => _connections.Values.Any(c => c.Key == seat.Key);
    private ControlSeat Seat(string connectionId) =>
        _connections.GetValueOrDefault(connectionId) ?? throw new InvalidOperationException("That device is no longer connected.");
    private bool Holds(ControlSeat seat) => _holder?.Key == seat.Key;

    private void Hand(ControlSeat? seat, DateTimeOffset? until = null, bool given = false)
    {
        _holder = seat;
        _lastActive = Now;
        // An operator's turn may be limited. A time an owner gave, or "until released", stands as given.
        _limited = !given && until is null && seat is { Level: ControlLevel.Operator } && Rules.MaxTurnMinutes > 0;
        _until = _limited ? Now + TimeSpan.FromMinutes(Rules.MaxTurnMinutes) : until;
        _goneAt = seat is null || Connected(seat) ? null : Now;
        if (seat is null || _ask?.From.Key == seat.Key) _ask = null;
        _dirty = true;
    }

    /// <summary>The seat is empty now: whoever was asking for it gets it.</summary>
    private void Free()
    {
        var next = _ask?.From;
        _ask = null;
        Hand(next);
    }

    private void Expire()
    {
        if (_holder is not null && _limited && Now >= _until) _rest = (_holder.Account, Now + Rest);
        if (_holder is not null && (Now - _lastActive >= IdleFor || Now >= _until || Now - _goneAt >= Reconnect)) Free();
        if (_ask is { } ask && Now >= ask.Expires)
        {
            if (Now - _lastActive >= Away) Hand(ask.From);
            _ask = null;
            _dirty = true;
        }
    }

    public void Tick() => Do(() => { });

    public void Join(string connectionId, ControlSeat seat) => Do(() =>
    {
        _connections[connectionId] = seat;
        if (Holds(seat)) { _holder = seat; _goneAt = null; }
        _dirty = true;
    });

    public void Leave(string connectionId) => Do(() =>
    {
        if (!_connections.Remove(connectionId, out var seat)) return;
        if (Holds(seat) && !Connected(seat)) _goneAt = Now;
        if (_ask?.From.Key == seat.Key && !Connected(seat)) _ask = null;
        _dirty = true;
    });

    /// <summary>
    /// For a change to the shared radio from this connection. Null if it may: it holds the controls, or they were free and its
    /// account may take them (it now holds them). Otherwise, why not.
    /// </summary>
    public string? Move(string connectionId) => Do<string?>(() =>
    {
        var seat = Seat(connectionId);
        if (Holds(seat)) { _lastActive = Now; _dirty = true; return null; }
        if (_holder is not null) return $"{Describe(_holder)} is at the controls.";
        if (seat.Level == ControlLevel.Listener) return "Your account can listen anywhere in view, but not move the radio.";
        if (WhyNotFree(seat) is { } why) return why;
        Hand(seat);
        return null;
    });

    public void Take(string connectionId) => Do(() =>
    {
        var seat = Seat(connectionId);
        if (Holds(seat)) return;
        if (seat.Level == ControlLevel.Listener) throw new InvalidOperationException("Your account cannot take the controls.");
        if (_holder is not null && seat.Level != ControlLevel.Owner)
            throw new InvalidOperationException($"{Describe(_holder)} is at the controls. Ask for them instead.");
        if (_holder is null && WhyNotFree(seat) is { } why) throw new InvalidOperationException(why);
        Hand(seat);
    });

    public void Release(string connectionId) => Do(() => { if (Holds(Seat(connectionId))) Free(); });

    public void Request(string connectionId) => Do(() =>
    {
        var seat = Seat(connectionId);
        if (Holds(seat)) return;
        if (seat.Level == ControlLevel.Listener) throw new InvalidOperationException("Your account cannot take the controls.");
        if (_holder is null)
        {
            if (WhyNotFree(seat) is { } why) throw new InvalidOperationException(why);
            Hand(seat); return;
        }
        if (_ask is { } other && other.From.Key != seat.Key) throw new InvalidOperationException($"{other.From.Name} is already asking. Try again shortly.");
        _ask ??= (seat, Now + TimeSpan.FromSeconds(Rules.AnswerSeconds));
        _dirty = true;
    });

    public void CancelRequest(string connectionId) => Do(() =>
    {
        if (_ask?.From.Key == Seat(connectionId).Key) { _ask = null; _dirty = true; }
    });

    public void Answer(string connectionId, bool allow) => Do(() =>
    {
        if (!Holds(Seat(connectionId)) || _ask is not { } ask) return;
        if (allow) Hand(ask.From);
        else { _ask = null; _lastActive = Now; _dirty = true; }
    });

    /// <summary>An owner hands the controls to a connected device, whatever its account, for some minutes or until released.</summary>
    public void Give(string from, string to, int? minutes) => Do(() =>
    {
        if (Seat(from).Level != ControlLevel.Owner) throw new InvalidOperationException("Only an owner can hand over the controls.");
        Hand(Seat(to), minutes is > 0 ? Now + TimeSpan.FromMinutes(minutes.Value) : null, given: true);
    });

    /// <summary>The holder touched something, so the seat is not idle.</summary>
    public void Activity(string connectionId) => Do(() =>
    {
        if (_connections.TryGetValue(connectionId, out var seat) && Holds(seat)) { _lastActive = Now; _dirty = true; }
    });

    /// <summary>The radio was stopped: nobody holds anything.</summary>
    public void Clear() => Do(() => { _ask = null; Hand(null); });

    private static string Describe(ControlSeat s) => s.Account == "local" ? "Someone at the server computer" : s.Name;

    /// <summary>Why this device may not pick up controls that nobody holds, or null if it may.</summary>
    private string? WhyNotFree(ControlSeat seat) =>
        seat.Level == ControlLevel.Owner ? null
        : Rules.OnlyOwnersTakeFree ? "Only an owner can hand you the controls on this server."
        : _rest is { } r && r.Account == seat.Account && Now < r.Until ? "Your turn just ended. Others get a minute first."
        : null;

    /// <summary>Who is asking an owner for the controls right now, or null.</summary>
    public (string Name, string Device)? AskingAnOwner()
    {
        lock (_lock) return _ask is { } a && _holder?.Level == ControlLevel.Owner ? (a.From.Name, a.From.Device) : null;
    }

    public string[] Connections() { lock (_lock) return _connections.Keys.ToArray(); }

    /// <summary>The controls as one connection sees them.</summary>
    public ControlState For(string connectionId) => Do(() =>
    {
        var me = _connections.GetValueOrDefault(connectionId);
        var you = me is not null && Holds(me);
        var owner = me?.Level == ControlLevel.Owner;
        var may = me is not null && me.Level != ControlLevel.Listener;
        double Left(DateTimeOffset at) => Math.Max(0, (at - Now).TotalSeconds);
        return new ControlState(
            Held: _holder is not null,
            HolderName: _holder?.Name ?? "",
            HolderDevice: _holder?.Device ?? "",
            HolderLocal: _holder?.Account == "local",
            You: you,
            YourAccount: _holder is not null && me?.Account == _holder.Account,
            IdleInSec: _holder is null ? null : Left(_lastActive + IdleFor),
            EndsInSec: _until is { } u ? Left(u) : null,
            Ask: _ask is { } a ? new ControlAsk(a.From.Name, a.From.Device, a.From.Key == me?.Key, Left(a.Expires)) : null,
            CanTake: !you && (owner || (may && _holder is null && WhyNotFree(me!) is null)),
            CanRequest: !you && !owner && may && _holder is not null && _ask?.From.Key != me?.Key,
            HolderConnections: owner && _holder is not null ? _connections.Where(c => c.Value.Key == _holder.Key).Select(c => c.Key).ToArray() : []);
    });
}
