namespace Radiance.Shared;

/// <summary>
/// Typed client interface — used exclusively by Hub&lt;IRadioClient&gt; on the
/// server to get compile-time checked Clients.* calls.
/// </summary>
public interface IRadioClient
{
    Task DeviceList(DeviceInfo[] devices);
    Task RadioDrivers(DriverStatus[] drivers);
    Task DeviceState(DeviceState state);
    Task WaterfallLine(WaterfallLine line);
    Task Metrics(string demodId, SignalMetrics metrics);
    /// <summary>Who is connected. Sent to owners only.</summary>
    Task Presence(PresenceEntry[] people);
    /// <summary>Tells one connection that an owner is disconnecting it, so it does not reconnect by itself.</summary>
    Task Removed();
    /// <summary>Who is at the controls, as this connection sees it.</summary>
    Task Controls(ControlState state);
    /// <summary>The radio moved away from a demodulator, so it has been removed.</summary>
    Task DemodDropped(string id, double hz);
}