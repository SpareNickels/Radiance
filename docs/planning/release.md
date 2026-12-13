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
| Linux is best effort | **Decided** | Built in CI as `tar.gz` and Docker. Trust comes from checksums and keyless Sigstore signatures (no certificate to buy). |
| macOS | **Deferred** | Needs Apple's Developer Program (about $99 a year) to sign and notarize. A server-only Homebrew formula is the free stopgap. |
| Installer and updater: **Velopack** | **Decided** | Per-user install, no admin rights. Built and working, unsigned. Inno Setup is dropped. |
| Run mode | **Decided** | Tray app plus "start with Windows". No Windows service for now. Quitting the tray stops the server. The server is a separate process the tray starts, so a service can be added later without a redesign. |
| Window | **Decided** | Radiance's own window (WebView2). Fallbacks: an Edge or Chrome app window, then a plain browser tab. Address `http://radiance.localhost:PORT`, default port 4747. |
| No Microsoft Store | **Decided** | |
| Management UI | **Decided** | The tray's **Radiance server** window (people, sign-in, port, updates, data), built. Everything that can change who may sign in is written only by the manager (tray window or `Radiance.Server users`), never over the network. A web Admin page is not planned for security settings. See below. |
| Code signing | **Open** | Unsigned for now. Candidates: SignPath Foundation (free, publisher shows as "SignPath Foundation", needs a public repo and CI builds) or Azure Artifact Signing (about $10 a month, shows your validated name). Signing happens only in CI. |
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

## Managing the server: the tray's server window

**Tray app (built).** The tray menu shows the state and address, and opens Radiance, restarts the server, shows the log,
and quits. **Settings…** opens the **Radiance server** window, which is a page of the web app in the same look as the rest
of Radiance, loaded from the install folder by a window only the tray can open (see "Who may use it" in
[architecture](../architecture.md)). The server has no route to change who may sign in: the manager writes the SQLite file
(`auth.db`) that the server opens read-only. On a machine with no tray, `Radiance.Server users` does the same from a terminal.
Its tabs:
- **General:** port, how Radiance opens (own window, Edge or Chrome app window, browser tab), the `radiance.localhost`
  address style, start with Windows, restart the server.
- **People & sign-in:** add, edit, disable and remove the people who sign in from other devices, set passwords and roles;
  guest access (anyone who can reach Radiance may listen and watch); Google sign-in (client ID and secret, allowed domains).
- **Updates:** the version, check now, release notes, update and restart, automatic checks, pre-releases.
- **Data:** where settings and data live, open the folder or the server log, uninstall (with a choice to keep or delete data).

If the window cannot be shown (no WebView2 runtime) the tray falls back to a plain Windows settings window with the
General, Updates and Data tabs.

**Web Admin page: not for security settings.** Radio devices, logs and the remote access wizard may get a web page later,
for owners on another device, but anything that can lock you out or expose the machine stays in the manager.

**Where each kind of setting lives.** The rule is who must be able to change it and what it can lock you out of.
- **Web UI, per browser:** how it looks and behaves (appearance, layouts, modules, listen on connect).
- **Web UI, owner role, after auth:** choosing the radio and its options, and which receivers and catalogs the server offers.
- **Per user on the server (not built yet):** layouts and preferences that should follow a person across devices. Written
  by the server for the signed-in person only, in a store separate from `auth.db`. Guests keep theirs in the browser.
- **Manager only, on the computer:** anything that can cut you off or expose the machine: port, who can connect (this
  computer, home network, remote), people and passwords and recovery, installing, updating, uninstalling, start with Windows. A
  web session, possibly hijacked, must not be able to turn off its own protection. The tray also works when the
  server is broken, which is when a password reset is needed.
- The web About tab may show the server version read-only, with "manage this in the tray".

**Files by owner.** `settings.json` in the data folder belongs to the tray (port, open mode, updates). `server\auth\auth.db`
(SQLite, people and sign-in options) is written only by the manager and opened read-only by the server; `seen.json` is the
only auth file the server writes. One writer per file, so nothing races.

A command line does the same for people and sign-in options: `Radiance.Server users list|add|passwd|role|email|disable|enable|remove|guests|google|domains`
(with `--data <folder>`). This is what Linux and Docker users use instead of the tray; `--port` and `--status` are still to do.

## Security first

Authentication is built (below); what remains is HTTPS and `Secure` cookies for use beyond a home network, and the
"who can connect" switch. Nothing ships for non-localhost users until those are done.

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

Built with Velopack, unsigned for now.
- **Install:** per user into `%LocalAppData%\Radiance`, no admin rights. A Start menu and desktop shortcut and an entry in
  Apps and features. The installer carries the server, the built UI, the tray app and the .NET runtime ((the Intel MKL
  library, which made it about 140 MB, was replaced by an in-house FFT).
- **Data:** `%AppData%\Roaming\Radiance` (settings, logs, downloaded catalogs, the window's own saved layouts). It is outside
  the install folder, so updating and reinstalling never touch it. Uninstall keeps it unless the user ticks "delete my data".
- **Serving:** the tray starts the server on `127.0.0.1` only, so there is no network exposure and no firewall prompt.
  A job object makes the server die with the tray. If the chosen port is busy it uses the next free one and says so.
- **Opening:** its own window by default. Saved layouts belong to an address and to where Radiance opens (own window,
  each browser), so the port and address style are kept stable.
- **Updates:** the tray checks about every six hours and on request, shows release notes, downloads (small delta
  packages where possible) and restarts. The source is, in order: the `RADIANCE_UPDATE_SOURCE` environment variable, the
  `UpdateSource` setting, then the GitHub releases of the project. No data is sent beyond that request.
- **Still to do:** a Windows Firewall rule and the "allow other devices" switch (Phase 1 first), driver checks
  (SDRplay API, WinUSB for RTL) with a "what is missing and how to fix it" card, and signing. Windows service mode
  is deferred.
- **Uninstall:** from the tray or Apps and features. `Update.exe --uninstall` from the tray is still to be proven;
  the tray falls back to opening Apps and features.

## Versions, builds and tracks

One script, `build\pack.ps1`, builds everything and is the only thing CI will call, so a local build and a CI build are the same.

| Track | Version looks like | Where it comes from | Signed | Who gets it |
|---|---|---|---|---|
| **Dev** | `0.10.0-dev.20261213004553` | `.\build\pack.ps1` on a developer PC, never uploaded | no | that PC |
| **Early (local feed)** | dev or release versions | `.\build\pack.ps1 -Feed C:\RadianceFeed`, with `RADIANCE_UPDATE_SOURCE` pointing at that folder | no | the maintainer's own PC (the "prod" install) |
| **Nightly** (later, CI) | `0.10.1-nightly.20261214` | CI from `main`, a GitHub pre-release, pruned | no | opt in with "include pre-release versions" |
| **Stable** | `0.10.0` | CI from a `vX.Y.Z` tag | yes | everyone |

- **Dev versions need no tag and no bump.** The base is the top changelog heading (the version in progress). `0.10.0-dev.x`
  sorts below the real `0.10.0` and above every earlier release, and each dev build is newer than the last, so an
  installed dev build updates to the release when it ships.
- **An install only ever updates upward.** The one trap is a dev build of a later version (say `0.11.0-dev`) installed on a
  machine that should follow `0.10.x` releases: it cannot go back. Going back means uninstalling and reinstalling.
- **How it was installed does not matter.** It is the same app. What matters is the version number and which update
  source the copy follows. The version text shows which it is (a `-dev.` suffix means built from unreleased code).
- **Early track:** build into the feed folder (not a copy of it), because Velopack makes delta updates from the earlier
  versions it finds there. Keep them. When CI publishes a signed release, download its files into the same folder
  (`gh release download`) and the maintainer's PC updates to the signed build.
- The `v0.10.0` tag already exists on GitHub at an older commit than `main`, because 0.10.0 is still in progress. At
  release time the tag is either moved (rewriting a published tag) or removed first.

## Code signing

- Windows needs a code-signing certificate whose key sits in hardware or a cloud service (no `.pfx` in a repository
  secret). Signing runs only in CI. A signed installer can still show SmartScreen warnings until reputation builds.
- **Unsigned first.** Early users are hobbyists who can click "More info, then Run anyway"; the README says so.
- **SignPath Foundation:** free for open source. Needs a public repository, an OSI license, an automated build on
  GitHub-hosted runners, 2FA, a published code signing policy and a credit line. Publisher shows as "SignPath Foundation",
  so no personal name appears. Each release needs one manual approval click. They accept or decline the project.
- **Azure Artifact Signing:** about $10 a month. Individuals only in the US and Canada, validated through an ID check; an
  organization uses its legal business name and may need business history. The publisher is the validated name. Signs
  inside the Velopack step, no approval click.
- A personal certificate shows the legal name. An LLC would hide it but costs more than the certificate and should
  not be formed for signing alone. Changing the publisher name later resets SmartScreen reputation.
- Linux and Docker: checksums, Sigstore (cosign, keyless via GitHub), and build provenance attestations. Free.

## Build and release pipeline

- **Local first.** `build\pack.ps1` is the one entry point (UI build, server and tray publish into one folder, Velopack
  pack, release notes from the top changelog entry). Run it by hand for dev builds and the early track.
- **GitHub Actions on a version tag** runs the same script and also builds Linux x64 and arm64 tarballs and the Docker
  image. It signs the Windows files (see Code signing) and attaches everything to a GitHub release: the installer, the
  update packages and the feed files (`releases.win.json`), with the changelog entry as the notes.
- Actions are free for a public repository. For a private one, Windows minutes count double, so do tests on Linux and
  use Windows only to package.
- Tests and checks on each push: typecheck, lint, the server build, the ft8 wasm test and the signal-analysis corpus test.
- A checksum file and a build provenance attestation are published with each release.
- `winget` manifest after the first stable release.
- Nightlies, delta retention and an automated smoke test are deferred until there are real users or a second contributor.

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
- [x] Decide installer tool after a short spike (Velopack).

### Phase 1: make it safe
- [x] Authentication (users with passwords, Google sign-in with an email allow list), owner and viewer roles, rate limiting; the hub, audio socket, relay and APIs all need a session. See `docs/architecture.md`, "Who may use it".
- [ ] `Secure` cookies and HTTPS for anything beyond the home network (waits for the remote access wizard).
- [ ] Bind to localhost by default, with a "home network" switch.
- [ ] The tray's "who can connect" switch (the server only listens on this computer today) and the firewall rule.
- [x] `Radiance.Server users` command for Linux and Docker (add, reset a password, roles, guests, Google); on Windows the tray's server window does it.

### Phase 2: make local radios real
- [ ] `IIqSource` refactor, SDRplay moved behind it.
- [ ] Browser decoders on local radio audio.
- [ ] RTL-SDR support and the first device pages.
- [x] In-house FFT (`Radiance.Server/Dsp/Fft.cs`) replaced Math.NET and MKL. Measured at 2048 points: MKL 4.7 us, in-house 17 us, Math.NET managed 31 us, results agree to 3e-14.

### Phase 3: package it
- [x] Self-contained Windows publish, tray app, Velopack installer (unsigned), update check and uninstall flow.
- [x] Radiance's own window (WebView2) and the `radiance.localhost` address.
- [x] Tray server window: General, People & sign-in, Updates, Data.
- [x] `build\pack.ps1` with dev builds and the `-Feed` local update feed.
- [ ] Prove `Update.exe --uninstall` from the tray; test updates between dev builds from a folder feed.
- [ ] Firewall rule and "allow other devices" switch (after Phase 1).
- [ ] Driver checks (SDRplay API, WinUSB) with a fix-it card.
- [ ] Web page for devices and logs (security settings stay in the manager).
- [ ] mDNS name (`radiance.local`) and the QR code.
- [ ] Code signing in CI.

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
2. Code signing route: SignPath Foundation (free, generic publisher) or Azure Artifact Signing (validated name, about $10 a month)? Is the repository public?
3. (Answered: yes. MKL dropped.)
4. What is the first set of devices to support beyond SDRplay and RTL-SDR?
5. Does the project name and a download page need a home (a domain, GitHub Pages) before release?
6. How should viewer logins work for a shared radio: one shared viewer password, or named users?
