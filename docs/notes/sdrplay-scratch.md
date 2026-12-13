# SDRplay API scratch notes

Scratch cells from the original SDRplay-hardware prototype (a Polyglot Notebook, now unsupported), converted to Markdown. Radiance has since pivoted to web SDRs (KiwiSDR); this is kept as reference for the `sdrplay_api.dll` P/Invoke bindings and the old SignalR smoke test.

## Cell 1

```csharp
var dumpbin = @"C:\Program Files\Microsoft Visual Studio\18\Community\VC\Tools\MSVC\14.50.35717\bin\Hostx64\x64\dumpbin.exe";
var dll     = @"C:\Program Files\SDRplay\API\x64\sdrplay_api.dll";

var result = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo
{
    FileName               = dumpbin,
    Arguments              = $"/exports \"{dll}\"",
    RedirectStandardOutput = true,
    UseShellExecute        = false,
});

var output = result!.StandardOutput.ReadToEnd();
result.WaitForExit();

// Filter to just the function names — skip the header noise
foreach (var line in output.Split('\n')
    .Where(l => l.Contains("sdrplay_api_")))
    Console.WriteLine(line.Trim());
```

## Cell 2

```csharp
/// <summary>
/// P/Invoke bindings for sdrplay_api.dll v3.15
/// Generated directly from SDRplay API header files.
///
/// Usage pattern:
///   1. SdrPlay.Open()
///   2. SdrPlay.LockDeviceApi()
///   3. SdrPlay.GetDevices(...)
///   4. SdrPlay.SelectDevice(ref device)
///   5. SdrPlay.UnlockDeviceApi()
///   6. SdrPlay.GetDeviceParams(dev, out paramsPtr)
///   7. Write config into params structs
///   8. SdrPlay.Init(dev, ref callbacks, context)
///   9. ... streaming callbacks fire ...
///  10. SdrPlay.Uninit(dev)
///  11. SdrPlay.ReleaseDevice(ref device)
///  12. SdrPlay.Close()
/// </summary>

using System.Runtime.InteropServices;
using System.IO;

// ── DLL loading ──────────────────────────────────────────────────────────────

static class SdrPlayLoader
{
    public static IntPtr Handle { get; private set; }

    public static void Load(string? path = null)
    {
        var dir = path
               ?? Environment.GetEnvironmentVariable("SDRPLAY_API_PATH")
               ?? @"C:\Program Files\SDRplay\API\x64";

        var dll = Path.Combine(dir, "sdrplay_api.dll");
        if (!File.Exists(dll))
            throw new FileNotFoundException($"sdrplay_api.dll not found at: {dll}");

        Handle = NativeLibrary.Load(dll);
        Console.WriteLine($"Loaded: {dll}");
    }
}

// ── Error codes — sdrplay_api_ErrT ───────────────────────────────────────────

enum SdrPlayErr : int
{
    Success               = 0,
    Fail                  = 1,
    InvalidParam          = 2,
    OutOfRange            = 3,
    GainUpdateError       = 4,
    RfUpdateError         = 5,
    FsUpdateError         = 6,
    HwError               = 7,
    AliasingError         = 8,
    AlreadyInitialized    = 9,
    NotInitialized        = 10,
    NotEnabled            = 11,
    HwVerError            = 12,
    OutOfMemError         = 13,
    ServiceNotResponding  = 14,
    StartPending          = 15,
    StopPending           = 16,
    InvalidMode           = 17,
    FailedVerification1   = 18,
    FailedVerification2   = 19,
    FailedVerification3   = 20,
    FailedVerification4   = 21,
    FailedVerification5   = 22,
    FailedVerification6   = 23,
    InvalidServiceVersion = 24,
}

// ── Hardware version IDs ──────────────────────────────────────────────────────

enum SdrPlayHwVer : byte
{
    RSP1    = 1,
    RSP2    = 2,
    RSPduo  = 3,
    RSPdx   = 4,
    RSP1B   = 6,
    RSPdxR2 = 7,
    RSP1A   = 255,
}

// ── Tuner select — sdrplay_api_TunerSelectT ───────────────────────────────────

enum TunerSelect : int
{
    Neither = 0,
    A       = 1,
    B       = 2,
    Both    = 3,
}

// ── Bandwidth — sdrplay_api_Bw_MHzT ──────────────────────────────────────────

enum BwMHz : int
{
    Undefined = 0,
    BW_0_200  = 200,
    BW_0_300  = 300,
    BW_0_600  = 600,
    BW_1_536  = 1536,
    BW_5_000  = 5000,
    BW_6_000  = 6000,
    BW_7_000  = 7000,
    BW_8_000  = 8000,
}

// ── IF mode — sdrplay_api_If_kHzT ────────────────────────────────────────────

enum IfkHz : int
{
    Undefined = -1,
    Zero      = 0,     // Zero-IF (direct conversion) — normal mode
    IF_0_450  = 450,
    IF_1_620  = 1620,
    IF_2_048  = 2048,
}

// ── LO mode — sdrplay_api_LoModeT ────────────────────────────────────────────

enum LoMode : int
{
    Undefined = 0,
    Auto      = 1,   // Let the API decide (recommended)
    MHz_120   = 2,
    MHz_144   = 3,
    MHz_168   = 4,
}

// ── AGC control — sdrplay_api_AgcControlT ────────────────────────────────────

enum AgcControl : int
{
    Disable  = 0,
    AGC_100HZ = 1,
    AGC_50HZ  = 2,   // default — good general purpose
    AGC_5HZ   = 3,
    CTRL_EN   = 4,
}

// ── RSPdx antenna select — sdrplay_api_RspDx_AntennaSelectT ──────────────────

enum RspDxAntenna : int
{
    A = 0,  // default
    B = 1,
    C = 2,  // Hi-Z port on RSPdx
}

// ── RSPdx HDR mode bandwidth ──────────────────────────────────────────────────

enum RspDxHdrBw : int
{
    BW_0_200 = 0,
    BW_0_500 = 1,
    BW_1_200 = 2,
    BW_1_700 = 3,  // default
}

// ── Update reason flags — sdrplay_api_ReasonForUpdateT ───────────────────────
// OR these together to push multiple changes in one Update() call.

[Flags]
enum ReasonForUpdate : uint
{
    None                        = 0x00000000,
    Dev_Fs                      = 0x00000001, // Sample rate changed
    Dev_Ppm                     = 0x00000002, // PPM correction changed
    Dev_SyncUpdate              = 0x00000004,
    Dev_ResetFlags              = 0x00000008,
    Tuner_Gr                    = 0x00008000, // Gain reduction changed
    Tuner_GrLimits              = 0x00010000,
    Tuner_Frf                   = 0x00020000, // RF frequency changed
    Tuner_BwType                = 0x00040000, // Bandwidth changed
    Tuner_IfType                = 0x00080000, // IF mode changed
    Tuner_DcOffset              = 0x00100000,
    Tuner_LoMode                = 0x00200000,
    Ctrl_DCoffsetIQimbalance    = 0x00400000,
    Ctrl_Decimation             = 0x00800000,
    Ctrl_Agc                    = 0x01000000, // AGC settings changed
    Ctrl_AdsbMode               = 0x02000000,
    Ctrl_OverloadMsgAck         = 0x04000000,
}

// ── Extended update reason flags — for RSPdx specific settings ───────────────

[Flags]
enum ReasonForUpdateExt : uint
{
    None                        = 0x00000000,
    RspDx_HdrEnable             = 0x00000001,
    RspDx_BiasTControl          = 0x00000002,
    RspDx_AntennaControl        = 0x00000004, // Antenna changed
    RspDx_RfNotchControl        = 0x00000008,
    RspDx_RfDabNotchControl     = 0x00000010,
    RspDx_HdrBw                 = 0x00000020,
}

// ── Events — sdrplay_api_EventT ───────────────────────────────────────────────

enum SdrPlayEvent : int
{
    GainChange          = 0,  // AGC changed gain — gainParams valid
    PowerOverloadChange = 1,  // ADC overload detected/corrected
    DeviceRemoved       = 2,  // USB disconnect
    RspDuoModeChange    = 3,  // RSPduo only
    DeviceFailure       = 4,
}

// ── Debug level ───────────────────────────────────────────────────────────────

enum DbgLevel : int
{
    Disable = 0,
    Verbose = 1,
    Warning = 2,
    Error   = 3,
    Message = 4,
}

// ── sdrplay_api_DeviceT ───────────────────────────────────────────────────────
// Represents one physical device. Dev is the opaque handle used in all
// subsequent API calls after SelectDevice().

[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
struct SdrPlayDevice
{
    /// <summary>Serial number string, up to 64 chars.</summary>
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)]
    public string SerNo;

    /// <summary>Hardware version — see SdrPlayHwVer enum.</summary>
    public SdrPlayHwVer HwVer;

    /// <summary>Which tuner(s) are available (RSPduo has two).</summary>
    public TunerSelect Tuner;

    /// <summary>RSPduo mode — irrelevant for RSPdx.</summary>
    public int RspDuoMode;

    /// <summary>Whether this entry is valid (populated by GetDevices).</summary>
    public byte Valid;

    /// <summary>RSPduo dual-tuner sample rate — irrelevant for RSPdx.</summary>
    public double RspDuoSampleFreq;

    /// <summary>
    /// Opaque device handle. Pass this to GetDeviceParams, Init, Update, etc.
    /// Only valid after SelectDevice() succeeds.
    /// </summary>
    public IntPtr Dev;
}

// ── Callback delegates ────────────────────────────────────────────────────────

/// <summary>
/// Called for each block of IQ samples.
/// xi = pointer to int16 I samples
/// xq = pointer to int16 Q samples
/// numSamples = number of sample pairs in this block
/// reset = non-zero means the stream was reset (e.g. after a tune)
/// </summary>
[UnmanagedFunctionPointer(CallingConvention.Cdecl)]
delegate void StreamCallback(
    IntPtr xi,          // short* — I samples
    IntPtr xq,          // short* — Q samples  
    IntPtr cbParams,    // sdrplay_api_StreamCbParamsT* — metadata
    uint   numSamples,
    uint   reset,
    IntPtr cbContext);  // your context pointer passed to Init()

/// <summary>
/// Called for device events (gain changes, overloads, disconnects).
/// Check eventId to know which union member of params is valid.
/// </summary>
[UnmanagedFunctionPointer(CallingConvention.Cdecl)]
delegate void EventCallback(
    SdrPlayEvent      eventId,
    TunerSelect       tuner,
    IntPtr            cbParams,   // sdrplay_api_EventParamsT*
    IntPtr            cbContext);

/// <summary>
/// The callback struct passed to Init().
/// StreamACbFn is called for tuner A (the only tuner on RSPdx).
/// StreamBCbFn is only used on RSPduo in dual-tuner mode.
/// </summary>
[StructLayout(LayoutKind.Sequential)]
struct CallbackFns
{
    public StreamCallback StreamACbFn;
    public StreamCallback StreamBCbFn; // set same as A for single-tuner devices
    public EventCallback  EventCbFn;
}

// ── P/Invoke declarations ─────────────────────────────────────────────────────

static class SdrPlay
{
    private const string Lib = "sdrplay_api";

    // ── Lifecycle ────────────────────────────────────────────────────────

    /// <summary>
    /// Connect to the SDRplay API service. Must be the first call.
    /// Returns ServiceNotResponding if the Windows service isn't running.
    /// </summary>
    [DllImport(Lib)] public static extern SdrPlayErr sdrplay_api_Open();

    /// <summary>Disconnect from the API service. Call after ReleaseDevice().</summary>
    [DllImport(Lib)] public static extern SdrPlayErr sdrplay_api_Close();

    /// <summary>
    /// Returns the API version as a float (e.g. 3.15).
    /// Check this matches SDRPLAY_API_VERSION (3.15) at startup.
    /// </summary>
    [DllImport(Lib)] public static extern SdrPlayErr sdrplay_api_ApiVersion(out float apiVer);

    /// <summary>
    /// Lock the device list. Call before GetDevices/SelectDevice.
    /// Prevents other processes from grabbing the device while you enumerate.
    /// </summary>
    [DllImport(Lib)] public static extern SdrPlayErr sdrplay_api_LockDeviceApi();

    /// <summary>Unlock after SelectDevice() is complete.</summary>
    [DllImport(Lib)] public static extern SdrPlayErr sdrplay_api_UnlockDeviceApi();

    /// <summary>
    /// Disable the heartbeat mechanism. Must be called before SelectDevice()
    /// if you want to use the device without keeping the connection alive.
    /// Optional — omit for normal use.
    /// </summary>
    [DllImport(Lib)] public static extern SdrPlayErr sdrplay_api_DisableHeartbeat();

    // ── Device enumeration ───────────────────────────────────────────────

    /// <summary>
    /// Populate devices[] with up to maxDevs connected devices.
    /// numDevs is set to the actual count found.
    /// Call between LockDeviceApi() and UnlockDeviceApi().
    /// </summary>
    [DllImport(Lib)]
    public static extern SdrPlayErr sdrplay_api_GetDevices(
        [Out] SdrPlayDevice[] devices,
        out   uint            numDevs,
        uint                  maxDevs);

    /// <summary>
    /// Select a device for exclusive use by this process.
    /// After this, device.Dev is valid and can be used with GetDeviceParams etc.
    /// </summary>
    [DllImport(Lib)]
    public static extern SdrPlayErr sdrplay_api_SelectDevice(
        ref SdrPlayDevice device);

    /// <summary>
    /// Release a previously selected device.
    /// Call after Uninit() and before Close().
    /// </summary>
    [DllImport(Lib)]
    public static extern SdrPlayErr sdrplay_api_ReleaseDevice(
        ref SdrPlayDevice device);

    // ── Parameters ───────────────────────────────────────────────────────

    /// <summary>
    /// Get a pointer to the device parameter block.
    /// The returned pointer is valid until ReleaseDevice().
    /// Structure layout:
    ///   offset  0: sdrplay_api_DevParamsT*      (sample rate, ppm, RSPdx params)
    ///   offset  8: sdrplay_api_RxChannelParamsT* (tuner A — RF freq, gain, BW, AGC)
    ///   offset 16: sdrplay_api_RxChannelParamsT* (tuner B — RSPduo only)
    /// </summary>
    [DllImport(Lib)]
    public static extern SdrPlayErr sdrplay_api_GetDeviceParams(
        IntPtr     dev,
        out IntPtr deviceParams);

    /// <summary>
    /// Push parameter changes to the hardware.
    /// Call after writing new values into the params structs.
    /// reasonForUpdate flags tell the API what changed.
    /// </summary>
    [DllImport(Lib)]
    public static extern SdrPlayErr sdrplay_api_Update(
        IntPtr           dev,
        TunerSelect      tuner,
        ReasonForUpdate  reasonForUpdate,
        ReasonForUpdateExt reasonForUpdateExt);

    // ── Streaming ────────────────────────────────────────────────────────

    /// <summary>
    /// Start streaming. Registers your callbacks and begins delivering samples.
    /// Configure all parameters (freq, rate, gain) BEFORE calling Init.
    /// cbContext is passed through to your callbacks unchanged — use it to
    /// pass a reference to your state object.
    /// </summary>
    [DllImport(Lib)]
    public static extern SdrPlayErr sdrplay_api_Init(
        IntPtr        dev,
        ref CallbackFns callbackFns,
        IntPtr        cbContext);

    /// <summary>
    /// Stop streaming. After this you can reconfigure and call Init() again.
    /// </summary>
    [DllImport(Lib)]
    public static extern SdrPlayErr sdrplay_api_Uninit(IntPtr dev);

    // ── Diagnostics ──────────────────────────────────────────────────────

    /// <summary>
    /// Get a human-readable string for an error code.
    /// Returns a pointer to a static string — don't free it.
    /// </summary>
    [DllImport(Lib)]
    public static extern IntPtr sdrplay_api_GetErrorString(SdrPlayErr err);

    /// <summary>
    /// Get detailed error info for the last error on this device.
    /// Includes file, function, line, and message from inside the API.
    /// </summary>
    [DllImport(Lib)]
    public static extern IntPtr sdrplay_api_GetLastError(ref SdrPlayDevice device);

    /// <summary>
    /// Enable debug output from the API service.
    /// Useful for diagnosing init failures.
    /// </summary>
    [DllImport(Lib)]
    public static extern SdrPlayErr sdrplay_api_DebugEnable(
        IntPtr   dev,
        DbgLevel dbgLvl);

    // ── Helpers ───────────────────────────────────────────────────────────

    /// <summary>Convert an error code to a readable string via the API.</summary>
    public static string ErrStr(SdrPlayErr err) =>
        Marshal.PtrToStringAnsi(sdrplay_api_GetErrorString(err)) ?? err.ToString();

    /// <summary>Throw if err != Success.</summary>
    public static void Check(SdrPlayErr err, string op)
    {
        if (err != SdrPlayErr.Success)
            throw new Exception($"SdrPlay.{op} failed: {ErrStr(err)}");
    }
}

// ── Parameter layout helpers ──────────────────────────────────────────────────
// Rather than mapping every nested struct (fragile across minor API versions),
// we read/write specific fields by their byte offset.
// Offsets derived from the header struct layouts, 64-bit, default packing.

static class SdrPlayParamOffsets
{
    // ── sdrplay_api_DevParamsT offsets (pointed to by deviceParams[0]) ──
    // struct layout: fsHz(8) + syncUpdate(1) + reCal(1) + pad(6)
    //              + ppm(8) + syncUpdate struct(8) + resetFlags(3) + pad
    //              + mode(4) + samplesPerPkt(4)
    //              + rsp1aParams + rsp2Params + rspDuoParams + rspDxParams

    public const int DevParams_FsHz         = 8;   // double — sample rate Hz

    // sdrplay_api_RspDxParamsT is last in DevParamsT
    // Layout: hdrEnable(1) + biasTEnable(1) + pad(2) + antennaSel(4)
    //       + rfNotchEnable(1) + rfDabNotchEnable(1)
    // Offset within DevParamsT — empirically determined for 3.15:
    public const int DevParams_RspDxAntenna = 56;  // int (RspDx_AntennaSelectT)
    public const int DevParams_RspDxBiasT   = 53;  // byte
    public const int DevParams_RspDxRfNotch = 57;  // byte
    public const int DevParams_RspDxHdrEn   = 52;  // byte

    // ── sdrplay_api_RxChannelParamsT offsets (pointed to by deviceParams[8]) ──
    // First member is sdrplay_api_TunerParamsT:
    //   bwType(4) + ifType(4) + loMode(4) + pad(4)
    //   gain: gRdB(4) + LNAstate(1) + syncUpdate(1) + pad(2) + minGr(4)
    //         gainVals: curr(4) + max(4) + min(4)
    //   rfFreq: rfHz(8) + syncUpdate(1) + pad(7)
    //   dcOffsetTuner: dcCal(1) + speedUp(1) + pad(2) + trackTime(4) + refreshRateTime(4)

    public const int RxChan_BwType          = 0;   // int (BwMHz)
    public const int RxChan_IfType          = 4;   // int (IfkHz)
    public const int RxChan_LoMode          = 8;   // int (LoMode)
    public const int RxChan_GainRdB         = 16;  // int — IF gain reduction (20-59 dB)
    public const int RxChan_LnaState        = 20;  // byte — LNA state (0=max gain)
    public const int RxChan_RfHz            = 40;  // double — RF frequency Hz

    // sdrplay_api_ControlParamsT follows TunerParamsT (~56 bytes in)
    // dcOffset(2) + decimation(3) + pad + agc struct + adsbMode
    public const int RxChan_AgcEnable       = 64;  // int (AgcControl)
    public const int RxChan_AgcSetPoint     = 68;  // int — setpoint dBfs (default -60)

    // Helper methods

    public static double ReadDouble(IntPtr ptr, int offset) =>
        BitConverter.Int64BitsToDouble(Marshal.ReadInt64(ptr, offset));

    public static void WriteDouble(IntPtr ptr, int offset, double value) =>
        Marshal.WriteInt64(ptr, offset, BitConverter.DoubleToInt64Bits(value));

    public static int  ReadInt(IntPtr ptr, int offset) =>
        Marshal.ReadInt32(ptr, offset);

    public static void WriteInt(IntPtr ptr, int offset, int value) =>
        Marshal.WriteInt32(ptr, offset, value);

    public static byte ReadByte(IntPtr ptr, int offset) =>
        Marshal.ReadByte(ptr, offset);

    public static void WriteByte(IntPtr ptr, int offset, byte value) =>
        Marshal.WriteByte(ptr, offset, value);
}
```

## Cell 3

```csharp
SdrPlayLoader.Load()
```

## Cell 4

```csharp
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;

// ── Execution context ─────────────────────────────────────────────────────────

Console.WriteLine("=== EXECUTION CONTEXT ===");
Console.WriteLine($"OS:              {RuntimeInformation.OSDescription}");
Console.WriteLine($"OS Architecture: {RuntimeInformation.OSArchitecture}");
Console.WriteLine($"Process Arch:    {RuntimeInformation.ProcessArchitecture}");
Console.WriteLine($"Runtime:         {RuntimeInformation.FrameworkDescription}");
Console.WriteLine($"Ptr size:        {IntPtr.Size} ({IntPtr.Size * 8}-bit)");
Console.WriteLine($"Process id:      {Environment.ProcessId}");
Console.WriteLine($"Process name:    {Process.GetCurrentProcess().ProcessName}");
Console.WriteLine($"Process path:    {Process.GetCurrentProcess().MainModule?.FileName}");
Console.WriteLine($"Working dir:     {Environment.CurrentDirectory}");
Console.WriteLine($"Is 64-bit OS:    {Environment.Is64BitOperatingSystem}");
Console.WriteLine($"Is 64-bit proc:  {Environment.Is64BitProcess}");
Console.WriteLine();

// ── Identity / principal ──────────────────────────────────────────────────────

Console.WriteLine("=== IDENTITY ===");
var identity = WindowsIdentity.GetCurrent();
var principal = new WindowsPrincipal(identity);
Console.WriteLine($"User:            {identity.Name}");
Console.WriteLine($"Auth type:       {identity.AuthenticationType}");
Console.WriteLine($"Is system:       {identity.IsSystem}");
Console.WriteLine($"Is admin:        {principal.IsInRole(WindowsBuiltInRole.Administrator)}");
Console.WriteLine($"Token type:      {identity.ImpersonationLevel}");
Console.WriteLine($"Session id:      {Process.GetCurrentProcess().SessionId}");
Console.WriteLine();

// ── Environment ───────────────────────────────────────────────────────────────

Console.WriteLine("=== ENVIRONMENT ===");
Console.WriteLine($"SDRPLAY_API_PATH: {Environment.GetEnvironmentVariable("SDRPLAY_API_PATH") ?? "(not set)"}");
Console.WriteLine($"PATH entries containing 'sdrplay' (case-insensitive):");
foreach (var p in (Environment.GetEnvironmentVariable("PATH") ?? "")
    .Split(';')
    .Where(p => p.Contains("sdrplay", StringComparison.OrdinalIgnoreCase)))
    Console.WriteLine($"  {p}");
Console.WriteLine();

// ── SDRplay service ───────────────────────────────────────────────────────────

Console.WriteLine("=== SDRPLAY SERVICE ===");
var svc = Process.GetProcesses()
    .Where(p => p.ProcessName.Contains("sdrplay", StringComparison.OrdinalIgnoreCase))
    .ToArray();
if (svc.Length == 0)
{
    Console.WriteLine("No sdrplay processes found!");
}
else
{
    foreach (var p in svc)
    {
        Console.WriteLine($"  pid={p.Id} name={p.ProcessName} session={p.SessionId}");
        try { Console.WriteLine($"  path={p.MainModule?.FileName}"); }
        catch { Console.WriteLine("  path=(access denied)"); }
    }
}
Console.WriteLine();

// ── Named pipes ───────────────────────────────────────────────────────────────

Console.WriteLine("=== NAMED PIPES ===");
try
{
    var pipes = Directory.GetFiles(@"\\.\pipe\")
        .Where(p => p.Contains("sdrplay", StringComparison.OrdinalIgnoreCase))
        .ToArray();
    if (pipes.Length == 0)
        Console.WriteLine("No sdrplay pipes found.");
    else
        foreach (var p in pipes)
            Console.WriteLine($"  {p}");
}
catch (Exception ex)
{
    Console.WriteLine($"Could not enumerate pipes: {ex.Message}");
}
Console.WriteLine();

// ── DLL ───────────────────────────────────────────────────────────────────────

Console.WriteLine("=== DLL ===");
var dllPath = @"C:\Program Files\SDRplay\API\x64\sdrplay_api.dll";
Console.WriteLine($"Exists:    {File.Exists(dllPath)}");
if (File.Exists(dllPath))
{
    var info = FileVersionInfo.GetVersionInfo(dllPath);
    Console.WriteLine($"Version:   {info.FileVersion}");
    Console.WriteLine($"Product:   {info.ProductVersion}");
    Console.WriteLine($"Company:   {info.CompanyName}");
}
Console.WriteLine();

// ── Load and call ─────────────────────────────────────────────────────────────

Console.WriteLine("=== API CALLS ===");

var handle = NativeLibrary.Load(dllPath);
Console.WriteLine($"NativeLibrary.Load handle: {handle}");

// Resolve function pointers directly — bypasses DllImport entirely
var pOpen       = NativeLibrary.GetExport(handle, "sdrplay_api_Open");
var pApiVersion = NativeLibrary.GetExport(handle, "sdrplay_api_ApiVersion");
var pLock       = NativeLibrary.GetExport(handle, "sdrplay_api_LockDeviceApi");
var pGetDevices = NativeLibrary.GetExport(handle, "sdrplay_api_GetDevices");
var pUnlock     = NativeLibrary.GetExport(handle, "sdrplay_api_UnlockDeviceApi");
var pClose      = NativeLibrary.GetExport(handle, "sdrplay_api_Close");

Console.WriteLine($"sdrplay_api_Open           @ 0x{pOpen:X}");
Console.WriteLine($"sdrplay_api_ApiVersion     @ 0x{pApiVersion:X}");
Console.WriteLine($"sdrplay_api_LockDeviceApi  @ 0x{pLock:X}");
Console.WriteLine($"sdrplay_api_GetDevices     @ 0x{pGetDevices:X}");
Console.WriteLine($"sdrplay_api_UnlockDeviceApi@ 0x{pUnlock:X}");
Console.WriteLine($"sdrplay_api_Close          @ 0x{pClose:X}");
Console.WriteLine();

// Now call via DllImport as before
Step("Open",        () => SdrPlay.sdrplay_api_Open());
Step("ApiVersion",  () =>
{
    var err = SdrPlay.sdrplay_api_ApiVersion(out float v);
    Console.WriteLine($"  version = {v}");
    return err;
});
Step("Lock",        () => SdrPlay.sdrplay_api_LockDeviceApi());
Step("GetDevices",  () =>
{
    var err = SdrPlay.sdrplay_api_GetDevices(new SdrPlayDevice[8], out uint count, 8);
    Console.WriteLine($"  count = {count}");
    return err;
});
Step("Unlock",      () => SdrPlay.sdrplay_api_UnlockDeviceApi());
Step("Close",       () => SdrPlay.sdrplay_api_Close());

Console.WriteLine("\n=== DONE ===");

static void Step(string name, Func<SdrPlayErr> fn)
{
    Console.Write($"{name}... ");
    Console.Out.Flush();
    var err = fn();
    Console.WriteLine(err == SdrPlayErr.Success ? "OK" : $"FAILED: {err}");
}
```

## Cell 5

```csharp
SdrPlay.Check(SdrPlay.sdrplay_api_Open(), "Open");
SdrPlay.Check(SdrPlay.sdrplay_api_LockDeviceApi(), "LockDeviceApi");
```

## Cell 6

```csharp
Console.WriteLine("=== ALL PIPES ===");
foreach (var p in Directory.GetFiles(@"\\.\pipe\").OrderBy(x => x))
    Console.WriteLine(p);
```

## Cell 7

```csharp
SdrPlay.Check(SdrPlay.sdrplay_api_UnlockDeviceApi(), "UnlockDeviceApi");
```

## Cell 8

```csharp
SdrPlay.Check(SdrPlay.sdrplay_api_Close(), "Close");
```

## Cell 9

```csharp
SdrPlay.Check(SdrPlay.sdrplay_api_LockDeviceApi(), "LockDeviceApi");

var devices = new SdrPlayDevice[16];
SdrPlay.Check(
    SdrPlay.sdrplay_api_GetDevices(devices, out uint count, 16),
    "GetDevices");

Console.WriteLine($"Found {count} device(s):\n");
for (int i = 0; i < count; i++)
{
    var d = devices[i];
    Console.WriteLine($"  [{i}] {d.HwVer}");
    Console.WriteLine($"      Serial : {d.SerNo}");
    Console.WriteLine($"      Tuner  : {d.Tuner}");
    Console.WriteLine($"      Valid  : {d.Valid}");
}

SdrPlay.Check(SdrPlay.sdrplay_api_UnlockDeviceApi(), "UnlockDeviceApi");
```

## Cell 10

```csharp
bool _deviceSelected = false;
SdrPlayDevice device = default;
```

## Cell 11

```csharp
if (!_deviceSelected)
{
    device = devices[0];
    SdrPlay.Check(SdrPlay.sdrplay_api_SelectDevice(ref device), "SelectDevice");
    _deviceSelected = true;
    Console.WriteLine($"Selected : {device.HwVer} ({device.SerNo})");
    Console.WriteLine($"Handle   : 0x{device.Dev:X}");
}
else
{
    Console.WriteLine($"Already selected: {device.HwVer} ({device.SerNo})");
    Console.WriteLine($"Handle   : 0x{device.Dev:X}");
}
```

## Cell 12

```csharp
SdrPlay.Check(
    SdrPlay.sdrplay_api_GetDeviceParams(device.Dev, out IntPtr devParamsPtr),
    "GetDeviceParams");

// devParamsPtr points to sdrplay_api_DeviceParamsT:
//   [0]  ptr → sdrplay_api_DevParamsT    (sample rate, device settings)
//   [8]  ptr → sdrplay_api_RxChannelParamsT  (tuner A)
//   [16] ptr → sdrplay_api_RxChannelParamsT  (tuner B, RSPduo only)

var devParams  = Marshal.ReadIntPtr(devParamsPtr, 0);
var rxChannelA = Marshal.ReadIntPtr(devParamsPtr, 8);

Console.WriteLine($"devParams  : 0x{devParams:X}");
Console.WriteLine($"rxChannelA : 0x{rxChannelA:X}");

// Read current defaults from the param structs
double currentFs  = SdrPlayParamOffsets.ReadDouble(devParams,  SdrPlayParamOffsets.DevParams_FsHz);
double currentRf  = SdrPlayParamOffsets.ReadDouble(rxChannelA, SdrPlayParamOffsets.RxChan_RfHz);
int    currentBw  = SdrPlayParamOffsets.ReadInt   (rxChannelA, SdrPlayParamOffsets.RxChan_BwType);
int    currentGr  = SdrPlayParamOffsets.ReadInt   (rxChannelA, SdrPlayParamOffsets.RxChan_GainRdB);
int    currentLna = SdrPlayParamOffsets.ReadByte  (rxChannelA, SdrPlayParamOffsets.RxChan_LnaState);
int    currentAgc = SdrPlayParamOffsets.ReadInt   (rxChannelA, SdrPlayParamOffsets.RxChan_AgcEnable);

Console.WriteLine($"\nDefault parameter values:");
Console.WriteLine($"  Sample rate : {currentFs / 1e6:F3} MSPS");
Console.WriteLine($"  RF freq     : {currentRf / 1e6:F3} MHz");
Console.WriteLine($"  Bandwidth   : {(BwMHz)currentBw}");
Console.WriteLine($"  IF gain red : {currentGr} dB");
Console.WriteLine($"  LNA state   : {currentLna}");
Console.WriteLine($"  AGC         : {(AgcControl)currentAgc}");
```

## Cell 13

```csharp
// Sample rate — 2 MSPS (safe starting point, API default is 2MHz anyway)
SdrPlayParamOffsets.WriteDouble(devParams, SdrPlayParamOffsets.DevParams_FsHz, 2_000_000.0);

// RF frequency — 120.5 MHz (ATC common)
SdrPlayParamOffsets.WriteDouble(rxChannelA, SdrPlayParamOffsets.RxChan_RfHz, 121_500_000.0);

// Bandwidth — 1.536 MHz (good for 2 MSPS)
SdrPlayParamOffsets.WriteInt(rxChannelA, SdrPlayParamOffsets.RxChan_BwType, (int)BwMHz.BW_1_536);

// IF type — Zero IF (direct conversion, normal mode)
SdrPlayParamOffsets.WriteInt(rxChannelA, SdrPlayParamOffsets.RxChan_IfType, (int)IfkHz.Zero);

// AGC — 50Hz response (good default)
SdrPlayParamOffsets.WriteInt(rxChannelA, SdrPlayParamOffsets.RxChan_AgcEnable, (int)AgcControl.AGC_50HZ);
SdrPlayParamOffsets.WriteInt(rxChannelA, SdrPlayParamOffsets.RxChan_AgcSetPoint, -30); // -30 dBfs

// LNA state — 3 (mid gain, safe starting point)
SdrPlayParamOffsets.WriteByte(rxChannelA, SdrPlayParamOffsets.RxChan_LnaState, 3);

// Verify writes
Console.WriteLine("Written values:");
Console.WriteLine($"  Fs  : {SdrPlayParamOffsets.ReadDouble(devParams, SdrPlayParamOffsets.DevParams_FsHz) / 1e6:F3} MSPS");
Console.WriteLine($"  RF  : {SdrPlayParamOffsets.ReadDouble(rxChannelA, SdrPlayParamOffsets.RxChan_RfHz) / 1e6:F3} MHz");
Console.WriteLine($"  BW  : {(BwMHz)SdrPlayParamOffsets.ReadInt(rxChannelA, SdrPlayParamOffsets.RxChan_BwType)}");
Console.WriteLine($"  AGC : {(AgcControl)SdrPlayParamOffsets.ReadInt(rxChannelA, SdrPlayParamOffsets.RxChan_AgcEnable)}");
```

## Cell 14

```csharp
SdrPlay.sdrplay_api_DebugEnable(device.Dev, DbgLevel.Verbose);

// ── Configuration ────────────────────────────────────────────────────
double sampleRate  = 2_000_000;
double captureSeconds = 5.0;
int    targetSamples  = (int)(sampleRate * captureSeconds);

// ── Pre-allocate capture buffers ──────────────────────────────────────
var iSamples = new short[targetSamples];
var qSamples = new short[targetSamples];
int writePos  = 0;
int totalBlocks = 0;
var done = new TaskCompletionSource();

// ── Callback ──────────────────────────────────────────────────────────
StreamCallback streamCb = (xi, xq, cbParams, numSamples, reset, ctx) =>
{
    if (done.Task.IsCompleted) return; // ignore extra blocks after done

    int n    = (int)numSamples;
    int copy = Math.Min(n, targetSamples - writePos); // don't overrun

    unsafe
    {
        short* pi = (short*)xi.ToPointer();
        short* pq = (short*)xq.ToPointer();
        for (int i = 0; i < copy; i++)
        {
            iSamples[writePos + i] = pi[i];
            qSamples[writePos + i] = pq[i];
        }
    }

    writePos    += copy;
    totalBlocks += 1;

    if (writePos >= targetSamples)
        done.TrySetResult(); // signal we're full
};

EventCallback eventCb = (eventId, tuner, cbParams, ctx) =>
    Console.WriteLine($"[Event] {eventId}");

GC.KeepAlive(streamCb);
GC.KeepAlive(eventCb);

var callbacks = new CallbackFns
{
    StreamACbFn = streamCb,
    StreamBCbFn = streamCb,
    EventCbFn   = eventCb,
};

// ── Start + wait ──────────────────────────────────────────────────────
Console.WriteLine($"Capturing {captureSeconds}s at {sampleRate/1e6:F1} MSPS...");
SdrPlay.Check(SdrPlay.sdrplay_api_Init(device.Dev, ref callbacks, IntPtr.Zero), "Init");

await done.Task.WaitAsync(TimeSpan.FromSeconds(captureSeconds + 2));

SdrPlay.Check(SdrPlay.sdrplay_api_Uninit(device.Dev), "Uninit");

// ── Report ────────────────────────────────────────────────────────────
Console.WriteLine($"\n── Capture complete ──────────────────────────");
Console.WriteLine($"  Blocks received : {totalBlocks:N0}");
Console.WriteLine($"  Samples captured: {writePos:N0}");
Console.WriteLine($"  Avg block size  : {writePos / (double)totalBlocks:F0} samples");
Console.WriteLine($"  Actual duration : {writePos / sampleRate:F2}s");

// Quick signal level check — RMS of I channel
double sumSq = 0;
for (int i = 0; i < writePos; i++)
    sumSq += (double)iSamples[i] * iSamples[i];
double rms    = Math.Sqrt(sumSq / writePos);
double rmsDbfs = 20 * Math.Log10(rms / 32768.0);
Console.WriteLine($"  RMS level       : {rms:F1} counts ({rmsDbfs:F1} dBFS)");
```

## Cell 15

```csharp
var errPtr = SdrPlay.sdrplay_api_GetLastError(ref device);
if (errPtr != IntPtr.Zero)
{
    // sdrplay_api_ErrorInfoT layout:
    // char file[256] + char function[256] + int line + char message[1024]
    string file     = Marshal.PtrToStringAnsi(errPtr)             ?? "";
    string function = Marshal.PtrToStringAnsi(errPtr + 256)       ?? "";
    int    line     = Marshal.ReadInt32(errPtr + 512);
    string message  = Marshal.PtrToStringAnsi(errPtr + 516)       ?? "";
    Console.WriteLine($"File     : {file}");
    Console.WriteLine($"Function : {function}");
    Console.WriteLine($"Line     : {line}");
    Console.WriteLine($"Message  : {message}");
}
```

## Cell 16

```csharp
#r "nuget: Microsoft.AspNetCore.SignalR.Client, 8.0.0"
```

## Cell 17

```csharp
using Microsoft.AspNetCore.SignalR.Client;
using System.Net.Http;

var hub = new HubConnectionBuilder()
    .WithUrl("http://localhost:5120/hubs/radio")
    .Build();

int waterfallFrames = 0;
float lastPeak      = -140f;

hub.On<object>("WaterfallLine", msg =>
{
    waterfallFrames++;
    if (waterfallFrames % 20 == 0)
        Console.WriteLine($"Frames: {waterfallFrames}");
});

hub.On<object>("Metrics", msg =>
    Console.WriteLine($"Metrics: {msg}"));

hub.On<object>("DeviceState", msg =>
    Console.WriteLine($"State: {msg}"));

await hub.StartAsync();
Console.WriteLine($"Connected: {hub.State}");

// Trigger connect via the REST endpoint
using (var http = new HttpClient())
{
    var resp = await http.PostAsync("http://localhost:5120/api/connect", null);
    Console.WriteLine($"Connect: {resp.StatusCode}");

    // Watch for 5 seconds
    await Task.Delay(5000);
    Console.WriteLine($"Total waterfall frames in 5s: {waterfallFrames}");
    Console.WriteLine($"Expected ~100 at 20fps");

    await hub.StopAsync();
}
```
