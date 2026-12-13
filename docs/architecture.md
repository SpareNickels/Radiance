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
        Hub["Local radio hub (SignalR)<br/>SDRplay + DSP"]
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

Both sit behind one controller (`kiwiController.ts`), so the rest of the app tunes, draws and decodes the same way.
When you ask for a frequency in a band the receiver isn't showing, `lib/bandSwitch.ts` finds the profile that
covers it, switches, and then tunes.

## The desktop app

On Windows, Radiance is installed as a small desktop app. `Radiance.Tray` is what you start: it launches
`Radiance.Server` on your own machine, shows its window (a WebView2 browser pointed at the server) and a tray icon, and
looks after updates. The server only listens on `127.0.0.1`; other devices reach it through whatever you set up
yourself (a tunnel, a VPN), and for now there is no sign-in, so do not expose it to the open internet.

```mermaid
flowchart LR
    subgraph PC["Your PC (installed under %LocalAppData%\Radiance)"]
        Tray["Radiance.Tray<br/>tray icon, app window, updates"]
        Server["Radiance.Server<br/>http://127.0.0.1:PORT"]
        Data[("%AppData%\Roaming\Radiance<br/>settings.json, logs, server data")]
        Tray -->|"starts, stops (job object)"| Server
        Tray -->|"reads / writes"| Data
        Server -->|"catalog, update note"| Data
    end
    Win["App window (WebView2)"]
    Browser["Any browser<br/>http://radiance.localhost:PORT"]
    Tray --> Win --> Server
    Browser --> Server
    Feed["Update source<br/>GitHub releases, or a folder<br/>(RADIANCE_UPDATE_SOURCE)"]
    Tray -->|"check, download"| Feed
```

- **Install and update** use [Velopack](https://velopack.io): a per-user install, no administrator rights, small delta
  updates. `build/pack.ps1` builds the installer; see [dev/local-feed.md](dev/local-feed.md) for pushing a build to your own PC.
- **Your data** lives in `%AppData%\Roaming\Radiance` and survives updates and reinstalling. Uninstall keeps it unless you ask.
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

Installing restarts the server and drops every connection, so the page only points at the tray icon. A web
"install" button is still left out: a signed-in session is not allowed to restart the server.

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
    Role -->|owner| Tune["Tune the radio, manage people"]
    Role -->|viewer| Listen["Listen and watch"]
```

- **A tunnel is not "this computer".** Tailscale serve and Cloudflare Tunnel connect from 127.0.0.1, so a loopback
  address alone proves nothing. `LocalRequest` also requires a local host name and no proxy headers, so a request that
  came through a tunnel must sign in, and a rebinding page naming a foreign host is refused.
- **Users** live in `<data>/server/auth/users.json`: salted PBKDF2 hashes, a role, an optional Google address. A
  per-user stamp changes with the password, role or access, which ends that person's open sessions. Five wrong tries
  lock a name for a minute, and the login route is rate limited per address.
- **Sessions** are an `HttpOnly`, `SameSite=Lax` cookie sealed with keys kept in `<data>/server/auth/keys`. Writes and
  socket upgrades from another site's origin are refused.
- **What is protected.** The default is "signed in". Only the page itself, `/health`, the `/api/auth/*` sign-in routes
  and the public catalog files are open. The hub, the audio socket, the relay and every other `/api` route need a session.
- **Viewer or owner.** Retuning is shared hardware: connecting, tuning, gain, antenna and sample rate need an owner.
  Viewers can create and move their own demodulators, but nothing yet stops one viewer from closing another's.
- **Managing people** is for owners, and only at this computer. On Windows only the tray can do it: it starts the server
  with a random key (`Control:Key`) that only it knows, and the People and Sign-in tabs of its settings window call the
  server's user routes with that key. While a key is set, the web page's Users tab is hidden and the routes refuse
  everyone else. Without a key (Linux, Docker, development) the web Settings has the Users tab, for an owner at this
  computer or, if they turn on "manage from anywhere", from anywhere.
- **Guests** are off by default. When the owner turns them on, a request that is not local and has no session becomes a
  viewer called Guest, with no sign-in; it can listen and watch but not tune, and cannot manage anything or change a
  password. A guest can still choose "Sign in…" in Settings. Meant for a private address (home network, Tailscale).
- **Google** is the standard OpenID Connect code flow, with the owner's own Google client (see
  [guides/google-sign-in.md](guides/google-sign-in.md)). A Google sign-in succeeds only when Google says the address is
  verified and it is on the list, or on a listed domain (those join as viewers).

## Releases and checks

```mermaid
flowchart LR
    Dev["Edit code"] --> Check["build/check.ps1 [-Fix]<br/>lint, types, tests, audits, build"]
    Check --> Commit["Commit, push"]
    Commit --> CI["GitHub Actions: Check<br/>(same script)"]
    CI -->|"Run workflow with release"| Pack["build/pack.ps1<br/>Velopack installer + update packages"]
    Pack --> Rel["GitHub release"]
    Rel --> Tray2["Installed apps pick it up"]
```

Version numbers come from the top entry of `radiance-ui/src/content/changelog.md`; see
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
    participant R as Radio (SDRplay)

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

**WebSDR** (websdr.org, by PA3FWM) is the best known and is not supported. As far as I could find, its server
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
| Receiver protocols | `radiance-ui/src/backends/kiwi/` (`KiwiSession`, `OwrxSession`, `kiwiController`, `KiwiAudio`) |
| Band switching, Seek | `radiance-ui/src/lib/bandSwitch.ts`, `lib/signalSeek.ts` |
| Catalog (browser) | `radiance-ui/src/lib/receiverCatalog.ts`, `components/rack/CatalogBrowser.tsx` |
| Catalog (server) | `Radiance.Server/Services/CatalogService.cs`, `RegionIndex.cs` |
| Relay | `Radiance.Server/KiwiRelay.cs` |
| Local radio | `Radiance.Server/Hubs/RadioHub.cs`, `Dsp/` (`Fft.cs` is the in-house FFT), `Native/` |
| Desktop app | `Radiance.Tray/` (`TrayContext`, `ServerHost`, `Updater`, `AppWindow`, `Dialogs`) |
| Sign-in, users, roles | `Radiance.Server/Auth/` (`UserStore`, `AuthSetup`, `AuthEndpoints`, `LocalRequest`), `radiance-ui/src/lib/auth.ts`, `components/rack/LoginScreen.tsx`, `UsersPanel.tsx`, `GoogleSetup.tsx` |
| Update note, version | `Radiance.Server/Services/AppVersion.cs`, `/api/update` in `Program.cs`, `radiance-ui/src/lib/appUpdate.ts` |
| Installer, checks | `build/pack.ps1`, `build/check.ps1`, `.github/workflows/build.yml` |
| Tests | `radiance-ui/scripts/modetests/`, `tools/ft8wasm/test.mjs`, `tests/Radiance.Tests/` |
| Capabilities | `radiance-ui/src/backends/capabilities.ts` |
