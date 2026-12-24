# Local radio support: what exists, what to change

Status: review, December 2026, **updated after the source rework** (see "What was done" below). Written after reading the SDRplay API 3.15 headers installed on the development PC and the
server's radio code. **No radio was plugged in** (no RSP or RTL device showed on USB), so nothing here was tried on hardware.

## What is on the development PC

| Thing | State |
|---|---|
| SDRplay API 3.15 | Installed, service running. Drivers for RSP1, RSP1A, RSP1B, RSP2, RSPduo, RSPdx, RSPdx-R2. Headers in `C:\Program Files\SDRplay\API\inc`, spec PDF in `docs`. |
| SDRplay SDRconnect | Installed (SDRplay's own app; useful as a reference for what each model can do). |
| RTL-SDR tools / driver | None: no `rtl_test`, `rtl_tcp`, Zadig/WinUSB driver. The RTL-SDR Blog V4 was not plugged in. |
| SoapySDR, SoapySDRPlay, SoapySDRPlay3 | Source checked out under `C:\git`, never built. |

## What was done (source rework)

Built and tested with the simulated radio and unit tests. **Not tried on a real SDRplay**: none was plugged in.

| Item | Where |
|---|---|
| `IRadioBackend` / `IRadioSource`: a radio describes itself (`RadioCapabilities`: range, sample rates, gain stages, AGC, options) and pushes float I/Q | `src/Radiance.Server/Radios/IRadioSource.cs`, `src/Radiance.Shared/RadioCapabilities.cs` |
| `RadioService` is now the manager: lists radios from every backend, opens one, remembers each radio's settings, feeds the pipeline | `src/Radiance.Server/Services/RadioService.cs` |
| `SdrPlayBackend` / `SdrPlaySource`: per-model gain stages (LNA state count by model plus IF gain reduction) and options (antenna, bias-T, FM/DAB/AM notches) | `src/Radiance.Server/Radios/SdrPlayRadio.cs` |
| Simulated radio (noise, carriers every 100 kHz, an AM tone at 100.1 MHz), on with `Radio:Simulated=true` | `src/Radiance.Server/Radios/SimulatedRadio.cs` |
| Struct offsets are **measured** by compiling a probe against the API headers; the old hand-counted table wrote AGC, gain, and the RSPdx notch into the wrong fields | `eng/sdrplay-offsets/` |
| Hub: `SetGainStage`, `SetAgc`, `SetOption` (owner), `SetHwCenter` / `SetSampleRate` need the *tune* permission; a listener's demodulator that would need a retune gets a clear error | `RadioHub.cs` |
| **May retune the radio**: a per-person permission for viewers (SQLite column, `users tune <name> on\|off`, a checkbox in the server window). Owners always may | `AuthDb`, `AuthManager`, `AuthSetup` |
| `RadioControl` draws gain, options and rates from the radio's description; a missing serial now fails with a message; the hub claims `audioTap` and feeds the decoders from the active demodulator's audio | `RadioControl.tsx`, `useDemodAudio.ts`, `capabilities.ts` |

Problems 1, 2, 3, 5, 6 and 7 above are addressed; 4 (decimation below 2 MS/s) is not: the radio now offers only 2 to 10 MS/s.

### Server-side or browser demodulation

Decided: **no browser demodulation.** The server must channelise anyway (many demodulators from one 2 to 10 MS/s stream cannot cross a network), and
the decoders only need the audio, which the browser already receives. What matters for sharing is *who may do what*, so the work went into
permissions (retune), not a second demodulator. Still open: a cap on demodulators per person, and audio compression (PCM16 at 48 kHz is about
768 kbit/s per listener).

## How the server was built (before the rework)

```
SDRplay API ──callback (short I/Q)──> IqSourceNode ─┬─> FFT ──> waterfall lines ─┐
  (RadioService owns the session)                   └─> demod nodes ──> 48 kHz PCM audio ─┴─> SignalR hub / ws audio ─> browser
```

- **Good and worth keeping:** the DSP graph (FFT, demodulators, squelch, metrics), the hub protocol, the 48 kHz PCM16 audio stream, and the
  browser's capability model (`backends/capabilities.ts`: `kiwi` and `hub` sources, modules declare what they `require`).
- **Not general:** `RadioService` *is* the SDRplay session. `PipelineManager` takes the SDRplay callback type directly, so nothing else can feed it.

## Problems found in the SDRplay path (even before adding radios)

1. **Gain is wrong for every model.** `SetGain` turns dB into an LNA state with `dB / -3`. LNA states differ by model and band (RSP2 has 9 states,
   RSP1A 10, RSPdx 28, and fewer in some bands), and real gain also has a second stage (IF gain reduction, 20 to 59 dB) plus AGC.
2. **Antenna and options are RSPdx-only.** The code writes the RSPdx antenna field whatever the model, and the UI offers "Antenna A / B / Hi-Z".
   RSP2 uses antennas A/B plus an AM port (Hi-Z), the RSPduo has tuner and Hi-Z modes, RSP1A/1B have no antenna choice, RSPdx has A/B/C and a
   high-dynamic-range mode. Bias-T, the broadcast-FM and DAB notches, and external-reference output are never exposed, though the headers show
   which models have which.
3. **Hand-written byte offsets** into the SDK's structs (`SdrPlayParamOffsets`). It works for the 3.15 layout but breaks silently if the
   layout changes; a proper marshalled struct is safer.
4. **Sample rates below 2 MS/s** need the API's decimation setting, which the code never sets, yet it offers hardware filter widths down to 200 kHz.
   (From my knowledge of the API; check against the spec PDF.)
5. **Device pick:** if a serial is given and not found, `FirstOrDefault` returns an empty struct that is passed to `SelectDevice`. It should fail clearly.
6. **No browser decoding on a local radio.** The audio is already 48 kHz PCM16, but the `hub` source does not claim `audioTap`, so FT8, CW, signal
   analysis and the recorder are hidden for local radios. The release plan calls this a blocker.
7. **One device, one session.** Fine for now, but "which radio" must become a choice once there are two kinds.

## The RTL-SDR Blog V4

- RTL2832U with an R828D tuner. HF (below about 28 MHz) goes through a built-in upconverter, **not** direct sampling, so there is no
  folding around 14.4 MHz; the HF jack is its own input. Software needs a driver build that knows the V4. RTL-SDR Blog's own fork does, and they say
  the Osmocom branch and most apps now support it too; check before relying on that.
- Software bias tee (about 4.5 V) and switchable notch filters on the board.
- 8-bit samples, about 2.4 MS/s stable (3.2 MS/s peak): good for a waterfall and listening, less dynamic range than an RSP. They have said it is
  end of life because the tuner chip is scarce, so more people will have V3/V4 than can buy them later.
- On Windows it needs a WinUSB driver bound with Zadig (or RTL-SDR Blog's driver installer). Not something to hide from a non-technical user; the
  app needs a "driver not found" card (already on the release list).
- **Licensing:** `librtlsdr` is GPL. We do not bundle it. Two clean routes: talk to a user-run `rtl_tcp` over TCP (a separate program, no linking,
  and it works with a dongle on a Raspberry Pi too), or load the user's installed `rtlsdr.dll`. The Soapy RTL module is GPL as well.

## What works with what (the radios the design now allows for)

| Radio | Route | Tuner range / notes | Verdict |
|---|---|---|---|
| RSP1, RSP1A, RSP1B, RSP2, RSPduo, RSPdx, RSPdx-R2 | Native SDRplay API (have it) | 1 kHz to 2 GHz, up to 10 MS/s, 12 to 14 bit. Per-model options differ (above). | **Keep and fix.** Best quality; the API is not redistributable, the user installs it. |
| RTL-SDR (V3, V4, others with R820T/R828D) | `rtl_tcp` client first; native `rtlsdr.dll` later | About 24 MHz to 1.7 GHz plus V4 HF upconverter; 8-bit; gain steps from the tuner. | **Create.** Smallest job that adds the most users. |
| Raspberry Pi or remote RTL | The same `rtl_tcp` client | Over the network. | Comes free with the above. |
| Airspy, HackRF, LimeSDR, BladeRF and the rest | SoapySDR (generic C API) | Depends on the module the user installs. | **Later, optional.** One backend for many radios, but Soapy on Windows is hard to install and the best prebuilt set is old. |
| Web receivers (KiwiSDR, OpenWebRX) | Already built | | Done. |

I have not checked the `rtl_tcp` wire format against its source; the notes I found describe a 12-byte header then raw 8-bit I/Q, and commands as one
byte plus a big-endian 32-bit value (0x01 is frequency, 0x02 sample rate). Confirm against `rtl_tcp.c` before building.

## What to change, delete, create

**Create**
- **`IRadioSource`** and a **capabilities descriptor** the source reports: tuning range, allowed sample rates, gain stages (continuous or discrete, with
  names), AGC yes/no, antenna choices, on/off options (bias-T, notches, HDR) with labels, sample format (int16, uint8, float32).
- **`RadioManager`**: discovers devices from every backend, offers them as one list, opens one at a time.
- **`RtlTcpSource`** (TCP client, 8-bit I/Q converted to the pipeline's float blocks), then an optional native `rtlsdr` source.
- **A simulated source** (a test tone plus noise, or an I/Q file playback). It lets the whole local path (waterfall, demodulators, decoders, the UI)
  be developed and tested in CI with no hardware. This is the single most useful thing to add first.
- **Per-radio pages** in `docs/radios/` (what works, driver steps, limits, who tested it). A radio is listed only after someone tests it.

**Change**
- `RadioService` → splits into the manager plus an `SdrPlaySource`. `PipelineManager` and `IqSourceNode` take blocks pushed by any source, not the
  SDRplay callback type.
- `DeviceState` and the hub: replace the fixed `AntennaPort` enum, `SetAntennaCmd` and `SetGainCmd(db)` with "set option by id" and "set gain stage by name",
  driven by the capabilities descriptor. `DriverKey: "sdrplay"` becomes the real backend.
- **`RadioControl.tsx`:** draw antennas, gain stages, toggles and sample rates from the capabilities, not from hard-coded lists.
- The `hub` source in `capabilities.ts`: claim `audioTap` and feed the browser decoders from the existing 48 kHz audio stream.
- SDRplay: real gain model (LNA state + IF gain reduction + AGC), per-model options, decimation below 2 MS/s, clear error for a missing serial.

**Delete (after the refactor)**
- The RSPdx-only antenna code and the `dB / -3` gain conversion.
- `SdrPlayParamOffsets` if the structs are marshalled properly.
- `docs/notes/sdrplay-scratch.md` (998 lines of notebook cells; the bindings it describes are in the code).

## Suggested order

1. Simulated source and the `IRadioSource` / capabilities split, with the SDRplay path moved behind it and its gain and antenna fixed. No hardware needed to test most of it.
2. Capabilities-driven `RadioControl` and `audioTap` for local radios.
3. `RtlTcpSource`, tested with the V4 and a user-installed `rtl_tcp`.
4. Docs pages, then native `rtlsdr`, then Soapy if people ask.

## Questions for the owner

- Which RSP model is it? The per-model work (antenna, notches, HDR) should be tested on the one that exists.
- Is the RTL-SDR Blog V4 the only RTL, and is its driver (Zadig/WinUSB) installed?
- Plug the radios in when we get to step 1's SDRplay fixes and step 3, since neither could be tried here.
