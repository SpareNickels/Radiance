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

| | Browser | Radiance.Server | Remote receiver |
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
| Local radio | `Radiance.Server/Hubs/RadioHub.cs`, `Dsp/`, `Native/` |
| Capabilities | `radiance-ui/src/backends/capabilities.ts` |
