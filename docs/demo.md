# Demo mode

A build of the web app with a pretend radio that runs entirely in the browser, so someone can try Radiance with no
install and no radio. It needs no server, connects to nothing, ships no receiver list and offers only the pretend radio.
Speech to text is left out, because it has to download a model.

## Run it

From `src/radiance-ui`, run `npm run demo`, or add `?demo` to the address of a dev server.

## Put it on a website

```powershell
cd src/radiance-ui
npm ci
npm run build:demo
```

Upload the contents of `src/radiance-ui/dist-demo` to any static host, in any folder. `/`, `/demo/` and deeper all work,
because the addresses inside are relative. The folder's address needs its closing slash (`/demo/`), which most hosts add
by themselves. For a host that serves `/demo` without redirecting, pin the path:

```powershell
npm run build:demo -- --base=/demo/
```

## What is on the air

| Signal | Frequency (MHz) |
|---|---|
| FT8 | 14.074 |
| Morse | 7.030 |
| RTTY | 14.085 |
| Music | 9.700 |
| RADIANCE, written on the waterfall | 9.720 |
| Time signal | 10.000 |

All of it is made up. Peaks and On air still label some of these frequencies with real broadcast schedule entries.

## Where the code is

- `src/radiance-ui/src/backends/demo/`: the pretend receiver, its stations and an FT8 encoder.
- `src/radiance-ui/src/lib/demo.ts`: the switch.
- `src/radiance-ui/src/lib/waterfallText.ts`: turns any text into the tones that draw it on the waterfall.
