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

namespace Radiance.Server.Native;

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
    Success = 0,
    Fail = 1,
    InvalidParam = 2,
    OutOfRange = 3,
    GainUpdateError = 4,
    RfUpdateError = 5,
    FsUpdateError = 6,
    HwError = 7,
    AliasingError = 8,
    AlreadyInitialized = 9,
    NotInitialized = 10,
    NotEnabled = 11,
    HwVerError = 12,
    OutOfMemError = 13,
    ServiceNotResponding = 14,
    StartPending = 15,
    StopPending = 16,
    InvalidMode = 17,
    FailedVerification1 = 18,
    FailedVerification2 = 19,
    FailedVerification3 = 20,
    FailedVerification4 = 21,
    FailedVerification5 = 22,
    FailedVerification6 = 23,
    InvalidServiceVersion = 24,
}

// ── Hardware version IDs ──────────────────────────────────────────────────────

enum SdrPlayHwVer : byte
{
    RSP1 = 1,
    RSP2 = 2,
    RSPduo = 3,
    RSPdx = 4,
    RSP1B = 6,
    RSPdxR2 = 7,
    RSP1A = 255,
}

// ── Tuner select — sdrplay_api_TunerSelectT ───────────────────────────────────

enum TunerSelect : int
{
    Neither = 0,
    A = 1,
    B = 2,
    Both = 3,
}

// ── Bandwidth — sdrplay_api_Bw_MHzT ──────────────────────────────────────────

enum BwMHz : int
{
    Undefined = 0,
    BW_0_200 = 200,
    BW_0_300 = 300,
    BW_0_600 = 600,
    BW_1_536 = 1536,
    BW_5_000 = 5000,
    BW_6_000 = 6000,
    BW_7_000 = 7000,
    BW_8_000 = 8000,
}

// ── IF mode — sdrplay_api_If_kHzT ────────────────────────────────────────────

enum IfkHz : int
{
    Undefined = -1,
    Zero = 0,     // Zero-IF (direct conversion) — normal mode
    IF_0_450 = 450,
    IF_1_620 = 1620,
    IF_2_048 = 2048,
}

// ── LO mode — sdrplay_api_LoModeT ────────────────────────────────────────────

enum LoMode : int
{
    Undefined = 0,
    Auto = 1,   // Let the API decide (recommended)
    MHz_120 = 2,
    MHz_144 = 3,
    MHz_168 = 4,
}

// ── AGC control — sdrplay_api_AgcControlT ────────────────────────────────────

enum AgcControl : int
{
    Disable = 0,
    AGC_100HZ = 1,
    AGC_50HZ = 2,   // default — good general purpose
    AGC_5HZ = 3,
    CTRL_EN = 4,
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
    None = 0x00000000,
    Dev_Fs = 0x00000001, // Sample rate changed
    Dev_Ppm = 0x00000002, // PPM correction changed
    Dev_SyncUpdate = 0x00000004,
    Dev_ResetFlags = 0x00000008,
    Tuner_Gr = 0x00008000, // Gain reduction changed
    Tuner_GrLimits = 0x00010000,
    Tuner_Frf = 0x00020000, // RF frequency changed
    Tuner_BwType = 0x00040000, // Bandwidth changed
    Tuner_IfType = 0x00080000, // IF mode changed
    Tuner_DcOffset = 0x00100000,
    Tuner_LoMode = 0x00200000,
    Ctrl_DCoffsetIQimbalance = 0x00400000,
    Ctrl_Decimation = 0x00800000,
    Ctrl_Agc = 0x01000000, // AGC settings changed
    Ctrl_AdsbMode = 0x02000000,
    Ctrl_OverloadMsgAck = 0x04000000,
    Rsp1a_BiasT = 0x00000010,
    Rsp1a_RfNotch = 0x00000020,
    Rsp1a_RfDabNotch = 0x00000040,
    Rsp2_BiasT = 0x00000080,
    Rsp2_AmPort = 0x00000100,
    Rsp2_Antenna = 0x00000200,
    Rsp2_RfNotch = 0x00000400,
    RspDuo_BiasT = 0x08000000,
    RspDuo_AmPort = 0x10000000,
    RspDuo_Tuner1AmNotch = 0x20000000,
    RspDuo_RfNotch = 0x40000000,
    RspDuo_RfDabNotch = 0x80000000,
}

// ── Extended update reason flags — for RSPdx specific settings ───────────────

[Flags]
enum ReasonForUpdateExt : uint
{
    None = 0x00000000,
    RspDx_HdrEnable = 0x00000001,
    RspDx_BiasTControl = 0x00000002,
    RspDx_AntennaControl = 0x00000004, // Antenna changed
    RspDx_RfNotchControl = 0x00000008,
    RspDx_RfDabNotchControl = 0x00000010,
    RspDx_HdrBw = 0x00000020,
}

// ── Events — sdrplay_api_EventT ───────────────────────────────────────────────

enum SdrPlayEvent : int
{
    GainChange = 0,  // AGC changed gain — gainParams valid
    PowerOverloadChange = 1,  // ADC overload detected/corrected
    DeviceRemoved = 2,  // USB disconnect
    RspDuoModeChange = 3,  // RSPduo only
    DeviceFailure = 4,
}

// ── Debug level ───────────────────────────────────────────────────────────────

enum DbgLevel : int
{
    Disable = 0,
    Verbose = 1,
    Warning = 2,
    Error = 3,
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
    uint numSamples,
    uint reset,
    IntPtr cbContext);  // your context pointer passed to Init()

/// <summary>
/// Called for device events (gain changes, overloads, disconnects).
/// Check eventId to know which union member of params is valid.
/// </summary>
[UnmanagedFunctionPointer(CallingConvention.Cdecl)]
delegate void EventCallback(
    SdrPlayEvent eventId,
    TunerSelect tuner,
    IntPtr cbParams,   // sdrplay_api_EventParamsT*
    IntPtr cbContext);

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
    public EventCallback EventCbFn;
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
        out uint numDevs,
        uint maxDevs);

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
        IntPtr dev,
        out IntPtr deviceParams);

    /// <summary>
    /// Push parameter changes to the hardware.
    /// Call after writing new values into the params structs.
    /// reasonForUpdate flags tell the API what changed.
    /// </summary>
    [DllImport(Lib)]
    public static extern SdrPlayErr sdrplay_api_Update(
        IntPtr dev,
        TunerSelect tuner,
        ReasonForUpdate reasonForUpdate,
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
        IntPtr dev,
        ref CallbackFns callbackFns,
        IntPtr cbContext);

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
        IntPtr dev,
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
//
// THESE OFFSETS WERE MEASURED, NOT COUNTED: tools/sdrplay-offsets/probe.cpp compiles against the SDRplay API 3.15 headers
// (MSVC x64) and prints offsetof() for each field. Re-run it when the API is upgraded. An earlier hand-counted table was wrong
// for gain, LNA state, AGC and the RSPdx notch (it wrote into other fields), which is why this is generated.
//
//   sdrplay_api_DeviceParamsT: devParams* at 0, rxChannelA* at 8, rxChannelB* at 16.

static class SdrPlayParamOffsets
{
    // ── sdrplay_api_DevParamsT (pointed to by deviceParams[0]) ──
    public const int DevParams_Ppm = 0;                  // double
    public const int DevParams_FsHz = 8;                 // double: sample rate
    public const int DevParams_Rsp1aRfNotch = 44;        // byte: broadcast FM notch
    public const int DevParams_Rsp1aDabNotch = 45;       // byte
    public const int DevParams_Rsp2ExtRefOut = 46;       // byte
    public const int DevParams_RspDuoExtRefOut = 48;     // int
    public const int DevParams_RspDxHdrEn = 52;          // byte
    public const int DevParams_RspDxBiasT = 53;          // byte
    public const int DevParams_RspDxAntenna = 56;        // int (RspDxAntenna)
    public const int DevParams_RspDxRfNotch = 60;        // byte
    public const int DevParams_RspDxDabNotch = 61;       // byte

    // ── sdrplay_api_RxChannelParamsT (pointed to by deviceParams[8]) ──
    public const int RxChan_BwType = 0;                  // int (BwMHz)
    public const int RxChan_IfType = 4;                  // int (IfkHz)
    public const int RxChan_LoMode = 8;                  // int (LoMode)
    public const int RxChan_GainRdB = 12;                // int: IF gain reduction (20 to 59 dB)
    public const int RxChan_LnaState = 16;               // byte: LNA state (0 = most gain)
    public const int RxChan_MinGr = 20;                  // int: 0 (extended) or 20 (normal)
    public const int RxChan_RfHz = 40;                   // double: RF frequency
    public const int RxChan_DecimationEnable = 74;       // byte
    public const int RxChan_DecimationFactor = 75;       // byte
    public const int RxChan_AgcEnable = 80;              // int (AgcControl)
    public const int RxChan_AgcSetPoint = 84;            // int: dBfs
    public const int RxChan_Rsp1aBiasT = 104;            // byte
    public const int RxChan_Rsp2BiasT = 108;             // byte
    public const int RxChan_Rsp2AmPort = 112;            // int (1 = AM port 1 / Hi-Z, 0 = port 2)
    public const int RxChan_Rsp2Antenna = 116;           // int (5 = A, 6 = B)
    public const int RxChan_Rsp2RfNotch = 120;           // byte
    public const int RxChan_RspDuoBiasT = 124;           // byte
    public const int RxChan_RspDuoAmPort = 128;          // int (1 = AM port 1 / Hi-Z, 0 = port 2)
    public const int RxChan_RspDuoAmNotch = 132;         // byte
    public const int RxChan_RspDuoRfNotch = 133;         // byte
    public const int RxChan_RspDuoDabNotch = 134;        // byte
    public const int RxChan_RspDxHdrBw = 140;            // int

    // Helper methods

    public static double ReadDouble(IntPtr ptr, int offset) =>
        BitConverter.Int64BitsToDouble(Marshal.ReadInt64(ptr, offset));

    public static void WriteDouble(IntPtr ptr, int offset, double value) =>
        Marshal.WriteInt64(ptr, offset, BitConverter.DoubleToInt64Bits(value));

    public static int ReadInt(IntPtr ptr, int offset) =>
        Marshal.ReadInt32(ptr, offset);

    public static void WriteInt(IntPtr ptr, int offset, int value) =>
        Marshal.WriteInt32(ptr, offset, value);

    public static byte ReadByte(IntPtr ptr, int offset) =>
        Marshal.ReadByte(ptr, offset);

    public static void WriteByte(IntPtr ptr, int offset, byte value) =>
        Marshal.WriteByte(ptr, offset, value);
}