# How Radiance works

What runs where, how a shared radio behaves, and what to know before changing the code.

## The big picture

Work happens in three places: your browser, Radiance on your computer, and the radio.

<img src="images/architecture.svg" width="880" alt="What runs in your browser, in Radiance, and at the radio, and how they connect">

| | Web receiver | Your own radio |
|---|---|---|
| Turns signals into sound and a waterfall | The receiver | Radiance |
| Draws, plays and decodes | Your browser | Your browser |
| Keeps your settings and saved stations | Your browser | Your browser |

- **Web receivers** do the radio work themselves, which is why Radiance is useful with no hardware at all. The browser
  connects to them directly when it can, and through Radiance's relay when it cannot (below). Before connecting to a
  KiwiSDR, Radiance checks that its owner allows outside apps.
- **Decoders** (FT8, FT4, CW, RTTY, PSK31, SSTV, weather fax) and speech to text run in the browser, on the audio it is
  playing.
- **The receiver list** is refreshed daily by Radiance, and each receiver's status every 20 minutes.
- **The Windows app** is a tray icon that starts Radiance, shows it in a window and keeps it up to date. Radiance only
  answers on its own computer. Other devices reach it through a tunnel you set up: see
  [remote access](guides/remote-access.md).

## HTTPS and the relay

Away from the computer that runs it, Radiance needs to be on **HTTPS**, which your tunnel provides. Browsers expect it for
audio processing and for installing the app, Google sign-in requires it, and it keeps passwords and sessions private.

Most receivers only offer a plain `ws://` connection, and a browser will not let an HTTPS page open one. So Radiance
relays it: your browser talks `wss://` (encrypted) to Radiance, and Radiance talks `ws://` to the receiver. The relay
only connects to receivers on the list and refuses private network addresses. The part between Radiance and the receiver
stays unencrypted, as it would be if you visited that receiver directly.

## Using a shared radio

### Signing in

Someone at the computer running Radiance is the owner without signing in. Everyone else signs in with a password or with
[Google](guides/google-sign-in.md). Guests, off by default, can listen without signing in.

| | Listener | Operator | Owner |
|---|---|---|---|
| Listen, watch and tune within what the radio covers | Yes | Yes | Yes |
| Move the radio, while at the controls | No | Yes | Yes |
| Connect the radio, set gain and antenna | No | No | Yes |
| See who is connected, hand out or take the controls | No | No | Yes |

People and sign-in options are changed only on the computer itself, in the tray's server window or with
`Radiance.Server users` in a terminal. The running server can read them but not change them, so nothing that arrives over
the network can.

A tunnel connects from the same computer, so Radiance does not trust that alone: a request is local only if it also uses
a local address and carries no proxy headers.

### Taking turns

One device at a time is **at the controls** and may move the radio or change its settings. Operators and owners take them
when they are free, or ask whoever has them. Owners can take them at any time. Controls left alone free themselves.

Each device also has its own channels inside what the radio covers, so people listen to different things at once. Times
and limits are set in the server window's **Sharing** tab.

## Outside services

| Service | Used for | What is sent |
|---|---|---|
| receiverbook.de and the receivers | Receiver list and status | Nothing about you |
| EiBi (eibispace.de) | Shortwave schedules | Nothing about you |
| KC2G | MUF map overlay, fetched by Radiance | Nothing about you |
| NOAA SWPC | Space weather | A plain request from your browser |
| callook.info | US callsign details (can be turned off) | The callsign |
| open-meteo.com | The receiver's time zone | The receiver's rounded position |
| Hugging Face | Speech models, on first use | A plain request from your browser |
| GitHub | Update checks by the Windows app | A plain request |

Google is contacted only if you turn on Google sign-in.

## For contributors

Build and run steps are in [getting started](getting-started.md).

| Folder | What is in it |
|---|---|
| `src/radiance-ui` | The web app: modules, receiver protocols, decoders |
| `src/Radiance.Server` | Web server, receiver list, relay, sign-in, radio drivers and signal processing |
| `src/Radiance.Shared` | Types shared by the server and the tray |
| `src/Radiance.Tray` | The Windows app |

### Modules and capabilities

Everything on screen is a **module**, listed in `MODULE_REGISTRY` (`src/types/radio.ts`). Each radio says what it can do
(`backends/capabilities.ts`) and each module says what it needs. A module whose needs are not met does not appear, so no
module has to know which radio it is talking to.

Three rules keep this working:

1. All retuning goes through `tuneTo` (`lib/radio.ts`). The controls specific to a local radio are the exception.
2. Gate a module on a capability, never on the kind of radio.
3. Never hardcode a font size. Use `fs()` in components and `scaledPx()` on a canvas, so the text size setting works.

### Adding a radio

- **Hardware plugged into the computer:** implement `IRadioBackend` and `IRadioSource` in `Radiance.Server/Radios`, and
  register it in `Program.cs`. The app draws its gain stages and options from what it reports.
- **A new kind of web receiver:** implement `RadioBackend` under `src/backends` (`web/OwrxSession.ts` is a good model),
  declare its capabilities and register it in `receiverStore`.

A radio is listed as supported only after someone has tried it on real hardware.
