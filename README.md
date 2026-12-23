# Radiance

A listening console for shortwave and the rest of the radio spectrum. It runs in a browser or as a Windows desktop app,
and it can listen through:

- **Web receivers**: KiwiSDR and OpenWebRX servers around the world, chosen from a directory with live status.
- **A radio of your own**: an SDRplay plugged into the machine that runs Radiance, or an RTL-SDR with [your own copy of librtlsdr](docs/radios/rtl-sdr.md) (new, not yet tried on hardware).

On top of either, Radiance gives you a rack of modules you arrange yourself: waterfall and spectrum, tuner, memories,
a "what is on the air" guide from the shortwave schedules, propagation views, and decoders for FT8, FT4, CW, RTTY,
PSK31, SSTV and weather fax that run in your browser, plus signal analysis that suggests what a signal is.

> Early software. People away from the computer must sign in (username and password, or Google), but Radiance has no https of its own. To reach it from other devices use a [Tailscale or Cloudflare tunnel](docs/guides/remote-access.md), and do not open its port to the internet yourself.

## Get it

- **Windows installer**: download `Radiance-win-Setup.exe` from the [releases page](https://github.com/SpareNickels/Radiance/releases).
  It installs for your user only (no administrator rights), starts in the system tray, and updates itself.
  The installer is not code-signed yet, so Windows SmartScreen will warn you: choose **More info**, then **Run anyway**.
  To check a download first, compare its `Get-FileHash` result with `SHA256SUMS.txt` on the same release.
- **From source**: see [docs/getting-started.md](docs/getting-started.md).

## How it fits together

```mermaid
flowchart LR
    subgraph PC["Your PC"]
        Tray["Radiance.Tray<br/>tray icon, windows, updates,<br/>manager of people and sign-in"]
        Server["Radiance.Server<br/>serves the app, relay, local radio"]
        Auth[("auth.db<br/>people, sign-in options")]
        Tray -->|"starts"| Server
        Tray ==>|"writes"| Auth
        Server -.->|"read-only"| Auth
        Radio["SDRplay radio (optional)"] <-->|"SDRplay API"| Server
    end
    Browser["Browser or the app window<br/>React UI, audio, decoders"] <-->|"HTTP + SignalR"| Server
    Browser -->|"wss://"| Web["KiwiSDR / OpenWebRX<br/>receivers on the internet"]
    Browser -->|"ws:// via the relay"| Server -->|"ws://"| Web
    Server -->|"daily"| Dir["receiverbook.de<br/>receiver directory"]
```

Web receivers do the radio work (tuning, demodulating, drawing the spectrum); your browser plays the audio and decodes the
signals. Details, with diagrams of every flow, are in [docs/architecture.md](docs/architecture.md).

## Repository

| Folder | What it is |
|---|---|
| `radiance-ui/` | The web app: React, TypeScript, Vite. Modules, receiver protocols, decoders. |
| `Radiance.Server/` | ASP.NET server: serves the UI, receiver catalog, relay, local radio hub and DSP. |
| `Radiance.Tray/` | The Windows desktop app: tray icon, windows, updates, and the server window that manages people and sign-in. |
| `Radiance.Shared/` | Types shared by the server and its clients, and the manager that writes people and sign-in options (`Auth/`). |
| `tests/` | .NET tests (the UI's tests live in `radiance-ui/scripts/`). |
| `build/` | `pack.ps1` (installer), `check.ps1` (lint, tests, audits), shared license texts. |
| `tools/` | Build tools for generated assets (the FT8 decoder in WebAssembly). |
| `docs/` | Documentation, below. |

## Documentation

- [Getting started](docs/getting-started.md): install, run from source, build, test.
- [Architecture](docs/architecture.md): what runs where, and the flows, with diagrams.
- [UI design decisions](docs/design.md): modules, radios and capabilities, layout, settings, adding a radio.
- [Reach it from another device](docs/guides/remote-access.md): Tailscale or Cloudflare Tunnel, with the trade-offs.
- [Sign in with Google](docs/guides/google-sign-in.md): set up Google sign-in for the people you let in.
- [Release plan](docs/planning/release.md): installer, updates, signing, the road to a public release.
- [Developer notes](docs/dev/): [local update feed](docs/dev/local-feed.md), [changelog format](docs/dev/changelog-format.md).
- [Signal analysis corpus](docs/analysis-corpus.md) and [research notes](docs/notes/).

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Third-party software and data are listed in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
