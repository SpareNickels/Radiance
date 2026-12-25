# Radiance

**A radio console you can tune to your liking, for your SDR or one across the world.**

Free and open source.

## Why Radiance

- **One interface, many radios.** Bring your own SDR or access remote receivers across the world. Install it on your PC and control it from a browser.
- **Yours to arrange.** Move, resize or remove any module, across as many tabs as you like.
- **Made to share.** Install on your PC, and [configure it](docs/guides/remote-access.md) to use from your phone, let others sign in, and take turns at the controls.

## What's inside

| | |
|---|---|
| **Listen** | Waterfall, tuner, signal meter, noise cleanup, recorder with replay |
| **Decode** | FT8, FT4, Morse, RTTY, PSK31, SSTV, weather fax, speech to text |
| **Explore** | Map, callsign lookup, propagation, broadcast schedules, saved stations |
| **Radios** | KiwiSDR and OpenWebRX over the internet. SDRplay by USB, and [RTL-SDR](docs/radios.md#rtl-sdr) (experimental, being tested now) |

## Install

1. Download `Radiance-win-Setup.exe` (64-bit Windows) from the [releases page](https://github.com/SpareNickels/Radiance/releases) and run it.
   No administrator rights needed, and it updates itself. If Windows SmartScreen warns you, choose **More info**, then **Run anyway**.
2. Open Radiance from the system tray.
3. Pick a receiver on the internet, or plug in your own: see [local radios](docs/radios.md).
4. Want it on your phone or another computer? The [remote access guide](docs/guides/remote-access.md) walks through setting that up
   with Tailscale or Cloudflare.

To check a download first, compare its `Get-FileHash` result with `SHA256SUMS.txt` on the same release. To run from source, see
[getting started](docs/getting-started.md).

## How it fits together

<img src="docs/images/overview.svg" width="880" alt="Radiance on your computer: where you can use it from, and what it can listen to">

## Repository

| Folder | What it is |
|---|---|
| `src/radiance-ui/` | The web app: React, TypeScript, Vite. Modules, receiver protocols, decoders. |
| `src/Radiance.Server/` | ASP.NET server: serves the UI, receiver catalog, relay, local radio hub and DSP. |
| `src/Radiance.Tray/` | The Windows desktop app: tray icon, windows, updates, and the server window that manages people and sign-in. |
| `src/Radiance.Shared/` | Types shared by the server and its clients, and the manager that writes people and sign-in options (`Auth/`). |
| `tests/` | .NET tests (the UI's tests live in `src/radiance-ui/scripts/`). |
| `eng/` | `pack.ps1` (installer), `check.ps1` (lint, tests, audits), license texts, and tools for generated assets (FT8 decoder, logo). |
| `docs/` | Documentation, below. |

## Documentation

- [Getting started](docs/getting-started.md): install, run from source, build, test.
- [Architecture](docs/architecture.md): what runs where, sharing a radio, and notes for contributors.
- [Reach it from another device](docs/guides/remote-access.md): Tailscale or Cloudflare Tunnel, with the trade-offs.
- [Sign in with Google](docs/guides/google-sign-in.md): set up Google sign-in for the people you let in.
- [Local radios](docs/radios.md): setting up an SDRplay or RTL-SDR.
- [Demo mode](docs/demo.md): a build with a pretend radio, for a website.
- [Developer notes](docs/dev/): [local installer feed](docs/dev/local-installer-feed.md), [changelog format](docs/dev/changelog-format.md).
- [Security](SECURITY.md): how to report a problem.

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Third-party software and data are listed in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
