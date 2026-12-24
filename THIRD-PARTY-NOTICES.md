# Third-party notices

Radiance includes the following third-party software in what it ships. (This file lists what has been
added deliberately; the complete list of npm and NuGet dependencies is in each project's package and
lock files.)

## ft8_lib: FT8 / FT4 decoding

The FT8 and FT4 decoder in `src/radiance-ui/src/backends/ft8/wasm/` is [ft8_lib](https://github.com/kgoba/ft8_lib),
compiled to WebAssembly by `eng/ft8wasm` (the pinned commit is in `eng/ft8wasm/build.ps1`).
`eng/ft8wasm/src/ft8x.c` is adapted from the demo code in ft8_lib and from the ft8js wrapper
(also MIT). ft8_lib is distributed under the MIT License:

    MIT License
    
    Copyright (c) 2018 Kārlis Goba
    
    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:
    
    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.
    
    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.

## EiBi: shortwave broadcast schedule

The "On air" module and the station names in Peaks use [EiBi](http://www.eibispace.de/), Eike Bierwirth's shortwave
schedule database. Its README says the lists are free of cost and anyone may download, use, copy or distribute them,
including within third-party software. Radiance.Server fetches the current season's CSV once a day
(`src/Radiance.Server/Services/EibiService.cs`); a copy is kept in `src/radiance-ui/public/catalog/eibi.csv` as the fallback.
The language, country and target-area names and the transmitter site coordinates in `eibi-codes.json` are taken from
the same README by `src/radiance-ui/scripts/build-eibi-codes.mjs`.

## Big CTY: callsign prefixes

`src/radiance-ui/public/data/bigcty.csv` is the country file maintained by Jim Reisert, AD1C, from
[country-files.com](https://www.country-files.com/). It is used to place a callsign on the map.

## Natural Earth: map boundaries

`src/Radiance.Server/Data/regions.json` is built from [Natural Earth](https://www.naturalearthdata.com/) data, which is in
the public domain.

## Software from NuGet and npm (permissive licenses)

Each of these requires its copyright notice to be kept; the licenses are in the packages and are summarized here.

| Package | License | Used for |
|---|---|---|
| YARP (Yarp.ReverseProxy) | MIT | reverse proxy for receiver streams |
| Microsoft.AspNetCore.Authentication.Google | MIT | Google sign-in (server) |
| Microsoft.Data.Sqlite | MIT | the people and sign-in database |
| SQLitePCLRaw (with SQLite, public domain) | Apache-2.0 | SQLite library behind it |
| Velopack | MIT | installer and updates |
| Microsoft.Web.WebView2 | BSD-3-Clause (text in `licenses/WebView2-license.txt`) | the tray app's window |
| System.IO.Hashing | MIT | hashing (server) |
| React, React DOM | MIT | UI |
| Cascadia Mono | SIL OFL 1.1 based (text in `licenses/CascadiaMono-license.txt`) | the UI's typeface |
| zustand | MIT | UI state |
| @microsoft/signalr | MIT | live connection to the server |
| topojson-client, world-atlas | ISC | map outlines |
| @huggingface/transformers | Apache-2.0 | speech-to-text in the browser |
| onnxruntime-web | MIT | runs the speech models (its WebAssembly runtime ships in the UI) |

The MIT-licensed packages above are (c) their respective authors (Microsoft Corporation; Velopack Ltd;
Meta Platforms, Inc. for React; the zustand authors; and so on). The MIT license text is the same as the one reproduced
for ft8_lib above, with each package's own copyright line; the original texts are in each package.

npm also lists LGPL-licensed image libraries (`sharp` and its `libvips` binaries) as dependencies of
`@huggingface/transformers`. They are for Node.js only and are not part of the browser build that ships in the app.

## Speech models (downloaded on demand)

The optional speech-to-text feature downloads Whisper models (`onnx-community/whisper-tiny|base|small`, ONNX
conversions of OpenAI's Whisper, MIT License) from Hugging Face into the user's browser when first used. They are not
part of the installer.

## Receiver catalogs

`src/radiance-ui/public/catalog/` holds snapshots of public receiver directories (KiwiSDR, and others fetched by
`scripts/fetch-catalog.mjs`) so the receiver list works offline. They are listings of publicly advertised receivers;
check each directory's terms before redistributing a release that includes a fresh snapshot.
