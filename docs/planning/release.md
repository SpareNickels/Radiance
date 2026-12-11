# Release plan: Radiance as a downloadable open source app

Status: draft, December 2026. This is a planning note, not a spec. Things marked **Decided** came from
conversation; **Proposed** means a recommendation still waiting for a yes; **Open** needs an answer.

## Goal

Someone who is not technical can download Radiance, install it, plug in a radio (or just use web receivers), and
listen from any device at home. If they want, they can also reach it from elsewhere, safely, without knowing
what a port is.

Radiance is released under **Apache 2.0**.

## Who it is for

| Person | What they want | What they need from us |
|---|---|---|
| **Listener** | Web receivers only (KiwiSDR, OpenWebRX). No hardware. | Nothing to install. Use the hosted site or run the server once. |
| **Home user** | A radio on their PC, used from that PC and the phone on the couch. | Installer, tray icon, a QR code or a name to type. |
| **Remote user** | The same, but from work or away from home. | A guided, safe way to reach the server. |
| **Tinkerer** | Linux, Docker, a Pi, a headless box. | Tarball, Docker image, clear docs. Community supported. |

## Decisions so far

| Topic | Status | Notes |
|---|---|---|
| Windows is the supported platform | **Decided** | Installer, tray app, signing and updates are Windows work. |
| Linux is best effort | **Decided** | Built in CI, `tar.gz` and Docker. Community helps test. |
| Management UI is a **hybrid** | **Proposed** | A very small tray app for lifecycle, and an owner-only **Admin** page in the web UI for everything else. See below. |
| Tailscale is the recommended remote default | **Proposed** | Cloudflare Tunnel second, port forward plus DDNS for confident users. |
| SoapySDR as the device layer | **Open** | Will decide after testing real devices. Per-radio instructions are fine either way. |
| Raspberry Pi image | **Deferred** | Not before Windows ships. |

## What gets shipped

One server program, built three ways from the same source:

1. **Windows:** a self-contained x64 build in an installer (no .NET or Node needed on the user's machine).
2. **Linux:** self-contained `tar.gz` for x64 and arm64, plus a Docker image.
3. **Hosted:** the existing site, unchanged. It serves web receivers only.

The installer contains the server, the built UI (`wwwroot`), the tray app, and the notices file. It does **not**
contain the SDRplay API (proprietary, cannot be redistributed). Radio drivers are detected and explained, not
silently bundled.

## Managing the server: tray app plus web Admin page

The question was whether to build a separate management interface or put it in the web UI. Recommendation: both,
with a clear split, because each is good at something the other is not.

**Tray app (tiny, Windows only, no settings of its own)**
- Shows running or stopped, and the address.
- Start, stop, restart.
- **Open Radiance** (launches the browser at `http://radiance.local:PORT`, falling back to the IP).
- **Show QR code** for phones.
- **Open Admin** (opens the Admin page).
- **Reset password** (the one thing that must work when you are locked out).
- Start with Windows, check for updates, quit.

**Admin page in the web UI (owner only)**
- Port and "who can connect" (this computer only, home network, remote).
- Passwords and viewer access.
- Remote access wizard (Tailscale, Cloudflare Tunnel, port forward).
- Radio devices: what was found, driver help, per-device options.
- Logs, version, update check, backup and restore of server settings.

Why this split:
- The web UI already exists and is already responsive, so there is no second UI stack to build or localize.
- It works from the phone or from another PC, which is exactly when someone needs to change a setting.
- The tray app stays tiny and cannot get stuck: it only talks to a local control endpoint on `127.0.0.1`.
- A locked-out owner always has a recovery path that does not depend on the web login.

A command line also exists for the same actions: `radiance --reset-password`, `--port N`, `--status`. The tray app
calls the same code. This is what Linux and Docker users will use instead of the tray.

## Security first

The server currently has **no authentication**. Anyone who can reach the port can use the radio and the hub. Nothing
below ships to non-localhost users until this is done.

- First-run setup creates an owner password. Stored as a salted hash in the data folder.
- Anything beyond `localhost` needs a login. Login attempts are rate limited.
- Roles: **owner** can retune hardware, change settings and use Admin. **Viewer** can listen and watch.
  (Several people sharing one local radio should not fight over the tuner.)
- Auth covers the SignalR hub, the audio websocket and the relay. The relay keeps its host allowlist and its refusal of
  private addresses.
- Remote exposure is **off by default**, and turning it on shows what it means in plain words.
- Admin and the control endpoint accept connections from this computer only, unless remote admin is explicitly allowed.
- Security headers, secure cookies, HTTPS required for anything not on the home network.

## Remote access wizard

In Admin, a "Reach Radiance from elsewhere" section. It never asks the user to edit a config file.

| Option | Best for | How it works | Needs |
|---|---|---|---|
| **Tailscale** (default) | Using your own devices | Install Tailscale on the server and on your devices. Radiance can use Tailscale's HTTPS. No router changes, works behind CGNAT. | A free Tailscale account |
| **Cloudflare Tunnel** | Sharing a link | Outbound tunnel gives a public HTTPS name. Radiance guides the setup. | Cloudflare account, ideally a domain |
| **Port forward + DDNS** | Confident users | Router forwards a port, a DDNS name tracks the IP, Caddy or built-in ACME provides a certificate. | Router access, a DDNS account |

For every option the wizard has a **"can I reach it?" test**, shows the result in plain language, and has a
"turn this off" button. UPnP automatic forwarding is possible but optional and warned about.

HTTPS is required for remote use, because the service worker and the wss relay need it.

## Installer (Windows)

- **Format:** one installer. Candidates are Inno Setup (simple, well known) and Velopack (also gives auto update).
  Decide after a spike on each. Per-user install by default, no admin rights, unless the Windows service option is
  chosen.
- **Install steps:** copy files, create the data folder in `%ProgramData%\Radiance`, add a Start menu entry, add the
  Windows Firewall rule for the private network, offer "start with Windows".
- **Run modes:** tray app (default) or Windows Service (for always-on boxes). Same server binary.
- **Driver checks on first run:** detect SDRplay API, WinUSB driver for RTL, and show a "what is missing and how to
  fix it" card with the right link. This is where most "it doesn't work" problems will come from, so it gets real
  attention.
- **Uninstall:** removes the program, firewall rule and service. Asks before deleting the data folder.
- **Signing:** an unsigned installer triggers SmartScreen and scares people off. Plan for Azure Trusted Signing or an
  OV certificate before the first public release.
- **Updates:** the app checks GitHub releases and shows "a new version is available" in Admin and the tray. Installing
  an update is one click (Velopack) or a download link (Inno).

## Build and release pipeline

- GitHub Actions on a version tag builds: Windows installer, Linux x64 and arm64 tarballs, Docker image.
- The workflow runs the UI build, typecheck, lint, the server build and the ft8 wasm test (the wasm itself is committed;
  the build script is only run by hand).
- Artifacts are attached to a GitHub release with the changelog entry as the notes.
- A checksum file is published alongside each artifact.
- `winget` manifest after the first stable release.

## Device support

- A small `IIqSource` interface in the server (enumerate, start and stop, center, rate, gain and AGC, antennas), with
  SDRplay as the first implementation. This is the one big refactor the release depends on.
- Then RTL-SDR (via `rtl_tcp` first, native `librtlsdr` after), then others as they are tested.
- Each supported radio gets a short page in `docs/radios/`: what works, driver steps, known limits, tested by whom.
- A radio is only listed as supported once someone has actually tested it.
- Local radios must also feed the browser decoders (the `audioTap` gap), or FT8, CW and the rest are unavailable on
  local hardware. This is a release blocker for the local radio story.
- Open question: SoapySDR versus per-device drivers. The repositories for SoapySDR and the SDRplay module are already
  checked out locally for testing.

## Licensing and notices

- Add the Apache 2.0 `LICENSE` file and a short `NOTICE`.
- Keep `THIRD-PARTY-NOTICES.md` current for ft8_lib (MIT) and everything else we ship or link.
- `librtlsdr` is GPL. Do not bundle it without a proper review. Loading a user-installed copy is the safe route.
- Do not redistribute the SDRplay API.
- Check each bundled tool (`cloudflared`, Caddy) for license terms before including it.

## Documentation

- **README:** what it is, a screenshot, download link, three-line quick start.
- **User guide:** install, first run, radios, remote access, troubleshooting. Written for non-technical readers,
  with screenshots. (The in-app User Guide module is already on the list and can reuse this.)
- **Per-radio pages** as above.
- **Security page:** plain statement of what is exposed in each remote option.
- **Contributing page** and issue templates that ask for OS, device, version and the log.

## Phases

### Phase 0: foundations
- [ ] Choose data folder layout for Windows and Linux (one config location per platform).
- [ ] Add `LICENSE` (Apache 2.0) and `NOTICE`.
- [ ] Settings file for the server (port, bind address, remote on or off).
- [ ] Decide installer tool after a short spike.

### Phase 1: make it safe
- [ ] Authentication, roles, rate limiting, secure cookies.
- [ ] Bind to localhost by default, with a "home network" switch.
- [ ] Local control endpoint on `127.0.0.1` and the `--reset-password` command.

### Phase 2: make local radios real
- [ ] `IIqSource` refactor, SDRplay moved behind it.
- [ ] Browser decoders on local radio audio.
- [ ] RTL-SDR support and the first device pages.
- [ ] Managed FFT fallback measured against MKL; drop MKL if it is not worth it.

### Phase 3: package it
- [ ] Self-contained Windows publish, tray app, installer, firewall rule, driver checks.
- [ ] Admin page: port, access, auth, devices, logs.
- [ ] mDNS name (`radiance.local`) and the QR code.
- [ ] Code signing.

### Phase 4: reach it from elsewhere
- [ ] Remote access wizard, Tailscale first, then Cloudflare Tunnel.
- [ ] Reachability self-test.
- [ ] Port forward and DDNS guide.

### Phase 5: release
- [ ] CI release pipeline, checksums, GitHub release notes.
- [ ] Linux tarballs and Docker image, with community-support wording.
- [ ] User guide, security page, issue templates.
- [ ] `winget` manifest.
- [ ] Public announcement.

## Testing matrix

| | Windows 11 | Windows 10 | Linux (Ubuntu) | Docker |
|---|---|---|---|---|
| Install and first run | maintainer | maintainer | community | community |
| Web receivers | maintainer | maintainer | community | community |
| SDRplay | maintainer | maintainer | none yet | none yet |
| RTL-SDR | maintainer | maintainer | community | community |
| Remote access (Tailscale) | maintainer | | community | community |

## Open questions

1. Is Tailscale the recommended remote default? (Proposed above, needs a yes.)
2. Installer tool: Inno Setup or Velopack? Needs a short spike.
3. Is the managed FFT fast enough that MKL can be dropped entirely?
4. What is the first set of devices to support beyond SDRplay and RTL-SDR?
5. Does the project name and a download page need a home (a domain, GitHub Pages) before release?
6. How should viewer logins work for a shared radio: one shared viewer password, or named users?
