# Online demo (draft)

A public page where someone can try Radiance with no install and no radio: see the waterfall, tune around, and watch the
decoders read something. Nothing here is built yet.

## Recommendation: a demo radio that runs in the browser

| | Demo radio in the browser | A hosted Radiance server with the simulated radio |
|---|---|---|
| Hosting | Static files (GitHub Pages or similar) | A machine that is always on |
| Visitors | Each has their own radio and every control | One shared radio; guests tune inside its span and cannot change its settings |
| Cost as visitors grow | Flat | CPU per channel, and about 0.8 Mbit/s of audio per listener |
| To secure | A web page | A public server with sign-in, a hub and a relay |
| Shows the real server side | No | Yes |

The browser version is the better first demo. The app already treats a radio as one `RadioBackend`
(`src/radiance-ui/src/backends/radioBackend.ts`) with two kinds, `hub` and `web`. A third, `demo`, fits the same seam.

## How the demo radio works

It does no real signal processing. It keeps a list of pretend stations and, from that list:

- **draws the waterfall**: a noise floor plus a shape for each station (its width, strength and on/off keying);
- **plays the audio** of the station you are tuned to, mixed with noise. Off-frequency SSB and CW shift in pitch, and a
  narrow filter cuts what it should;
- **reports signal strength**, so the meter, Peaks and Seek have something to work with.

The audio goes through the same path as a web receiver's, so the decoders, recorder and audio effects should work
unchanged. Check this first, with one looped Morse file, before building anything else.

A station is data:

```ts
{ hz: 14_074_000, mode: 'USB', audio: 'ft8-20m.wav', everySec: 15, strengthDb: -73, label: 'FT8' }
```

## What to put on the air

Spread across HF so that hopping bands is rewarding. Label it all as simulated.

| Signal | Shows off | How to make it |
|---|---|---|
| AM broadcast, speech or music | Listening, filters, recorder | Own recording |
| SSB voice | Tuning by ear, noise reduction | Own recording |
| Morse | CW decoder | Generate |
| FT8 | FT8 decoder and map | Render ahead of time with ft8_lib; start each on a 15 second UTC boundary |
| RTTY, PSK31 | Text decoders | Generate |
| SSTV, weather fax | A picture appearing: the best "wow" | Generate from our own pictures |
| Time signal | On-air guide, clock | Generate |

Use only material made for this or clearly free to share, and no recordings off the air. Use made-up callsigns that
cannot belong to anyone.

## What the demo build changes

A build switch (for example `VITE_DEMO=true`) that:

- starts connected to the demo radio, on a layout arranged to show the most, with **Listen** as the obvious first step
  (browsers only play audio after a click);
- hides Local, Web, server settings and sign-in, and never opens the hub;
- leaves the receiver list out of the build, so the demo sends no traffic to anyone's receiver;
- shows a "This is a simulation" line with a link to the download;
- works from a sub-path, if hosted on GitHub Pages.

Things that need a server (the MUF map overlay, the relay) are hidden or left empty. To check: whether the speech model,
FT8 WebAssembly and service worker behave on a static host.

## Order of work

1. **Spike:** demo backend with one Morse station. Do the waterfall, audio and CW decoder work?
2. Stations file, FT8 and SSB; the build switch.
3. The pictures (SSTV, weather fax) and a short guided "try this" card.
4. Publish from a GitHub Actions job when a release is published.

## If a server demo is wanted later

Run it in a container with `Radio:Simulated=true`, `Relay:Enabled=false`, `Catalog:Enabled=false`, guests allowed and
**require sign-in on this computer** turned on, so that a proxy can never make a visitor the owner. It would still need:
connecting the radio by itself at start, a cap on visitors and channels, and the web receiver screens hidden. A Linux
image is planned but does not exist yet (see [release.md](release.md)).

## Open questions

- Its own address, or a path on the project site?
- Should visitors be able to keep memories and layouts between visits?
- Is a "show me around" tour worth it, or is a good starting layout enough?

## What exists now

Run it with `npm run demo` in `radiance-ui` (or add `?demo` to a dev server's address).

### Putting it on a website

```
cd src/radiance-ui
npm ci
npm run build:demo
```

Upload the contents of `src/radiance-ui/dist-demo` to any static host, in any folder: `/`, `/demo/` and deeper all work,
because the addresses inside are relative. The folder's address needs its closing slash (`/demo/`); most hosts add it
themselves. If yours serves `/demo` without redirecting, pin the path: `npm run build:demo -- --base=/demo/`.

The demo needs no server. It connects to nothing, ships no receiver list, and offers only the pretend radio.

### What is in it

- `backends/demo/` holds the pretend receiver, its stations and an FT8 encoder. `lib/demo.ts` is the switch.
- On the air: FT8 (14.074), Morse (7.030), RTTY (14.085), music (9.700), RADIANCE written on the waterfall (9.720) and a
  time signal (10.000).
- `lib/waterfallText.ts` turns any text into the tones that draw it.

### Not done yet

SSTV, radiofax, PSK31 and voice stations; a phone-sized check; tests for the FT8 encoder. Peaks and On Air label demo
frequencies with real broadcast schedule entries.
