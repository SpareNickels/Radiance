namespace Radiance.Web.Services;

/// <summary>
/// Central registry of all rackable modules.
/// Add new modules here — they automatically appear in the library panel.
/// </summary>
public class ModuleRegistry
{
    private readonly Dictionary<string, ModuleDefinition> _modules = new();

    public ModuleRegistry() => RegisterDefaults();

    private void RegisterDefaults()
    {
        Register<Components.Modules.VfoPanel>("VfoPanel", "VFO - A", ModuleCategory.Tuning);
        Register<Components.Modules.DemodPanel>("DemodPanel", "Demod", ModuleCategory.Demodulation);
        Register<Components.Modules.RfPanel>("RfPanel", "RF Front End", ModuleCategory.Tuning);
        Register<Components.Modules.AudioPanel>("AudioPanel", "Audio", ModuleCategory.Audio);
        Register<Components.Modules.SpectrumWaterfall>("SpectrumWaterfall", "Spectrum / Waterfall", ModuleCategory.Display);
        Register<Components.Modules.AudioScope>("AudioScope", "Audio Scope", ModuleCategory.Display);
        Register<Components.Modules.SignalHistory>("SignalHistory", "Signal History", ModuleCategory.Meters);
        Register<Components.Modules.SmeterPanel>("SmeterPanel", "S-Meter", ModuleCategory.Meters);
        Register<Components.Modules.MemoryPanel>("MemoryPanel", "Memory Channels", ModuleCategory.System);
        Register<Components.Modules.StatusPanel>("StatusPanel", "Status", ModuleCategory.System);
        Register<Components.Modules.RadioDebugger>("RadioDebugger", "Radio Debugger", ModuleCategory.System);
    }

    private void Register<TComponent>(string id, string displayName, ModuleCategory category)
        where TComponent : Microsoft.AspNetCore.Components.IComponent
    {
        _modules[id] = new ModuleDefinition(id, displayName, category, typeof(TComponent));
    }

    public ModuleDefinition? Get(string id) =>
        _modules.TryGetValue(id, out var def) ? def : null;

    public IEnumerable<ModuleDefinition> All => _modules.Values;

    public IEnumerable<ModuleDefinition> ByCategory(ModuleCategory cat) =>
        _modules.Values.Where(m => m.Category == cat);
}

public record ModuleDefinition(
    string Id,
    string DisplayName,
    ModuleCategory Category,
    Type ComponentType);

public enum ModuleCategory
{
    Tuning,
    Demodulation,
    Audio,
    Display,
    Meters,
    Decoders,
    System,
}