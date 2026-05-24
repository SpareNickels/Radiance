using Radiance.Shared;

namespace Radiance.Web.Models;

public class ReceiverState
{
    // Tuning
    public double CenterFrequencyHz { get; set; } = 120_500_000; // 120.5 MHz default (ATC)
    public double VfoOffsetHz { get; set; } = 0;
    public double BandwidthHz { get; set; } = 10_000_000;  // 10 MHz span

    // Demod
    public DemodMode Mode { get; set; } = DemodMode.AM;
    public double FilterLowHz { get; set; } = -4000;
    public double FilterHighHz { get; set; } = 4000;
    public double SquelchDb { get; set; } = -90;
    public bool SquelchEnabled { get; set; } = false;

    // RF front end
    public AntennaPort Antenna { get; set; } = AntennaPort.Antenna_A;
    public int GainDb { get; set; } = 40;
    public bool AgcEnabled { get; set; } = true;
    public int LnaState { get; set; } = 3;  // RSPdx has LNA states 0-9

    // Audio
    public double Volume { get; set; } = 0.75;
    public bool Muted { get; set; } = false;
    public bool NoiseBlanker { get; set; } = false;
    public bool NotchFilter { get; set; } = false;

    // Derived helpers
    public double TunedFrequencyHz => CenterFrequencyHz + VfoOffsetHz;
    public double SpanStartHz => CenterFrequencyHz - BandwidthHz / 2;
    public double SpanEndHz => CenterFrequencyHz + BandwidthHz / 2;
}

public record WaterfallConfig
{
    public int FftSize { get; init; }
    public float MinDbm { get; init; }
    public float MaxDbm { get; init; }
    public int HistoryLines { get; init; }
    public WaterfallPalette Palette { get; init; }
}

public enum WaterfallPalette { SDRClassic, Grayscale, Inferno, CubeHelix }

/// <summary>
/// Persisted layout — serialized to localStorage.
/// </summary>
public class RackLayout
{
    public int ColumnCount { get; set; } = 3;
    public List<RackColumn> Columns { get; set; } = [];

    public static RackLayout Default() => new()
    {
        ColumnCount = 3,
        Columns =
        [
            new() { Slots = [ new("VfoPanel"), new("DemodPanel"), new("RfPanel"), new("SmeterPanel"), new("StatusPanel") ] },
            new() { Slots = [ new("SpectrumWaterfall"), new("AudioScope"), new("AudioPanel"), new("SignalHistory") ] },
            new() { Slots = [] },
        ]
    };
}

public class RackColumn
{
    public List<SlotEntry> Slots { get; set; } = [];
}

/// <summary>
/// One placed module in the rack.
/// ColSpan/RowSpan reserved for future resize — default 1.
/// </summary>
public class SlotEntry(string moduleId, int colSpan = 1, int rowSpan = 1)
{
    public string ModuleId { get; set; } = moduleId;
    public int ColSpan { get; set; } = colSpan;
    public int RowSpan { get; set; } = rowSpan;
}

public class MemoryChannel
{
    public int Index { get; set; }
    public string Label { get; set; } = "";
    public double FrequencyHz { get; set; }
    public DemodMode Mode { get; set; }
    public double FilterLowHz { get; set; }
    public double FilterHighHz { get; set; }
    public double SquelchDb { get; set; }
    public bool SquelchEnabled { get; set; }
    public AntennaPort Antenna { get; set; }
    public int LnaState { get; set; }
    public bool AgcEnabled { get; set; }
    public int GainDb { get; set; }

    /// Snapshot current receiver state into this channel
    public static MemoryChannel FromState(int index, string label, ReceiverState s) => new()
    {
        Index = index,
        Label = label,
        FrequencyHz = s.TunedFrequencyHz,
        Mode = s.Mode,
        FilterLowHz = s.FilterLowHz,
        FilterHighHz = s.FilterHighHz,
        SquelchDb = s.SquelchDb,
        SquelchEnabled = s.SquelchEnabled,
        Antenna = s.Antenna,
        LnaState = s.LnaState,
        AgcEnabled = s.AgcEnabled,
        GainDb = s.GainDb,
    };

    public string FreqDisplay =>
        FrequencyHz >= 1e9 ? $"{FrequencyHz / 1e9:F4} GHz" :
        FrequencyHz >= 1e6 ? $"{FrequencyHz / 1e6:F4} MHz" :
        FrequencyHz >= 1e3 ? $"{FrequencyHz / 1e3:F3} kHz" :
                             $"{FrequencyHz:F0} Hz";
}
