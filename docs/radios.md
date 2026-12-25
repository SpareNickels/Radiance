# Local radios

A radio plugged into the computer running Radiance shows up in the **Radio** module. SDRplay and RTL-SDR are supported.
Radios on the internet need none of this.

## SDRplay

For the RSP1, RSP1A, RSP1B, RSP2, RSPduo, RSPdx and RSPdx-R2. Windows only.

1. Install the [SDRplay API](https://www.sdrplay.com/downloads/). SDRconnect and SDRuno include it.
2. Plug the radio in and close other SDR programs.
3. Restart Radiance, then pick the radio in the Radio module.

### If the radio is not listed

Check that **SDRplay API Service** is running in Windows Services, then scan again. Its Recovery tab can restart it after a
crash.

The API is looked for in `C:\Program Files\SDRplay\API\x64`. If yours is elsewhere, give that folder in the
`SdrPlay:ApiPath` setting or the `SDRPLAY_API_PATH` environment variable.

### What you can set

| Setting | Notes |
|---|---|
| Span | 2 to 10 MHz |
| LNA state, IF reduction | Raise them when strong stations overload the radio |
| AGC, AGC speed | Slow, medium or fast |
| Antenna | RSP2, RSPduo, RSPdx and RSPdx-R2 |
| Bias-T | Every model but the RSP1. It powers the antenna connector, so leave it off for a passive antenna |
| Notch filters | Which broadcast bands can be cut depends on the model. The RSP1 has none |

The RSPduo is used as a single tuner.

## RTL-SDR

Radiance uses an RTL-SDR through `librtlsdr`, which you install yourself (it is GPL, so Radiance does not ship it).

**Not yet tried on a real dongle.** The code is tested against a stand-in for the library only.

### Windows

1. Bind the WinUSB driver to the dongle with [Zadig](https://zadig.akeo.ie/): plug it in, choose **Options, List All Devices**,
   pick **Bulk-In, Interface (Interface 0)**, choose **WinUSB** and install. Check that the USB ID shown is `0BDA 2838` or `0BDA 2832`
   before installing, so that no other device is changed.
2. Get a Windows build of the library. For an RTL-SDR Blog V4 or V4L use
   [RTL-SDR Blog's releases](https://github.com/rtlsdrblog/rtl-sdr-blog/releases), because these need a driver that knows them.
3. Copy the 64-bit `rtlsdr.dll` and the files that come beside it (`libusb-1.0.dll` and any others in that folder) into
   `%APPDATA%\Radiance\server\drivers`.
4. Restart Radiance. The dongle appears in the Radio module.

### Linux and macOS

Install `librtlsdr` from your package manager. On Linux the kernel's TV driver may claim the dongle; blacklist `dvb_usb_rtl28xxu`.

### Where the library is looked for

The `Radio:RtlSdrLibrary` setting (a full path), then the `drivers` folder in the server's data folder, then the system's usual places.

### What you can set

| Setting | Notes |
|---|---|
| Span | 0.25 to 2.4 MHz |
| Tuner gain, AGC | The tuner has its own gain steps; the nearest one is used |
| Digital AGC | A second gain control inside the chip |
| Bias-T | Only if the library build has it. It powers the antenna connector |
| HF direct sampling | Not shown for a V4 or V4L, which have their own HF upconverter. A V3 uses the Q input |
