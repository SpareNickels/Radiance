using Microsoft.JSInterop;
using Radiance.Shared;
using Radiance.Web.Models;
using System.Text.Json;

namespace Radiance.Web.Services;

public class MemoryService(IJSRuntime js, IReceiverService receiver)
{
    private const string StorageKey = "radiance.memories";
    private const int ChannelCount = 16;

    public List<MemoryChannel?> Channels { get; private set; } =
        new(Enumerable.Repeat<MemoryChannel?>(null, ChannelCount));

    public int? ActiveIndex { get; private set; }

    public event Action? Changed;

    // ── Load / save ──────────────────────────────────────────────────────────

    public async Task LoadAsync()
    {
        try
        {
            var json = await js.InvokeAsync<string?>("localStorage.getItem", StorageKey);
            if (!string.IsNullOrEmpty(json))
            {
                var saved = JsonSerializer.Deserialize<List<MemoryChannel?>>(json);
                if (saved is not null)
                {
                    Channels = saved;
                    // Ensure always ChannelCount slots
                    while (Channels.Count < ChannelCount) Channels.Add(null);
                }
            }
        }
        catch { }

        // Seed with some useful defaults if all empty
        if (Channels.All(c => c is null))
            SeedDefaults();

        Changed?.Invoke();
    }

    private void SeedDefaults()
    {
        var defaults = new[]
        {
            (0,  "ATIS",    121_950_000.0, DemodMode.AM),
            (1,  "Ground",  121_900_000.0, DemodMode.AM),
            (2,  "Tower",   118_700_000.0, DemodMode.AM),
            (3,  "Approach",119_100_000.0, DemodMode.AM),
            (4,  "Guard",   121_500_000.0, DemodMode.AM),
            (5,  "WX-1",    162_550_000.0, DemodMode.NFM),
            (6,  "WX-2",    162_400_000.0, DemodMode.NFM),
            (7,  "20m CW",   14_000_000.0, DemodMode.CW),
        };

        foreach (var (i, lbl, freq, mode) in defaults)
        {
            Channels[i] = new MemoryChannel
            {
                Index = i,
                Label = lbl,
                FrequencyHz = freq,
                Mode = mode,
                FilterLowHz = mode == DemodMode.CW ? -250 : -4500,
                FilterHighHz = mode == DemodMode.CW ? 250 : 4500,
                SquelchDb = -90,
                SquelchEnabled = false,
                Antenna = AntennaPort.Antenna_A,
                LnaState = 3,
                AgcEnabled = true,
                GainDb = 40,
            };
        }
    }

    // ── Recall ───────────────────────────────────────────────────────────────

    public async Task RecallAsync(int index)
    {
        var ch = Channels.ElementAtOrDefault(index);
        if (ch is null) return;

        ActiveIndex = index;

        await receiver.SetFrequencyAsync(ch.FrequencyHz);
        await receiver.SetVfoOffsetAsync(0);
        await receiver.SetModeAsync(ch.Mode);
        await receiver.SetFilterAsync(ch.FilterLowHz, ch.FilterHighHz);
        await receiver.SetSquelchAsync(ch.SquelchDb, ch.SquelchEnabled);
        await receiver.SetAntennaAsync(ch.Antenna);
        await receiver.SetLnaStateAsync(ch.LnaState);
        await receiver.SetGainAsync(ch.GainDb, ch.AgcEnabled);

        Changed?.Invoke();
    }

    // ── Write ─────────────────────────────────────────────────────────────────

    public async Task WriteAsync(int index, string label)
    {
        while (Channels.Count <= index) Channels.Add(null);
        Channels[index] = MemoryChannel.FromState(index, label, receiver.State);
        ActiveIndex = index;
        await PersistAsync();
        Changed?.Invoke();
    }

    public async Task ClearAsync(int index)
    {
        if (index < Channels.Count) Channels[index] = null;
        if (ActiveIndex == index) ActiveIndex = null;
        await PersistAsync();
        Changed?.Invoke();
    }

    // ── Persist ───────────────────────────────────────────────────────────────

    private async Task PersistAsync()
    {
        try
        {
            var json = JsonSerializer.Serialize(Channels);
            await js.InvokeVoidAsync("localStorage.setItem", StorageKey, json);
        }
        catch { }
    }
}