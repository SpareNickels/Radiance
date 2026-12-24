# How Radiance works

Who does what: your browser, the Radiance server, and the receiver at the other end. The diagrams are
[Mermaid](https://mermaid.js.org), which GitHub draws for you.

## The three places work happens

```mermaid
flowchart LR
    subgraph Browser["Your browser (the app)"]
        UI["React UI: modules, tabs, layout"]
        Proto["Receiver protocol client<br/>KiwiSession / OwrxSession"]
        Audio["Audio player (worklet)<br/>+ noise reduction, notch"]
        Dec["Decoders: FT8, FT4, CW, RTTY,<br/>PSK31, SSTV, fax"]
        Canvas["Waterfall + spectrum canvas"]
    end

    subgraph Server["Radiance.Server (your machine or a host)"]
        Static["Serves the app"]
        Catalog["Catalog service<br/>list, health, regions"]
        Relay["Relay<br/>ws:// to wss://"]
        Hub["Local radio hub (SignalR)<br/>radio backends (SDRplay, RTL-SDR, simulated) + DSP"]
    end

    subgraph Remote["Receiver on the internet"]
        Kiwi["KiwiSDR"]
        Owrx["OpenWebRX / OpenWebRX+"]
    end

    Dir["receiverbook.de<br/>(directory)"]
    Local["Radio plugged into the server"]

    UI --> Proto
    Proto -->|"wss:// directly"| Remote
    Proto -->|"ws:// via relay"| Relay --> Remote
    Remote -->|"audio + waterfall rows"| Proto
    Proto --> Audio
    Proto --> Canvas
    Audio --> Dec
    Catalog -->|"every 24 h"| Dir
    Catalog -->|"every 20 min: /status"| Remote
    UI -->|"catalog JSON"| Catalog
    Static --> UI
    UI <-->|"SignalR"| Hub <--> Local
```

| | Browser | Radiance.Server | Web receiver |
|---|---|---|---|
| **Owns** | What you see and hear; your settings, memories, favorites (kept in the browser, with a Backup file) | The directory of receivers; the relay; the local radio | The antenna and the radio |
| **Picks the frequency** | Yes: you tune, the app asks the receiver | Only for a local radio | Does what it is asked, within its band |
| **Demodulates** (AM, SSB, FM...) | No: audio arrives ready to play | Local radio only | **Yes** |
| **Makes the waterfall** | Draws it | Local radio only | **Yes**: sends rows of spectrum |
| **Decodes** FT8, FT4, CW, SSTV... | **Yes**: from the audio it is playing | No | No |
| **Limits** | None | Allowlist, no private addresses | Owner sets user count, time limits, passwords |

The receiver does the radio work and the browser does the listening work. That is why many people can share
one receiver, and why Radiance needs no radio of its own to get started.

## Connecting and listening to a web receiver

Before connecting to a KiwiSDR, the app asks whether its owner allows outside apps. If not, Radiance says so and links
to the receiver's own page.

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant S as Radiance.Server
    participant R as Receiver (Kiwi or OpenWebRX)

    B->>S: Load app, fetch /catalog/kiwisdr.json and health.json
    Note over B: You pick a receiver
    alt page is https and receiver offers only ws://
        B->>S: WebSocket /relay/... (Kiwi) or /relay/owrx/host:port
        S->>S: Allowlisted host? Not a private address?
        S->>R: ws:// connection, bytes passed through
    else receiver offers wss:// (or page is http)
        B->>R: WebSocket directly
    end
    B->>R: Hello (Kiwi: auth, mod, zoom / OpenWebRX: connectionproperties, dspcontrol start)
    R-->>B: Configuration (band, sample rate, name, GPS...)
    loop while connected
        R-->>B: Waterfall rows (compressed spectrum)
        R-->>B: Audio frames (12 kHz, or 48 kHz for wide FM), IMA-ADPCM on OpenWebRX
        B->>B: Decode, draw waterfall, play audio, feed decoders
    end
    Note over B,R: You tune: the browser sends a new frequency / mode / passband
    B->>R: tune (Kiwi: SET mod=...) / (OpenWebRX: dspcontrol offset_freq...)
    Note over B,R: Switch band (OpenWebRX): selectprofile, wait for the new band's config
```

The two receiver types behave differently where it matters:

| | KiwiSDR | OpenWebRX / OpenWebRX+ |
|---|---|---|
| Band | 0 to 30 MHz (a few differ) | One slice at a time, chosen by the owner (a "profile") |
| Waterfall | You ask for a window; the receiver zooms and pans for real resolution | The whole slice is always sent; zooming crops what was sent |
| Switching band | Not needed | Pick another profile; the receiver retunes its hardware, which takes a moment |
| Audio | 12 kHz | 12 kHz, or 48 kHz for wide FM |
| Health page | `/status` | `/status.json` |

Both sit behind the web backend (`webBackend.ts`), which implements the same `RadioBackend` interface (`backends/radioBackend.ts`) as the radio on this computer, so the rest of the app tunes, draws and decodes the same way.
When you ask for a frequency in a band the receiver isn't showing, `lib/bandSwitch.ts` finds the profile that
covers it, switches, and then tunes.

## The desktop app

On Windows, Radiance is installed as a small desktop app. `Radiance.Tray` is what you start: it launches
`Radiance.Server` on your own machine, shows its window (a WebView2 browser pointed at the server) and a tray icon, and
looks after updates. The server only listens on `127.0.0.1`; other devices reach it through whatever you set up
yourself (a tunnel, a VPN). Anyone who is not at the computer must sign in (see [Who may use it](#who-may-use-it)), but
there is no HTTPS yet, so do not expose it to the open internet.

```mermaid
flowchart LR
    subgraph PC["Your PC (installed under %LocalAppData%\Radiance)"]
        Tray["Radiance.Tray (process 1)<br/>tray icon, windows, updates,<br/>the manager (AuthManager)"]
        Server["Radiance.Server (process 2)<br/>http://127.0.0.1:PORT"]
        Data[("%AppData%\Radiance<br/>settings.json, logs")]
        Auth[("server\auth\auth.db (SQLite)<br/>people, sign-in options")]
        Tray -->|"starts, stops (job object)"| Server
        Tray -->|"reads / writes"| Data
        Tray ==>|"writes"| Auth
        Server -.->|"read-only, reloads on change"| Auth
        Server -->|"catalog, update note, seen.json"| Data
    end
    Win["Radiance window (WebView2)"]
    Admin["Radiance server window<br/>(WebView2, install folder, no server)"]
    Browser["Any browser<br/>http://radiance.localhost:PORT"]
    CLI["Radiance.Server users ...<br/>(terminal, no tray)"]
    Tray --> Win --> Server
    Tray --> Admin
    CLI ==>|"writes"| Auth
    Tunnel["Your own tunnel<br/>(Tailscale or cloudflared, not part of Radiance)"] --> Server
    Cloud["Other devices<br/>(sign in, https)"] --> Tunnel
    Browser --> Server
    Feed["Update source<br/>GitHub releases, or a folder<br/>(RADIANCE_UPDATE_SOURCE)"]
    Tray -->|"check, download"| Feed
```

- **Install and update** use [Velopack](https://velopack.io): a per-user install, no administrator rights, small delta
  updates. `eng/pack.ps1` builds the installer; see [dev/local-installer-feed.md](dev/local-installer-feed.md) for trying a build from your own update feed.
- **Your data** lives in `%AppData%\Radiance` (people and sign-in options in `server\auth`) and survives updates and reinstalling. Uninstall keeps it unless you ask.
- **Remote access** is not built in. Another device reaches Radiance through a tunnel the user runs beside it (Tailscale or Cloudflare Tunnel; see
  [guides/remote-access.md](guides/remote-access.md)). Radiance does not bundle or start one. A tunnel connects from this computer, so its requests carry
  proxy headers and must sign in, and the session cookie is `Secure` when the forwarded scheme is https.
- **Two programs, three ways in.** The tray and the server are separate processes. The one that may change who can sign in is the manager, which runs inside the tray (the server window) or as `Radiance.Server users ...` in a terminal. The server only reads.
- **`*.localhost`** addresses count as a secure context in the browsers, so `http://radiance.localhost:PORT` works without https.

### How an update reaches the page

```mermaid
sequenceDiagram
    participant T as Tray
    participant F as Update source
    participant S as Server
    participant B as Browser (any device)

    T->>F: Check for a newer version
    F-->>T: 0.11.1 is available
    T->>S: Writes server/update.json with the version
    B->>S: GET /api/update (on load, every 10 min)
    S-->>B: available: true, version 0.11.1, current 0.11.0
    Note over B: The Update badge appears in the top bar
    Note over T: Installing happens at the PC (tray icon, Update) and restarts the server
    T->>T: Apply, restart the app
    B->>B: After the restart the page offers a refresh, then shows What's new once
```

Installing restarts the server and drops every connection, so the page only points at the tray icon. There is no web
"install" button on purpose: nothing reachable over the network may restart the server.

## Who may use it

Every request goes through one decision. Someone at the computer running Radiance is the owner without signing in;
anyone else must sign in, and an owner decides what each person can do.

```mermaid
flowchart TD
    Req["Request"] --> Local{"From this computer?<br/>loopback address, local name,<br/>no proxy headers"}
    Local -->|yes| Owner["Owner, no sign-in"]
    Local -->|no| Cookie{"Valid session cookie?"}
    Cookie -->|yes| Role{"Role"}
    Cookie -->|no| Login["Sign in: username and password,<br/>or Google"]
    Login -->|ok| Cookie
    Role -->|owner| Full["Full control: choose the radio,<br/>set gain and antenna, manage controls"]
    Role -->|operator| Tune["Retune the radio<br/>while at the controls"]
    Role -->|listener| Listen["Listen, watch and tune<br/>within what the radio covers"]
```

- **A tunnel is not "this computer".** Tailscale serve and Cloudflare Tunnel connect from 127.0.0.1, so a loopback
  address alone proves nothing. `LocalRequest` also requires a local host name and no proxy headers, so a request that
  came through a tunnel must sign in, and a rebinding page naming a foreign host is refused.
- **Users** live in the SQLite file `<data>/server/auth/auth.db`: salted PBKDF2 hashes, a role, an optional Google address. A
  per-user stamp changes with the password, role or access, which ends that person's open sessions. Five wrong tries
  lock a name for a minute, and the login route is rate limited per address.
- **Sessions** are an `HttpOnly`, `SameSite=Lax` cookie sealed with keys kept in `<data>/server/auth/keys`. Writes and
  socket upgrades from another site's origin are refused.
- **What is protected.** The default is "signed in". Only the page itself, `/health`, the `/api/auth/*` sign-in routes
  and the public catalog files are open. The hub, the audio socket, the relay and every other `/api` route need a session.
- **Owner, operator or listener.** An owner can do everything, including connecting the radio and setting gain, AGC and
  antenna options. An operator can also move the shared radio (center frequency and span). A listener can listen and watch.
  Everyone may make demodulators of their own inside what the radio covers (four each by default, no limit for owners), and
  only the person who made one, or an owner, can change or remove it.
- **The server cannot change who may sign in.** It has no route that adds, edits or removes a person or an option, and
  no password change. People and sign-in options are written by a separate **manager** (`src/Radiance.Shared/Auth`,
  `AuthManager`) into `auth.db`. Two processes share that one file on the same computer, which SQLite is built for: the
  database is in write-ahead-log mode, so the server can read while the manager writes, and writers queue behind each
  other. The server opens it **read-only**, so the database itself (not only the code) stops the server changing it. Every
  change bumps a revision number in the same transaction; the server checks that number every couple of seconds and
  re-reads when it moves, and a database it cannot read keeps the last good copy. (It must be on a local disk, not a
  network share, which SQLite's locking does not suit.) The only thing the server writes is `seen.json`, when each person last signed in. The manager is two things
  that share the one `AuthManager`: the tray's **Radiance server** window on Windows, and `Radiance.Server users ...` in a
  terminal for a machine with no tray (Linux, Docker). Neither talks to the server.
- **The server window** is the web app's own page, loaded by WebView2 straight from the install folder under a private
  name (`radiance-admin.example`), never from the server, so it works while the server is stopped and cannot be opened from
  a browser. It does everything by asking the tray over the window's message channel (`chrome.webview`), which exists
  nowhere else and is accepted only from that private name: who may sign in, the port, start with Windows, updates,
  uninstall. The Google client secret is sealed with the data-protection keys in `<data>/server/auth/keys`, which the
  server and the manager share. Both run as your Windows user, so a program running as you could still edit the files;
  what is gone is any way to do it from the network.
- **Guests** are off by default. When the owner turns them on, a request that is not local and has no session becomes a
  listener called Guest, with no sign-in; it cannot move the radio. A guest can still choose "Sign in..." in Settings. Meant for a private address (home network, Tailscale).
- **Google** is the standard OpenID Connect code flow, with the owner's own Google client (see
  [guides/google-sign-in.md](guides/google-sign-in.md)). A Google sign-in succeeds only when Google says the address is
  verified and it is on the list, or on a listed domain (those are listeners with no entry of their own: they stay valid while
  the domain is listed, and an entry for their address governs instead).

## Taking turns at the controls

The radio is shared, so only one device at a time may move it or change its settings: the one "at the controls"
(`Services/ControlDesk.cs`).

- Owners and operators take the controls when they are free, or ask whoever has them, who has 30 seconds to answer.
- Owners can take them at any time, or hand them to anyone connected.
- Controls left alone for five minutes free themselves.
- The server window's **Sharing** tab changes these times, the longest turn, the demodulator limit, who may pick up free
  controls, who sees the radio's location and whether this computer must sign in. They are kept in `server-settings.json`.
- Owners have a **Who's here** module showing each connected device, what it is listening to, and a disconnect button.

## Releases and checks

```mermaid
flowchart LR
    Dev["Edit code"] --> Check["eng/check.ps1 [-Fix]<br/>lint, types, tests, audits, build"]
    Check --> Commit["Commit, push"]
    Commit --> CI["GitHub Actions: Build<br/>(same script)"]
    CI -->|"Run workflow with release"| Pack["eng/pack.ps1<br/>Velopack installer + update packages"]
    Pack --> Rel["GitHub release"]
    Rel --> Tray2["Installed apps pick it up"]
```

Version numbers come from the top entry of `src/radiance-ui/src/content/changelog.md`; see
[dev/changelog-format.md](dev/changelog-format.md). Dev builds add `-dev.<timestamp>`, which never needs a tag.

## The catalog

```mermaid
flowchart TD
    RB["receiverbook.de /map<br/>(var receivers = [...])"] -->|"every 24 h"| List
    Extra["public/catalog/extra.json<br/>(receivers only kiwisdr.com lists)"] --> List
    List["Merge, de-duplicate,<br/>name the region"] --> ListFile[("catalog-data/catalog/kiwisdr.json")]
    Regions["Data/regions.json<br/>Natural Earth boundaries, built by<br/>scripts/build-regions.mjs"] --> List
    ListFile --> Probe
    Probe["Health check: each receiver's<br/>/status or /status.json, every 20 min"] --> HealthFile[("health.json: up, users, SNR,<br/>GPS, tuning ranges, profiles")]
    ListFile -->|"served at /catalog/"| App["Browser: cards, filters, sort"]
    HealthFile -->|"served at /catalog/"| App
    ListFile --> Relay["Relay allowlist"]
```

- A failed refresh keeps the last good file.
- The check never probes a host that resolves to a private address, and follows redirects only with that same check.
- A receiver's continent, country and region are worked out on the server from its coordinates, offline. Nothing about you is sent anywhere. "Nearest" asks your browser for your location only when you choose it, and the distance is worked out in the browser.

## The local radio

```mermaid
sequenceDiagram
    participant B as Browser
    participant H as RadioHub (SignalR)
    participant D as DSP + driver
    participant R as Radio (any backend)

    B->>H: Connect, set center frequency, add demodulators
    H->>D: Configure
    D->>R: Stream IQ samples
    loop
        D->>D: FFT for the waterfall, mix and filter and demodulate each demod
        D-->>H: Spectrum rows, audio per demod
        H-->>B: Streams to the browser
    end
```

Here the server does the radio work a web receiver would do for you, and you can have several demodulators at once.
The browser still plays the audio and runs the decoders.

## What is "capabilities"?

Each radio type says what it can do (`backends/capabilities.ts`), and each module says what it needs. A module whose
needs aren't met simply doesn't appear, and controls like AGC hide when the receiver doesn't allow them. That is how
one app drives very different radios. Adding a radio type is described in [design.md](design.md#adding-a-new-radio-type-websdr-openwebrx-).

## Other web radio types

**WebSDR** (websdr.org, by PA3FWM) is the best known and is not supported. From what is public, its server
software is distributed by the author on request and is not open source, and its browser client is not documented.
A forum thread has the author saying third-party clients are not wanted, and a gist that takes the client script
apart carries a copyright notice against reverse engineering. Radiance does not try to speak it.

Open servers that look like WebSDR are a better place to start, since their protocols are published as code:

- **PhantomSDR / NovaSDR / FernSDR**: open-source WebSDR-style servers, with a browser client you can read.
  FernSDR is the newest of the three.
- **ka9q-web** and similar front ends for ka9q-radio.

A new backend would be modeled on `OwrxSession.ts`: connect, decode the stream, report the band, and tune. See
"Adding a new radio type" in [design.md](design.md).

## Where things live

| Part | Code |
|---|---|
| Receiver protocols | `src/radiance-ui/src/backends/web/` (`KiwiSession`, `OwrxSession`, `webBackend`, `WebAudio`) |
| Band switching, Seek | `src/radiance-ui/src/lib/bandSwitch.ts`, `lib/signalSeek.ts` |
| Catalog (browser) | `src/radiance-ui/src/lib/receiverCatalog.ts`, `components/rack/CatalogBrowser.tsx` |
| Catalog (server) | `src/Radiance.Server/Services/CatalogService.cs`, `RegionIndex.cs` |
| Relay | `src/Radiance.Server/KiwiRelay.cs` |
| Local radio | `src/Radiance.Server/Hubs/RadioHub.cs`, `Dsp/` (`Fft.cs` is the in-house FFT), `Native/` |
| Desktop app | `src/Radiance.Tray/` (`TrayContext`, `ServerHost`, `Updater`, `AppWindow`, `Dialogs`) |
| Sign-in, users, roles | `src/Radiance.Server/Auth/` (`UserStore`, `AuthSetup`, `AuthEndpoints`, `LocalRequest`), `src/radiance-ui/src/lib/auth.ts`, `components/rack/LoginScreen.tsx`, `UsersPanel.tsx`, `GoogleSetup.tsx` |
| Update note, version | `src/Radiance.Server/Services/AppVersion.cs`, `/api/update` in `Program.cs`, `src/radiance-ui/src/lib/appUpdate.ts` |
| Installer, checks | `eng/pack.ps1`, `eng/check.ps1`, `.github/workflows/build.yml` |
| Tests | `src/radiance-ui/scripts/modetests/`, `eng/ft8wasm/test.mjs`, `tests/Radiance.Tests/` |
| Capabilities | `src/radiance-ui/src/backends/capabilities.ts` |
| Taking turns | `src/Radiance.Server/Services/ControlDesk.cs`, `ControlHost.cs`, `PresenceService.cs` |
| Demo mode | `src/radiance-ui/src/backends/demo/`, see [demo.md](demo.md) |
