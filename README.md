# Radiance

**One console, tuned to your liking, for your radio and others shared around the world.**

## Why Radiance

- **Lots built in.** Waterfall, decoders, schedules, propagation and more, with no extra programs or virtual audio cables.
- **Yours to arrange.** Every feature is a module you can move, resize or leave out, across as many tabs as you like.
- **Use it from anywhere.** It runs in a browser, so once [remote access](docs/guides/remote-access.md) is set up your phone or laptop works too, and you can install it there as an app.
- **Things connect.** Click a callsign from a decode to look it up, or a signal or scheduled broadcast to tune to it.
- **One interface for every radio.** Your own and one on the other side of the planet work the same way, and you can share yours with family and friends.

## What's inside

| | |
|---|---|
| **Listen** | Waterfall and spectrum, tuner with band presets and seek, band overview, signal meter, noise cleanup, waveform, recorder with replay |
| **Decode** | FT8, FT4, CW (Morse), RTTY, PSK31, SSTV pictures, weather fax, speech to text |
| **Explore** | Map, callsign lookup, propagation, clocks, radio reference |
| **Save** | Saved stations, tuning history with undo, links to a frequency, backup to a file |
| **Share** | Sign-in, taking turns at the controls, separate tuning for each listener, seeing who's connected |
| **Find** | What's on the air, signals in view, receiver directory, signal identification |

**Radios it can use**

- **Over the internet:** KiwiSDR and OpenWebRX receivers. Nothing to buy.
- **Plugged in by USB:** SDRplay, or an RTL-SDR with [your own copy of librtlsdr](docs/radios/rtl-sdr.md) (new, not yet tried on hardware). More to come.

> **Early software.** People away from the computer must sign in, but Radiance has no https of its own. To reach it from
> other devices use a [Tailscale or Cloudflare tunnel](docs/guides/remote-access.md), and do not open its port to the internet yourself.

## Get it

- **Windows installer**: download `Radiance-win-Setup.exe` from the [releases page](https://github.com/SpareNickels/Radiance/releases).
  It installs for your user only (no administrator rights), starts in the system tray, and updates itself.
  The installer is not code-signed yet, so Windows SmartScreen will warn you: choose **More info**, then **Run anyway**.
  To check a download first, compare its `Get-FileHash` result with `SHA256SUMS.txt` on the same release.
- **From source**: see [docs/getting-started.md](docs/getting-started.md).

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
- [Architecture](docs/architecture.md): what runs where, and the flows, with diagrams.
- [UI design decisions](docs/design.md): modules, radios and capabilities, layout, settings, adding a radio.
- [Reach it from another device](docs/guides/remote-access.md): Tailscale or Cloudflare Tunnel, with the trade-offs.
- [Sign in with Google](docs/guides/google-sign-in.md): set up Google sign-in for the people you let in.
- [RTL-SDR dongles](docs/radios/rtl-sdr.md): driver and library setup.
- [Demo mode](docs/demo.md): a build with a pretend radio, for a website.
- [Developer notes](docs/dev/): [local installer feed](docs/dev/local-installer-feed.md), [changelog format](docs/dev/changelog-format.md).
- [Security](SECURITY.md): how to report a problem.
- [Signal analysis corpus](docs/analysis-corpus.md).

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Third-party software and data are listed in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
