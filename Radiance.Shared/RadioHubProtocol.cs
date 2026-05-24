namespace Radiance.Shared;

/// <summary>
/// Typed client interface — used exclusively by Hub&lt;IRadioClient&gt; on the
/// server to get compile-time checked Clients.* calls.
/// </summary>
public interface IRadioClient
{
    Task DeviceList(DeviceInfo[] devices);
    Task DeviceState(DeviceState state);
    Task WaterfallLine(WaterfallLine line);
    Task Metrics(string demodId, SignalMetrics metrics);
}