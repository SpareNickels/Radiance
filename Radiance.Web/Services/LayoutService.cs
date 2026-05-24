using Microsoft.JSInterop;
using Radiance.Web.Models;
using System.Text.Json;

namespace Radiance.Web.Services;

/// <summary>
/// Owns rack layout state, lock/unlock, persistence to localStorage,
/// and the IsDragging flag that gates module updates.
/// </summary>
public class LayoutService(IJSRuntime js, ModuleRegistry registry)
{
    private const string StorageKey = "radiance.layout";

    public RackLayout Layout { get; private set; } = RackLayout.Default();
    public bool IsLocked { get; private set; } = true;
    public bool IsDragging { get; private set; } = false;

    public event Action? LayoutChanged;
    public event Action? LockChanged;
    public event Action? DragChanged;

    // ── Lock / unlock ────────────────────────────────────────────────────────

    public void ToggleLock()
    {
        IsLocked = !IsLocked;
        if (IsLocked) StopDrag(); // always stop drag when locking
        LockChanged?.Invoke();
    }

    public void StartDrag()
    {
        if (IsLocked) return;
        IsDragging = true;
        DragChanged?.Invoke();
    }

    public void StopDrag()
    {
        IsDragging = false;
        DragChanged?.Invoke();
    }

    // ── Mutation ─────────────────────────────────────────────────────────────

    /// Move a module with precise from/to indices to avoid off-by-one on same-column moves.
    public void MoveModule(string moduleId, int fromColumn, int fromIndex, int toColumn, int toIndex)
    {
        // Ensure columns exist
        while (Layout.Columns.Count <= Math.Max(fromColumn, toColumn))
            Layout.Columns.Add(new RackColumn());

        var fromCol = Layout.Columns[fromColumn];
        var toColObj = Layout.Columns[toColumn];

        // Remove from source at exact index (safer than searching by ID)
        if (fromIndex < fromCol.Slots.Count &&
            fromCol.Slots[fromIndex].ModuleId == moduleId)
        {
            fromCol.Slots.RemoveAt(fromIndex);
        }
        else
        {
            // Fallback: find and remove by ID
            var existing = fromCol.Slots.FirstOrDefault(s => s.ModuleId == moduleId);
            if (existing is not null) fromCol.Slots.Remove(existing);
        }

        // Clamp insert index after removal (same-col moves shift indices)
        int insertAt = Math.Clamp(toIndex, 0, toColObj.Slots.Count);
        toColObj.Slots.Insert(insertAt, new SlotEntry(moduleId));

        NotifyAndPersist();
    }

    /// Remove a module from the rack (returns it to the library).
    public void RemoveModule(string moduleId)
    {
        foreach (var col in Layout.Columns)
            col.Slots.RemoveAll(s => s.ModuleId == moduleId);
        NotifyAndPersist();
    }

    /// Add a module to a column from the library.
    public void AddModule(string moduleId, int toColumn = 0)
    {
        if (IsPlaced(moduleId)) return;
        while (Layout.Columns.Count <= toColumn)
            Layout.Columns.Add(new RackColumn());
        Layout.Columns[toColumn].Slots.Add(new SlotEntry(moduleId));
        NotifyAndPersist();
    }

    public bool IsPlaced(string moduleId) =>
        Layout.Columns.Any(c => c.Slots.Any(s => s.ModuleId == moduleId));

    /// Returns all module IDs not currently placed in the rack.
    public IEnumerable<ModuleDefinition> LibraryModules() =>
        registry.All.Where(m => !IsPlaced(m.Id));

    public void SetColumnCount(int count)
    {
        count = Math.Clamp(count, 1, 6);
        while (Layout.Columns.Count < count) Layout.Columns.Add(new());
        // Don't remove columns that have modules — just hide empty ones
        Layout.ColumnCount = count;
        NotifyAndPersist();
    }

    // ── Persistence ──────────────────────────────────────────────────────────

    public async Task LoadAsync()
    {
        try
        {
            var json = await js.InvokeAsync<string?>("localStorage.getItem", StorageKey);
            if (!string.IsNullOrEmpty(json))
            {
                var saved = JsonSerializer.Deserialize<RackLayout>(json);
                if (saved is not null) Layout = saved;
            }
        }
        catch { /* first run or corrupt — use default */ }
        LayoutChanged?.Invoke();
    }

    public async Task ResetAsync()
    {
        Layout = RackLayout.Default();
        await PersistAsync();
        LayoutChanged?.Invoke();
    }

    private void NotifyAndPersist()
    {
        LayoutChanged?.Invoke();
        _ = PersistAsync();
    }

    private async Task PersistAsync()
    {
        try
        {
            var json = JsonSerializer.Serialize(Layout);
            await js.InvokeVoidAsync("localStorage.setItem", StorageKey, json);
        }
        catch { /* swallow — non-critical */ }
    }
}