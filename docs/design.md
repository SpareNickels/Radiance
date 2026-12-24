# Radiance UI: design decisions

High-level notes for anyone extending `radiance-ui` (the React/Vite front end). It records *why* things are
shaped the way they are, so a new radio, module or data source slots in without surprises. For build and run
instructions see the root `README.md` and [getting-started.md](getting-started.md); for how the parts fit together see
[architecture.md](architecture.md).

## Shape of the app

- **Radiance.Server** (ASP.NET) hosts the UI, the receiver catalog, sign-in, a SignalR hub for a local radio (SDRplay or
  RTL-SDR), and a ws-to-wss relay so an HTTPS page can reach plain `ws://` receivers.
- **Radiance.Tray** (Windows) is the installed app: it runs the server, shows the tray icon and the app window, and
  updates the app. It is installed with Velopack (see [architecture.md](architecture.md#the-desktop-app)).
- **radiance-ui** is a rack of independent *modules* (panels) the user arranges. Most state lives in a few zustand
  stores; modules are thin views over them.
- The browser talks to KiwiSDR and OpenWebRX receivers directly (`src/backends/web`), and to the local hub through
  SignalR (`src/store/receiverStore.ts`). `receiverStore` exposes one interface for both; the active one is `backend`.

## Modules

Everything the user sees in the rack is a module, declared once in `MODULE_REGISTRY` (`src/types/radio.ts`) and
mapped to a component in `RackFrame.tsx`.

| Field | Meaning |
|---|---|
| `role` | What the module is for, ordered upstream to downstream: **Source** (picks/connects the radio), **Controls** (changes what is tuned), **Displays** (spectrum, waveform; may also tune by clicking), **Meters** (read-only readouts), **Decoders** (audio to data), **Reference** (information from outside the radio: propagation, callsigns) |
| `affects` | Everything the module may change on the radio: `source`, `tuning`, `audio`, `gain`, `view`. Empty means read-only. Shown in the layout editor and each module's gear menu so crossover is visible |
| `requires` | Capabilities the active radio must offer (below). A module whose requirements are unmet is not shown |
| `ownerOnly` | Shown only to owners |

Rules that keep the lanes clean:

1. **All retuning goes through `tuneTo` (`src/lib/radio.ts`).** Controls, a click on the spectrum, decoders
   (e.g. "go to the FT8 frequency") and the Memory module all call it. It owns passband defaults and demod bookkeeping.
   Do not call `updateDemod` directly from a module (the hub-only Multi-Demodulator and Local Radio Controls panels are the
   exception, because they drive hardware specifics).
2. **Reference modules never touch the radio.** They read stores and external data only.
3. **A module declares what it needs, not which radio it is for.** No `if (backend === 'kiwi')` for gating.

### Sizes and the gear menu

Every module has a gear menu (`ModuleMenu.tsx`) with its size, its own options, and a reset. Sizes are **full**,
**condensed** (the module trims itself; opt in with `<RackModule condensed>` and read `useModuleSize(id)`) and
**minimized** (title bar only; children stay mounted so decoders and audio keep running). Size is stored per
viewport, so a phone can start with most modules minimized. Module options are declared as a list
(`options={[{ key, label, type, default }]}`) and read with `useModuleSetting(moduleId, key, default)`.

## Radios and capabilities

`src/backends/capabilities.ts` is the contract between radios and modules.

| Capability | Meaning |
|---|---|
| `tune` | Retune the demodulator (frequency, mode, passband) |
| `multiDemod` | Several demodulators at once |
| `hardwareControl` | Device gain steps, antenna port, sample rate, center frequency |
| `remoteAgc` | AGC / manual gain on a web receiver |
| `serverZoom` | The server zooms and pans the waterfall; the client asks for a view |
| `audioTap` | Demodulated audio is available in the browser, so in-browser decoders (FT8, RTTY, ...) can run |

Current sources:

| Source | Capabilities |
|---|---|
| **web**, KiwiSDR | `tune`, `serverZoom`, `remoteAgc`, `audioTap` |
| **web**, OpenWebRX | `tune`, `audioTap` |
| **hub** (radio on this computer) | `tune`, `multiDemod`, `hardwareControl`, `audioTap` |

The demo radio is a pretend web receiver (see [demo.md](demo.md)).

### The Radio module (source selector)

The first module (id `RadioPicker`, shown as **Radio**) picks the source: **Local** (a physical radio on the server) or
**Web** (a KiwiSDR or OpenWebRX receiver). Rules:

- With no explicit choice, Local is the default when the server is reachable and reports at least one device; otherwise Web.
- An explicit choice is stored in settings (`RadioPicker.source`) and wins, except that being connected to a web
  receiver always counts as Web. Switching to Local disconnects the web receiver (one source at a time).
- The header badge next to "RADIANCE" shows a radio name only when one is confirmed in use (a connected web receiver's
  name/host, or the local device's hardware name while receiving). Otherwise it shows nothing.

The Radio module also carries a **Specs** cheatsheet (make/model, tuning range, bandwidth, ADC, antenna ports, notch
filters, bias-T) for the selected radio. Local figures live in `src/lib/radioSpecs.ts`, keyed on the hardware name the
server reports, and follow the makers' datasheets; add a row there when supporting a new model. Web receivers show the
fixed KiwiSDR limits plus the live zoom and span.

Zoom for web receivers is a spectrum/waterfall control (shown only for sources with `serverZoom`), not a Radio control.
The spectrum's look (trace style, peak hold, waterfall palette, dBm scale, squelch line) lives in its gear menu and
persists under the module id; the bar keeps only operating controls (zoom, auto range, floor/ceiling).

After a web receiver zooms in, the waterfall's older rows were captured at lower resolution and can only be stretched,
which looks blocky next to fresh rows. "Rows from before a zoom" (gear menu) keeps, dims (default) or clears them.

### Adding a new radio type (WebSDR, OpenWebRX, ...)

1. Write the backend under `src/backends/<name>/` and implement `RadioBackend` (`backends/radioBackend.ts`): which
   demodulator is tuned, how to tune, select and remove one, and what the wheel and a drag do to the view. Model it
   on `hub/hubBackend.ts` (a radio on this computer) or `web/webBackend.ts` (a public receiver). It receives a small
   host (`getState`, `patchState`, plus whatever it needs) and keeps the demod list in the shared store, so `tuneTo`
   works unchanged.
2. Add the source to `BackendKind` and `SOURCE_CAPABILITIES` in `capabilities.ts`, listing only what it really
   supports. Update `useSource()` so it is selected when connected.
3. Register the backend in `receiverStore` next to `hub` and `web`, and wire connect/disconnect there
   (`connectWeb` is the pattern). Record the target in the store (`webHost`/`webPort` are used for per-radio
   memories and location). Nothing outside the store should compare the backend kind: ask `selectBackend(s)`.
4. Decide each module's behavior: if a module's `requires` is unmet it simply disappears. Add `requires` to a
   module only when it genuinely cannot work without a capability.
5. Provide a location if the radio can (see Location). If it cannot, location features switch off by themselves.
6. If the radio has a directory like receiverbook, add a snapshot script under `scripts/` in the style of
   `fetch-catalog.mjs` / `check-catalog.mjs`.

See [architecture.md](architecture.md) for how the browser, server and receivers fit together.

Known Kiwi facts worth remembering: audio is 12 kHz (some firmware 20.25 kHz), so passbands are limited to
plus or minus half the sample rate (`widthRange` in `lib/bands.ts` takes the Nyquist from the receiver); the waterfall arrives as 1024 bins
at roughly 10 rows/s; an anonymous connect that is refused (`badp=1`) means the password-free channels are full
or the receiver requires a password, which the `/status` page often foreshadows (`status=private`).

## Layout

- Three viewports, each with its **own saved layout and saved presets**: phone (up to 767 px, one column), tablet
  (768-1099 px, up to two) and desktop (1100 px+, up to six). `useViewport()` selects; `layoutStore` swaps.
- Edits are a **draft** until Save. The header's Layout button is replaced by an "Editing layout" badge while
  editing; the only exits are Save and Cancel (Cancel confirms if there are changes). Crossing a breakpoint
  discards the draft.
- The sidebar is a **palette** (tap a module to add/remove it). Moving modules is done on the module itself via
  its drag handle. New modules land in the shortest column. On a phone all modules fold while editing so they are
  easy to drag.

## Settings and persistence

One persisted snapshot, `radiance.settings.v1`, with two scopes:

- **global** (`GlobalSettings`): app-wide appearance and behavior (text scale, minimum text size, brightness, title
  plate look, "show what's new after updates", and so on). Applied live as CSS variables (`--ts`, `--fs-floor`, `--text-*`).
  The Settings panel has Appearance, Behavior, Data (backup) and About (the changelog), plus two that depend on who is signed in: Account (someone using Radiance from another device: sign out, or for a guest, sign in). People and sign-in are not in the web page: they are managed from the tray or a terminal.
- **modules**: free-form per-module values keyed by module id (`size.<viewport>`, options, UI memory).

Rules:

- **Never hardcode a font size.** Use `fs(px)` in TSX or `max(var(--fs-floor), calc(Npx * var(--ts)))` in CSS, and
  `scaledPx(px)` for canvas text. This is what makes the text-size setting work everywhere.
- Persistence goes through `SettingsAdapter` (`settingsStore.ts`). Browser storage is the only adapter today;
  a server-backed adapter (cross-device sync) can replace it without touching callers. The same pattern is used
  by `memoryStore` (`MemoryAdapter`).
- The Data tab exports/imports a JSON backup of settings, memories, layouts and receiver favorites (`lib/backup.ts`).

Other keys still in `localStorage`: layouts and presets (`radiance.layout*`, one set per viewport), Kiwi
favorites and recents (`radiance.web.*`), the decoder tab, `radiance.memories.v3` (older versions migrate on load),
and two flags for the what's-new dialog (`radiance.seenVersion.v1`, `radiance.whatsNewOff.v1`). Everything is per browser
profile and per address (`radiance.localhost:4747` and `localhost:4747` keep separate copies).

## Memory

`memoryStore.ts`. One list. Each entry holds a frequency, mode and passband, can be tied to one radio (which also keeps
zoom and view center) or left **Global**, and takes free-form tags and a note. Recall goes through `tuneTo`, and recalling
an entry tied to another radio asks before connecting to it. Older saved formats migrate on load.

## Receiver catalog

- Radiance.Server keeps it fresh itself (`Services/CatalogService.cs`): the list from receiverbook every 24 h
  (`Catalog:ListHours`), each receiver's `/status` every 20 min (`Catalog:HealthMinutes`), written under
  `catalog-data/` (`Catalog:DataDir`) and served at `/catalog/*.json` ahead of the copies in the UI build.
  A failed run keeps the last good file; `Catalog:Enabled=false` turns it off. Hosts that resolve to private
  addresses are never probed. The relay allowlist reads the refreshed list too. kiwisdr.com's own directory is
  behind a human click-through gate, so it is not fetched; receivers seen only there (saved by hand from the
  page) live in `public/catalog/extra.json` and are merged into every refresh.
- The two npm scripts below stay as the manual way to refresh the baked-in fallback copies.
- `npm run catalog` snapshots receiverbook's KiwiSDR list to `public/catalog/kiwisdr.json` (receiverbook sends
  no CORS headers, so the browser cannot read it directly).
- `npm run catalog:check` fetches each receiver's public `/status` page once (no audio connection) and writes
  `public/catalog/health.json`: reachable, public/private, users, SNR, GPS lock. The Catalog tab hides dead,
  private and full receivers by default, shows load and SNR, and sorts by signal or free slots. Re-run it
  whenever the list feels stale; "full" goes out of date within hours.
- Entries have a `kind`: none means a KiwiSDR, `openwebrx` means an OpenWebRX / OpenWebRX+ receiver (about 430 of them,
  from the same receiverbook page). `backends/web/OwrxSession.ts` speaks its protocol (one `/ws/` socket, JSON control,
  IMA-ADPCM audio and waterfall) behind the same controller as a Kiwi. It shows the receiver's whole band with no
  server-side zoom (zoom crops locally), tunes by moving an offset inside that band, and gets health from `/status.json`.
  The relay reaches it at `/relay/owrx/{host:port}`.
- Only plain `ws://` receivers (about 97% of the list) need the server relay when the page is served over HTTPS.

## Location

`lib/location.ts` answers "where is the radio?" with its provenance: manual entry > the receiver's GPS > its
Maidenhead grid > the directory listing. It returns `null` if none is known, and location-based features (day/night,
distance to a callsign) then switch off with a visible message instead of guessing. Manual positions are stored
per radio under the `Location` settings scope.

## Reference data and privacy

| Source | Used for | Notes |
|---|---|---|
| NOAA SWPC (`services.swpc.noaa.gov`) | Solar flux, Kp, GOES X-ray | Public, no key, CORS open; fetched from the browser every 5 min |
| `lib/sun.ts` | Day/night, gray line, sunrise/sunset | Pure maths, no network |
| Big CTY (`public/data/bigcty.csv`, country-files.com) | Callsign to country, zones, reference position | Bundled; refresh occasionally from <https://www.country-files.com/bigcty/cty.csv> |
| callook.info | US license details | Free, no key, CORS open. Sends the callsign to a third party; there is a toggle |
| EiBi (eibispace.de) | On air schedule, station names | The server fetches the season's file once a day; a copy is built in |
| KC2G (GIRO stations) | MUF and foF2 map overlay | Fetched through the server, every 15 minutes |
| open-meteo.com | The receiver's time zone | Sends the receiver's rounded position |

Ideas not built yet: band conditions from hamqsl.com (no CORS headers, so it needs a small proxy in
Radiance.Server), QRZ/HamQTH lookups (need the user's own account; credentials must live on the server, never in
the browser), and a contact log (callsign + radio + time + frequency + notes, modeled on memories with its own
scope).

## Callsigns

`lib/callsign.ts` finds callsigns in text (`CALL_RE`), looks up the prefix table, and queries callook for US
calls. `components/CallsignText.tsx` renders any text with detected callsigns as small buttons; clicking one calls
`showCallsign()` (`store/callsignStore.ts`), which sets the Callsign module's current call and unfolds it. To
make a new text area callsign-aware, render its text through `<CallsignText text={...} />`. Today that covers FT8
decodes and the text decoders.

## Working on the UI

- `npm run dev` serves on port 4401; a web receiver can be tested by choosing one from the Catalog in the Radio module
  (Web). The dev site is normally reached through the server's YARP proxy on 4400.
- `.\eng\check.ps1` (add `-Fix` to let eslint fix what it can) runs lint, types, tests, audits and a warning-free
  build. CI runs the same script.
- Verify layout changes at phone, tablet and desktop widths. Text must stay readable at the XL text size.
- Keep `.\eng\check.ps1` clean. Lint allows at most the number of warnings set in `package.json` (the React Compiler
  rules are warnings for now); lower that number when you fix some.
